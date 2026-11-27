import React, { useImperativeHandle, useLayoutEffect, useState } from 'react';
import { BlockNoteEditor } from '@blocknote/core';
import { filterSuggestionItems, SuggestionMenu } from '@blocknote/core/extensions';
import { ru } from '@blocknote/core/locales';
import { BlockNoteView } from '@blocknote/mantine';
import { getDefaultReactSlashMenuItems, SuggestionMenuController, useCreateBlockNote } from '@blocknote/react';
import '@blocknote/mantine/style.css';

const hiddenCommands = new Set(['image', 'video', 'audio', 'file', 'emoji']);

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

export function BlockNotePreview({ blocks }) {
  const editor = useCreateBlockNote({
    dictionary: ru,
    initialContent: blocks.length ? blocks : undefined,
  });
  return <BlockNoteView editor={editor} editable={false} theme="light" />;
}

export default function NoteBlockEditor({ blocks, html, editorRef, focusTitle, onChange }) {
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
    return { editor: instance };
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

  useImperativeHandle(editorRef, () => ({
    dismissMenu() {
      const menu = editor.getExtension(SuggestionMenu);
      if (!menu.shown()) return false;
      menu.closeMenu();
      return true;
    },
  }), [editor]);

  function handleKeyDownCapture(event) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
      (event.code === 'KeyR' || event.key.toLowerCase() === 'r') && !event.nativeEvent.isComposing &&
      event.target.closest('.bn-editor[contenteditable="true"]')) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) editor.redo();
      return;
    }
    confirmSuggestionWithTab(event);
  }

  return (
    <BlockNoteView editor={editor} theme="light" autoFocus slashMenu={false}
      filePanel={false} emojiPicker={false} onKeyDownCapture={handleKeyDownCapture}
      onChange={(instance) => onChange(instance.document)}>
      <SuggestionMenuController triggerCharacter="/" getItems={async (query) => filterSuggestionItems(
        getDefaultReactSlashMenuItems(editor).filter(({ key }) => !hiddenCommands.has(key)),
        query,
      )} />
    </BlockNoteView>
  );
}
