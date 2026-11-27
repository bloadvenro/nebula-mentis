import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { legacyNoteKeys, noteStorageKey, readLegacyNote, readNoteTitle, readNoteTitles, readStoredNote, writeStoredNote } from './note-storage.js';

export { noteStorageKey };

const NoteBlockEditor = lazy(() => import('./note-block-editor.jsx'));
const BlockNotePreview = lazy(async () => ({ default: (await import('./note-block-editor.jsx')).BlockNotePreview }));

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

function noteContent(note, title, editing) {
  if (note.blocks) {
    const heading = blockHeading(note.blocks);
    if (!editing) return {
      blocks: note.blocks.flatMap((block) => block === heading ? block.children ?? [] : [block]),
    };
    return {
      blocks: heading ? note.blocks : [
        { type: 'heading', props: { level: 1 }, content: title },
        ...note.blocks,
      ],
    };
  }
  const tokens = marked.lexer(note.markdown);
  const heading = noteHeading(tokens);
  if (heading && !editing) tokens.splice(tokens.indexOf(heading), 1);
  const content = sanitizedHtml(marked.parser(tokens));
  if (!editing || heading) return { html: content };
  const headingElement = document.createElement('h1');
  headingElement.textContent = title;
  return { html: headingElement.outerHTML + content };
}

export default function NodeNote({ storageKey, drafts, title, onTitleChange, onClose }) {
  const [savedNote, setSavedNote] = useState(null);
  const [editingNote, setEditingNote] = useState(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const dialogRef = useRef(null);
  const previewRef = useRef(null);
  const editorRef = useRef(null);
  const mounted = useRef(false);
  const writable = useRef(false);
  const observedWrite = useRef(null);
  const loading = savedNote === null;
  const editing = editingNote !== null;
  const empty = loading || isEmptyNote(savedNote);
  const noteTitle = title || 'Заметка узла';

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    mounted.current = true;
    dialog.showModal();
    return () => {
      mounted.current = false;
      dialog.close();
    };
  }, []);

  useLayoutEffect(() => {
    if (!editing) previewRef.current?.focus();
  }, [editing, loading]);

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
      setSavedNote(note);
      setEditingNote(isEmptyNote(note) ? blankNoteForEditing() : null);
    }
    void load();
    return () => { cancelled = true; };
  }, [storageKey, drafts]);

  function saveBlocks(blocks) {
    const legacyMarkdown = savedNote.legacyMarkdown ?? savedNote.markdown;
    const nextNote = { format: blockNoteFormat, blocks, legacyMarkdown: legacyMarkdown || undefined };
    const serialized = JSON.stringify(nextNote);
    setSavedNote(nextNote);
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

  function showPreview() {
    onTitleChange(headingTitle(savedNote));
    if (empty) onClose();
    else setEditingNote(null);
  }

  function edit() {
    setEditingNote(noteContent(savedNote, noteTitle, true));
  }

  function dismiss() {
    if (!editing) onClose();
    else if (!editorRef.current?.dismissMenu()) showPreview();
  }

  return (
    <dialog ref={dialogRef} className="node-note" aria-labelledby="node-note-title"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          if (event.repeat || event.nativeEvent.isComposing) return;
          if (editing && event.target instanceof Element) {
            // Mantine handles Escape inside its popups. Prevent the native dialog cancel.
            if (event.target.closest('[role="menu"], [role="dialog"]')) return;
            const trigger = event.target.closest('button[aria-haspopup][aria-expanded="true"]');
            if (trigger) {
              trigger.click();
              return;
            }
          }
          dismiss();
        }
        if (!editing && event.key === 'Enter' && event.target === previewRef.current &&
          !event.repeat && !event.nativeEvent.isComposing) {
          event.preventDefault();
          edit();
        }
      }}>
      <header className="node-note-toolbar">
        {(loading || editing) && <h1 id="node-note-title">{noteTitle}</h1>}
        {editing && <span className="node-note-hint"><kbd>+</kbd> или <kbd>/</kbd> добавляет блок. Перетащи блок за ручку слева.</span>}
        {storageFailed && <span role="status">Заметка сохранена только до закрытия страницы</span>}
        <div className="node-note-actions">
          {editing ? (
            <button type="button" onClick={showPreview}>{empty ? 'К карте' : 'Предпросмотр'} <kbd>Esc</kbd></button>
          ) : (
            <>
              {!loading && <button type="button" onClick={edit}>Редактировать <kbd>Enter</kbd></button>}
              <button type="button" onClick={onClose}>К карте <kbd>Esc</kbd></button>
            </>
          )}
        </div>
      </header>
      {loading ? (
        <p className="node-note-editor" role="status">Открываю заметку…</p>
      ) : editing ? (
        <div className="node-note-editor">
          <Suspense fallback={<p role="status">Открываю редактор…</p>}>
            <NoteBlockEditor {...editingNote} editorRef={editorRef} onChange={saveBlocks} />
          </Suspense>
        </div>
      ) : (
        <NotePreview note={savedNote} title={noteTitle} previewRef={previewRef} />
      )}
    </dialog>
  );
}

function NotePreview({ note, title, previewRef }) {
  const { blocks, html } = noteContent(note, title, false);
  return (
    <article ref={previewRef} className="node-note-preview" tabIndex={0} aria-label="Предпросмотр заметки">
      <div>
        <h1 id="node-note-title">{title}</h1>
        {blocks?.length ? (
          <Suspense fallback={<p role="status">Открываю заметку…</p>}>
            <BlockNotePreview blocks={blocks} />
          </Suspense>
        ) : html?.trim() ? (
          <div dangerouslySetInnerHTML={{ __html: html }} />
        ) : <p>Заметка пуста.</p>}
      </div>
    </article>
  );
}
