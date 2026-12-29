import { Trans } from '@lingui/react/macro';
import { Button, Group, Modal, TextInput } from '@mantine/core';
import { Editor } from '@tiptap/core';
import { useCallback, useEffect, useState } from 'react';

/** Modal for inserting / editing a link */
export function InsertLinkModal({
  editor,
  opened,
  onClose,
}: {
  editor: Editor;
  opened: boolean;
  onClose: () => void;
}) {
  const [url, setUrl] = useState('');
  const [hadUrl, setHadUrl] = useState(false);

  // Prefill from existing link, otherwise try the clipboard.
  useEffect(() => {
    if (!opened) return;

    const existingHref = editor.getAttributes('link').href as
      | string
      | undefined;
    if (existingHref) {
      setUrl(existingHref);
      setHadUrl(true);
      return;
    }

    const getClipboardUrl = async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text.startsWith('http://') || text.startsWith('https://')) {
          setUrl(text);
        } else {
          setUrl('');
        }
      } catch (err) {
        // eslint-disable-next-line no-console, lingui/no-unlocalized-strings
        console.warn('failed to read clipboard:', err);
        setUrl('');
      }
    };
    getClipboardUrl();
  }, [opened, editor]);

  // Reset when closed so reopening starts fresh.
  useEffect(() => {
    if (!opened) setUrl('');
  }, [opened]);

  const handleInsertLink = useCallback(() => {
    if (url && url.trim()) {
      editor.chain().focus().setLink({ href: url.trim() }).run();
    }
    onClose();
  }, [editor, url, onClose]);

  const handleRemoveLink = useCallback(() => {
    editor.chain().focus().unsetLink().run();
    onClose();
  }, [editor, onClose]);

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={<Trans>Insert Link</Trans>}
      size="md"
      centered
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleInsertLink();
        }}
      >
        <TextInput
          label="URL"
          placeholder="https://example.com"
          value={url}
          onChange={(event) => setUrl(event.currentTarget.value)}
          data-autofocus
          mb="md"
        />
        <Group justify="flex-end">
          {hadUrl && (
            <Button variant="filled" bg="red" onClick={handleRemoveLink}>
              <Trans>Remove</Trans>
            </Button>
          )}
          <Button variant="default" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button type="submit" disabled={!url.trim()}>
            {hadUrl ? <Trans>Update</Trans> : <Trans>Insert</Trans>}
          </Button>
        </Group>
      </form>
    </Modal>
  );
}
