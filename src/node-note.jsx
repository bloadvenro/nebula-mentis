import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { legacyNoteKeys, noteStorageKey, readLegacyNote, readNoteTitle, readNoteTitles, readStoredNote, writeStoredNote } from './note-storage.js';

export { noteStorageKey };

const NoteBlockEditor = lazy(() => import('./note-block-editor.jsx'));

const blockNoteFormat = 'mind-mapper/blocks@1';

function noteHeading(tokens) {
  return tokens.find((token) => token.type === 'heading' && token.depth === 1);
}

function blockHeading(blocks) {
  return blocks.find((block) => block.type === 'heading' && block.props?.level === 1);
}

function inlineText(content) {
  return content.map((part) => part.type === 'link' ? inlineText(part.content) : part.text).join('');
}

function isEmptyNote(note) {
  if (note.blocks) {
    return note.blocks.every((block) => (
      (block.type === 'paragraph' || (block.type === 'heading' && block.props?.level === 1)) &&
      !block.children?.length &&
      (block.content ?? []).every((part) => part.type === 'text' && !part.text.trim())
    ));
  }
  return marked.lexer(note.markdown).every((token) => token.type === 'space' ||
    (token.type === 'heading' && token.depth === 1 && !token.text.trim()));
}

function blankNoteForEditing() {
  return { blocks: [{ type: 'heading', props: { level: 1 }, content: '' }], focusTitle: true };
}

function headingTitle(note) {
  if (note.blocks) return inlineText(blockHeading(note.blocks)?.content ?? []).trim();
  const heading = noteHeading(marked.lexer(note.markdown));
  if (!heading) return '';
  const html = marked.parseInline(heading.text, { async: false });
  return DOMPurify.sanitize(html, { RETURN_DOM: true }).textContent.trim();
}

function decodeNote(value) {
  if (value.startsWith('{')) {
    try {
      const note = JSON.parse(value);
      if (note.format === blockNoteFormat && Array.isArray(note.blocks)) return note;
    } catch {
      // A Markdown note can begin with a literal brace.
    }
  }
  return { markdown: value };
}

