import React, { useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { BlockNoteEditor } from '@blocknote/core';
import { filterSuggestionItems, SuggestionMenu } from '@blocknote/core/extensions';
import { ru } from '@blocknote/core/locales';
import { BlockNoteView } from '@blocknote/mantine';
import { getDefaultReactSlashMenuItems, SuggestionMenuController } from '@blocknote/react';
import '@blocknote/mantine/style.css';
import { navigationKey } from './navigation-keys.js';

const hiddenCommands = new Set(['image', 'video', 'audio', 'file', 'emoji']);
const blockContainer = '[data-node-type="blockContainer"][data-id]';

function visibleBlocks(editor) {
  const blocks = new Map();
  for (const content of editor.domElement.querySelectorAll('.bn-block-content')) {
    const id = content.closest(blockContainer)?.dataset.id;
    if (id && !blocks.has(id) && content.getClientRects().length) blocks.set(id, content);
  }
  return blocks;
}

function confirmSuggestionWithTab(event) {
  if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey ||
    event.metaKey || event.nativeEvent.isComposing) return;

  const editable = event.target.closest('[contenteditable="true"][aria-expanded="true"]');
  const selectedId = editable?.getAttribute('aria-activedescendant');
  const selected = selectedId && editable.ownerDocument.getElementById(selectedId);
  if (!selected || !event.currentTarget.contains(selected) || !selected.matches('[role="option"]')) return;

  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) selected.click();
}

export default function NoteBlockEditor({ blocks, html, editorRef, focusTitle, onSelectionModeChange, onChange }) {
  const pickerRef = useRef(null);
  const [selected, setSelected] = useState(null);
  const [{ editor, focusBlock }] = useState(() => {
    const instance = BlockNoteEditor.create({
      dictionary: ru,
      initialContent: blocks,
      domAttributes: {
        editor: { role: 'textbox', 'aria-label': 'Блочный редактор заметки', 'aria-multiline': 'true' },
      },
    });
    if (!blocks) {
      const imported = instance.tryParseHTMLToBlocks(html);
      if (imported.length) instance.replaceBlocks(instance.document, imported);
    }

    const [heading, ...body] = instance.document;
    if (focusTitle) return { editor: instance, focusBlock: heading };
    if (heading?.type === 'heading' && heading.props.level === 1 && !heading.children.length &&
      body.every((block) => block.type === 'paragraph' && !block.children.length &&
        block.content.every((part) => part.type === 'text' && !part.text.trim()))) {
      const paragraph = body[0] ?? instance.insertBlocks([{ type: 'paragraph' }], heading, 'after')[0];
      return { editor: instance, focusBlock: paragraph };
    }
    return { editor: instance, focusBlock: heading };
  });

  useLayoutEffect(() => {
    if (!focusBlock) return;
    let cancelled = false;
    // The enclosing dialog opens in its layout effect after the editor mounts.
    queueMicrotask(() => {
      if (cancelled) return;
      editor.setTextCursorPosition(focusBlock, 'start');
      editor.focus();
    });
    return () => { cancelled = true; };
  }, [editor, focusBlock]);

  function focusPicker() {
    pickerRef.current.focus({ preventScroll: true });
    const selection = pickerRef.current.ownerDocument.getSelection();
    if (selection?.anchorNode && editor.domElement.contains(selection.anchorNode)) selection.removeAllRanges();
  }

  function selectBlock(preferredId) {
    const blocks = visibleBlocks(editor);
    setSelected({ id: blocks.has(preferredId) ? preferredId : blocks.keys().next().value });
  }

  useLayoutEffect(() => {
    if (!selected?.id) return;
    const content = visibleBlocks(editor).get(selected.id);
    if (!content) return;
    content.setAttribute('data-note-selected', '');
    content.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return () => content.removeAttribute('data-note-selected');
  }, [editor, selected]);

  useImperativeHandle(editorRef, () => ({
    dismissInput() {
      const menu = editor.getExtension(SuggestionMenu);
      if (menu.shown()) {
        menu.closeMenu();
        return true;
      }
      if (selected) return false;

      const { block } = editor.getTextCursorPosition();
      // Changing the view's editable prop would remount its ProseMirror view.
      editor.isEditable = false;
      selectBlock(block.id);
      focusPicker();
      onSelectionModeChange(true);
      return true;
    },
  }));

  function activateBlock() {
    const block = selected?.id ? editor.getBlock(selected.id) : undefined;
    if (!block) return;

    editor.isEditable = true;
    editor.setTextCursorPosition(block, 'start');
    editor.focus();
    setSelected(null);
    onSelectionModeChange(false);
  }

  function handleKeyDownCapture(event) {
    if (event.nativeEvent.isComposing || event.altKey) return;
    const key = event.key.toLowerCase();
    const undo = selected && (event.code === 'KeyZ' || key === 'z');
    const redo = !event.shiftKey && (event.code === 'KeyR' || key === 'r');
    if ((event.ctrlKey || event.metaKey) && (undo || redo) &&
      (selected || editor.domElement.contains(event.target))) {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (redo || event.shiftKey) editor.redo();
      else editor.undo();
      if (selected) {
        const id = editor.getBlock(selected.id)?.id ?? editor.getTextCursorPosition().block.id;
        selectBlock(id);
        focusPicker();
      }
      return;
    }
    if (!selected) {
      confirmSuggestionWithTab(event);
      return;
    }
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;

    const direction = navigationKey(event);
    if (direction === 'Enter') {
      event.preventDefault();
      if (!event.repeat) activateBlock();
      return;
    }
    const delta = direction === 'ArrowUp' || direction === 'ArrowLeft' ? -1
      : direction === 'ArrowDown' || direction === 'ArrowRight' ? 1 : 0;
    if (!delta) return;

    event.preventDefault();
    const ids = [...visibleBlocks(editor).keys()];
    const index = ids.indexOf(selected.id);
    const id = ids[Math.max(0, Math.min(ids.length - 1, index + delta))];
    if (id && id !== selected.id) setSelected({ id });
  }

  return (
    <div ref={pickerRef} className="node-note-editor" tabIndex={-1} aria-label="Блоки заметки"
      onKeyDownCapture={handleKeyDownCapture}
      onPointerDownCapture={(event) => {
        if (!selected || event.button !== 0) return;
        const block = event.target.closest(blockContainer);
        if (!block || !editor.domElement.contains(block)) return;
        event.preventDefault();
        setSelected({ id: block.dataset.id });
        focusPicker();
      }}
      onClickCapture={(event) => {
        if (!selected || !editor.domElement.contains(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
      }}>
      <BlockNoteView editor={editor} theme="light" slashMenu={false}
        filePanel={false} emojiPicker={false} onChange={(instance) => onChange(instance.document)}>
        <SuggestionMenuController triggerCharacter="/" getItems={async (query) => filterSuggestionItems(
          getDefaultReactSlashMenuItems(editor).filter(({ key }) => !hiddenCommands.has(key)),
          query,
        )} />
      </BlockNoteView>
    </div>
  );
}