function sanitizedHtml(html) {
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

function legacyTitle(value) {
  try {
    return headingTitle(decodeNote(value ?? ''));
  } catch {
    return '';
  }
}

export async function restoreNoteTitle(mapId, nodeId) {
  const key = noteStorageKey(mapId, nodeId);
  const legacy = readLegacyNote(key);
  try {
    const stored = await readNoteTitle(key);
    if (stored !== undefined) return stored.title;
  } catch {
    // Legacy notes are still available if IndexedDB is blocked.
  }
  return legacyTitle(legacy);
}

export async function restoreNoteTitles(mapId, nodeId) {
  if (nodeId !== undefined) {
    const title = await restoreNoteTitle(mapId, nodeId);
    return title ? new Map([[nodeId, title]]) : new Map();
  }

  const titles = new Map();
  for (const { key, nodeId: id } of legacyNoteKeys(mapId)) {
    const title = legacyTitle(readLegacyNote(key));
    if (title) titles.set(id, title);
  }
  for (const { nodeId: id, title } of await readNoteTitles(mapId).catch(() => [])) {
    if (title) titles.set(id, title);
    else titles.delete(id);
  }
  return titles;
}

function noteContent(note, title) {
  if (isEmptyNote(note)) return blankNoteForEditing();
  if (note.blocks) {
    const heading = blockHeading(note.blocks);
    return {
      blocks: heading ? note.blocks : [
        { type: 'heading', props: { level: 1 }, content: title },
        ...note.blocks,
      ],
    };
  }
  const tokens = marked.lexer(note.markdown);
  const content = sanitizedHtml(marked.parser(tokens));
  if (noteHeading(tokens)) return { html: content };
  const headingElement = document.createElement('h1');
  headingElement.textContent = title;
  return { html: headingElement.outerHTML + content };
}

export default function NodeNote({ storageKey, drafts, title, onTitleChange, onClose }) {
  const [editorContent, setEditorContent] = useState(null);
  const [selectingBlock, setSelectingBlock] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  const savedNote = useRef(null);
  const dialogRef = useRef(null);
  const editorRef = useRef(null);
  const mounted = useRef(false);
  const writable = useRef(false);
  const observedWrite = useRef(null);
  const noteTitle = title || 'Заметка узла';
  const initialTitle = useRef(noteTitle);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    mounted.current = true;
    dialog.showModal();
    return () => {
      mounted.current = false;
      dialog.close();
    };
  }, []);

  function watchWrite(draft) {
    observedWrite.current = draft;
    void draft.persisted.then((success) => {
      if (mounted.current && observedWrite.current === draft) setStorageFailed(!success);
    });
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const stored = drafts.get(storageKey) ?? await readStoredNote(storageKey, legacyTitle);
      if (cancelled) return;
      const draft = drafts.get(storageKey);
      const value = draft ?? stored;
      const note = decodeNote(value.value);
      writable.current = value.writable;
      if (draft) watchWrite(draft);
      else setStorageFailed(!value.writable);
      savedNote.current = note;
      setEditorContent(noteContent(note, initialTitle.current));
    }
    void load();
    return () => { cancelled = true; };
  }, [storageKey, drafts]);

  function saveBlocks(blocks) {
    const legacyMarkdown = savedNote.current.legacyMarkdown ?? savedNote.current.markdown;
    const nextNote = { format: blockNoteFormat, blocks, legacyMarkdown: legacyMarkdown || undefined };
    const serialized = JSON.stringify(nextNote);
    savedNote.current = nextNote;
    const persisted = writable.current
      ? writeStoredNote(storageKey, serialized, headingTitle(nextNote)).then(() => true, () => false)
      : Promise.resolve(false);
    const draft = { value: serialized, writable: writable.current, persisted };
    drafts.set(storageKey, draft);
    void persisted.then((success) => {
      if (success && drafts.get(storageKey) === draft) drafts.delete(storageKey);
    });
    watchWrite(draft);
  }

  function closeNote() {
    if (savedNote.current) onTitleChange(headingTitle(savedNote.current));
    onClose();
  }

  function dismiss() {
    if (!editorRef.current?.dismissInput()) closeNote();
  }

  return (
    <dialog ref={dialogRef} className="node-note" aria-labelledby="node-note-title"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        if (event.repeat || event.nativeEvent.isComposing) return;
        if (event.target instanceof Element) {
          // Mantine handles Escape inside its popups. Prevent the native dialog cancel.
          if (event.target.closest('[role="menu"], [role="dialog"]')) return;
          const trigger = event.target.closest('button[aria-haspopup][aria-expanded="true"]');
          if (trigger) {
            trigger.click();
            return;
          }
        }
        event.stopPropagation();
        dismiss();
      }}>
      <header className="node-note-toolbar">
        <h1 id="node-note-title">{noteTitle}</h1>
        {editorContent && <span className="node-note-hint">
          {selectingBlock ? (
            <>Выбор блока · <kbd>↑↓←→</kbd> / <kbd>WASD</kbd> / <kbd>HJKL</kbd> · <kbd>Enter</kbd> редактировать · <kbd>Esc</kbd> к карте</>
          ) : (
            <><kbd>+</kbd> / <kbd>/</kbd> добавить блок · <kbd>Esc</kbd> выбрать блок</>
          )}
        </span>}
        {storageFailed && <span role="status">Заметка сохранена только до закрытия страницы</span>}
        <div className="node-note-actions">
          <button type="button" onClick={closeNote}>К карте</button>
        </div>
      </header>
      {editorContent === null ? (
        <p className="node-note-editor" role="status">Открываю заметку…</p>
      ) : (
        <Suspense fallback={<p className="node-note-editor" role="status">Открываю редактор…</p>}>
          <NoteBlockEditor {...editorContent} editorRef={editorRef}
            onSelectionModeChange={setSelectingBlock} onChange={saveBlocks} />
        </Suspense>
      )}
    </dialog>
  );
}
