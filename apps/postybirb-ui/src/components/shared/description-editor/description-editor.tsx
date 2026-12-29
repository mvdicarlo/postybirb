/* eslint-disable lingui/text-restrictions */
/* eslint-disable lingui/no-unlocalized-strings */
import { useLingui } from '@lingui/react/macro';
import { Box } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { Description } from '@postybirb/types';
import {
  IconAlertTriangle,
  IconH1,
  IconH2,
  IconH3,
  IconLine,
  IconList,
  IconListNumbers,
  IconQuote,
  IconTags,
  IconTextPlus,
  IconUser,
} from '@tabler/icons-react';
import { AnyExtension, Extension } from '@tiptap/core';
import Bold from '@tiptap/extension-bold';
import BulletList from '@tiptap/extension-bullet-list';
import Color from '@tiptap/extension-color';
import Document from '@tiptap/extension-document';
import Dropcursor from '@tiptap/extension-dropcursor';
import Gapcursor from '@tiptap/extension-gapcursor';
import HardBreak from '@tiptap/extension-hard-break';
import Heading from '@tiptap/extension-heading';
import History from '@tiptap/extension-history';
import HorizontalRule from '@tiptap/extension-horizontal-rule';
import Italic from '@tiptap/extension-italic';
import Link from '@tiptap/extension-link';
import ListItem from '@tiptap/extension-list-item';
import OrderedList from '@tiptap/extension-ordered-list';
import Paragraph from '@tiptap/extension-paragraph';
import Placeholder from '@tiptap/extension-placeholder';
import Strike from '@tiptap/extension-strike';
import TextNode from '@tiptap/extension-text';
import TextAlign from '@tiptap/extension-text-align';

import { TextStyle } from '@tiptap/extension-text-style';
import Underline from '@tiptap/extension-underline';
import { Fragment, Node, Slice } from '@tiptap/pm/model';
import { PluginKey } from '@tiptap/pm/state';
import { Editor, EditorContent, ReactRenderer, useEditor } from '@tiptap/react';
import Suggestion from '@tiptap/suggestion';
import { isEqual } from 'lodash';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import tippy, { type Instance as TippyInstance } from 'tippy.js';

import { useCustomShortcuts } from '../../../stores/entity/custom-shortcut-store';
import { useWebsites } from '../../../stores/entity/website-store';
import { BubbleToolbar } from './components/bubble-toolbar';
import { DescriptionToolbar } from './components/description-toolbar';
import { HtmlEditModal } from './components/html-edit-modal';
import { InsertMediaModal } from './components/insert-media-modal';
import {
  filterSuggestionItems,
  SuggestionMenu,
  type SuggestionItem,
  type SuggestionMenuRef,
} from './components/suggestion-menu';
import {
  ContentWarningShortcutExtension,
  CustomShortcutExtension,
  DefaultShortcutExtension,
  Indent,
  ResizableImageExtension,
  TagsShortcutExtension,
  TitleShortcutExtension,
  UsernameShortcutExtension,
} from './extensions';

import { EditorColorSchemeSection } from './components/editor-color-scheme-section';
import { LinkModal } from './components/link-modal';
import './custom-blocks/shortcut.css';
import './description-editor.css';

export type DescriptionEditorProps = {
  /** Content for the editor, including externally applied updates. */
  value?: Description;
  /** Callback when the editor content changes. */
  onChange: (value: Description) => void;
  /** Whether this is the default editor (hides certain options). */
  isDefaultEditor?: boolean;
  /** Whether to show the custom shortcuts menu. */
  showCustomShortcuts?: boolean;
  /** Minimum height of the editor. */
  minHeight?: number;
  /** Callback to toggle description preview panel. */
  onPreview?: () => void;
  /** Whether the editor is read-only (e.g., archived submission). */
  readOnly?: boolean;
  /** Id of the editor to force recreation of the editor instance which ensures that initial content gets updated */
  id?: string;
};

/**
 * Creates a TipTap Suggestion-based extension for a given trigger character.
 */
function createSuggestionExtension(
  name: string,
  triggerChar: string,
  getItems: (query: string) => SuggestionItem[],
) {
  return Extension.create({
    name,

    addProseMirrorPlugins() {
      return [
        Suggestion<SuggestionItem>({
          pluginKey: new PluginKey(`suggestion-${name}`),
          editor: this.editor,
          char: triggerChar,
          items: ({ query }) => getItems(query),
          command: ({ editor: e, range, props }) => {
            // Delete the trigger character + query text, then run the item's action
            e.chain().focus().deleteRange(range).run();
            props.onSelect();
          },
          render: () => {
            let component: ReactRenderer<SuggestionMenuRef> | null = null;
            let popup: TippyInstance[] | null = null;
            let hasItems = false;

            return {
              onStart: (props) => {
                hasItems = props.items.length > 0;

                component = new ReactRenderer(SuggestionMenu, {
                  props: { items: props.items, command: props.command },
                  editor: props.editor,
                });

                if (!props.clientRect) return;

                popup = tippy('body', {
                  getReferenceClientRect: props.clientRect as () => DOMRect,
                  appendTo: () => document.body,
                  content: component.element,
                  showOnCreate: hasItems,
                  interactive: true,
                  trigger: 'manual',
                  placement: 'bottom-start',
                });
              },
              onUpdate: (props) => {
                hasItems = props.items.length > 0;

                component?.updateProps({
                  items: props.items,
                  command: props.command,
                });

                if (popup?.[0]) {
                  if (props.clientRect) {
                    popup[0].setProps({
                      getReferenceClientRect: props.clientRect as () => DOMRect,
                    });
                  }
                  if (hasItems) popup[0].show();
                  else popup[0].hide();
                }
              },
              onKeyDown: (props) => {
                // Nothing to select -> let the editor handle Enter / arrows normally
                if (!hasItems) return false;

                if (props.event.key === 'Escape') {
                  popup?.[0]?.hide();
                  return true;
                }
                return component?.ref?.onKeyDown(props) ?? false;
              },
              onExit: () => {
                hasItems = false;
                popup?.[0]?.destroy();
                component?.destroy();
              },
            };
          },
        }),
      ];
    },
  });
}

/**
 * TipTap-based description editor with custom shortcuts support.
 */
export function DescriptionEditor({
  value,
  onChange,
  isDefaultEditor = false,
  showCustomShortcuts,
  minHeight,
  onPreview,
  readOnly = false,
  id = 'default',
}: DescriptionEditorProps) {
  const { t } = useLingui();
  const customShortcuts = useCustomShortcuts();
  const websites = useWebsites();
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [htmlModalOpened, { open: openHtmlModal, close: closeHtmlModal }] =
    useDisclosure(false);
  const [mediaModalOpened, { open: openMediaModal, close: closeMediaModal }] =
    useDisclosure(false);
  const [linkModalOpened, { open: openLinkModal, close: closeLinkModal }] =
    useDisclosure(false);

  // `useEditor` memoizes on `[id]`, so the extension config captures the
  // first-render callback. Route through a ref so the shortcut always calls
  // the latest opener.
  const openLinkModalRef = useRef(openLinkModal);
  openLinkModalRef.current = openLinkModal;

  // Editor ref for use in callbacks before editor is created
  const editorRef = useRef<Editor | null>(null);

  // Tracks whether the live document has local edits that haven't been
  // echoed back yet through the `value` prop. This is intentionally
  // independent of `editor.isFocused`: focus is unreliable here because
  // several of our custom shortcut NodeViews (e.g. the username shortcut's
  // text input, and the website-only selector popover shared by every
  // shortcut type) render real DOM inputs. Interacting with those blurs the
  // ProseMirror view even though the user is still actively editing the
  // document, which previously let a stale external `value` silently
  // overwrite newer local changes.
  const pendingLocalChangeRef = useRef(false);

  // Get username shortcuts from websites
  const usernameShortcuts = useMemo(
    () =>
      websites
        .map((w) => w.usernameShortcut)
        .filter((shortcut): shortcut is NonNullable<typeof shortcut> =>
          Boolean(shortcut),
        ),
    [websites],
  );

  // Slash menu items
  const getSlashItems = useCallback(
    (query: string): SuggestionItem[] => {
      const items: SuggestionItem[] = [
        {
          title: 'Heading 1',
          icon: <IconH1 size={16} />,
          aliases: ['h1', 'heading1'],
          group: 'Blocks',
          onSelect: () => {
            editor?.chain().focus().toggleHeading({ level: 1 }).run();
          },
        },
        {
          title: 'Heading 2',
          icon: <IconH2 size={16} />,
          aliases: ['h2', 'heading2'],
          group: 'Blocks',
          onSelect: () => {
            editor?.chain().focus().toggleHeading({ level: 2 }).run();
          },
        },
        {
          title: 'Heading 3',
          icon: <IconH3 size={16} />,
          aliases: ['h3', 'heading3'],
          group: 'Blocks',
          onSelect: () => {
            editor?.chain().focus().toggleHeading({ level: 3 }).run();
          },
        },
        {
          title: 'Bullet List',
          icon: <IconList size={16} />,
          aliases: ['ul', 'unordered', 'list'],
          group: 'Blocks',
          onSelect: () => {
            editor?.chain().focus().toggleBulletList().run();
          },
        },
        {
          title: 'Ordered List',
          icon: <IconListNumbers size={16} />,
          aliases: ['ol', 'numbered', 'list'],
          group: 'Blocks',
          onSelect: () => {
            editor?.chain().focus().toggleOrderedList().run();
          },
        },
        {
          title: 'Divider',
          icon: <IconLine size={16} />,
          aliases: ['hr', 'horizontal', 'rule', 'divider'],
          group: 'Blocks',
          onSelect: () => {
            editor?.chain().focus().setHorizontalRule().run();
          },
        },
      ];
      return filterSuggestionItems(items, query);
    },
    // editor ref is captured below
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Shortcut menu items (for @, `, { triggers)
  const getShortcutItems = useCallback(
    (query: string): SuggestionItem[] => {
      const items: SuggestionItem[] = [];

      // Default shortcut (not in default editor to avoid recursion)
      if (!isDefaultEditor) {
        items.push({
          title: 'Default',
          aliases: ['default', 'placeholder', 'description'],
          group: 'Shortcuts',
          icon: <IconTextPlus size={18} />,
          onSelect: () => {
            editorRef.current
              ?.chain()
              .focus()
              .insertContent({ type: 'defaultShortcut', attrs: { only: '' } })
              .run();
          },
        });
      }

      // System shortcuts
      items.push(
        {
          title: 'Title',
          aliases: ['title', 'name'],
          icon: <IconH1 size={16} />,
          group: 'Shortcuts',
          onSelect: () => {
            editorRef.current
              ?.chain()
              .focus()
              .insertContent([
                { type: 'titleShortcut', attrs: { only: '' } },
                { type: 'text', text: ' ' },
              ])
              .run();
          },
        },
        {
          title: 'Tags',
          aliases: ['tags', 'keywords'],
          icon: <IconTags size={16} />,
          group: 'Shortcuts',
          onSelect: () => {
            editorRef.current
              ?.chain()
              .focus()
              .insertContent([
                { type: 'tagsShortcut', attrs: { only: '' } },
                { type: 'text', text: ' ' },
              ])
              .run();
          },
        },
        {
          title: 'Content Warning',
          aliases: ['content warning', 'cw', 'warning', 'nsfw'],
          icon: <IconAlertTriangle size={16} />,
          group: 'Shortcuts',
          onSelect: () => {
            editorRef.current
              ?.chain()
              .focus()
              .insertContent([
                { type: 'contentWarningShortcut', attrs: { only: '' } },
                { type: 'text', text: ' ' },
              ])
              .run();
          },
        },
      );

      // Custom shortcuts
      if (showCustomShortcuts && customShortcuts) {
        for (const sc of customShortcuts) {
          items.push({
            title: sc.name,
            icon: <IconQuote size={16} />,
            group: 'Custom Shortcuts',
            onSelect: () => {
              editorRef.current
                ?.chain()
                .focus()
                .insertContent([
                  { type: 'customShortcut', attrs: { id: sc.id, only: '' } },
                  { type: 'text', text: ' ' },
                ])
                .run();
            },
          });
        }
      }

      // Username shortcuts
      for (const sc of usernameShortcuts) {
        items.push({
          title: sc.id,
          icon: <IconUser size={16} />,
          group: 'Username Shortcuts',
          onSelect: () => {
            editorRef.current
              ?.chain()
              .focus()
              .insertContent([
                {
                  type: 'username',
                  attrs: {
                    shortcut: sc.id,
                    only: '',
                    username: '',
                  },
                },
                { type: 'text', text: ' ' },
              ])
              .run();
          },
        });
      }

      return filterSuggestionItems(items, query);
    },
    [isDefaultEditor, showCustomShortcuts, customShortcuts, usernameShortcuts],
  );

  // Build suggestion extensions
  const suggestionExtensions: AnyExtension[] = useMemo(
    (): AnyExtension[] => [
      createSuggestionExtension('slashMenu', '/', getSlashItems),
      createSuggestionExtension('shortcutMenuAt', '@', getShortcutItems),
      createSuggestionExtension('shortcutMenuBacktick', '`', getShortcutItems),
      createSuggestionExtension('shortcutMenuBrace', '{', getShortcutItems),
    ],
    [getSlashItems, getShortcutItems],
  );

  const linkExtension = useMemo(
    () =>
      Link.extend({
        addKeyboardShortcuts() {
          return {
            // eslint-disable-next-line react/no-this-in-sfc
            ...this.parent?.(),
            'Mod-k': () => {
              // eslint-disable-next-line react/no-this-in-sfc
              if (!this.editor.isEditable) return false;
              openLinkModal();
              return true;
            },
          };
        },
      }).configure({ openOnClick: false }),
    [openLinkModal],
  );

  const editor = useEditor(
    {
      extensions: [
        // Core
        Document,
        Paragraph,
        TextNode,
        HardBreak,

        // Formatting marks
        Bold,
        Italic,
        Strike,
        Underline,
        TextStyle,
        Color,

        // Block types
        Heading.configure({ levels: [1, 2, 3] }),
        HorizontalRule,
        BulletList,
        OrderedList,
        ListItem,

        // Behavior
        History,
        Dropcursor,
        Gapcursor,
        ResizableImageExtension,
        linkExtension,
        TextAlign.configure({ types: ['heading', 'paragraph'] }),
        Indent,
        Placeholder.configure({
          placeholder: t`Type / for commands or @, \` or '{' for shortcuts`,
        }),

        // Custom shortcut nodes
        DefaultShortcutExtension,
        CustomShortcutExtension,
        UsernameShortcutExtension,
        TitleShortcutExtension,
        TagsShortcutExtension,
        ContentWarningShortcutExtension,

        // Suggestion menus
        ...suggestionExtensions,
      ],
      content:
        value && value.content && value.content.length > 0 ? value : undefined,
      editable: !readOnly,
      onUpdate: ({ editor: e }) => {
        if (readOnly) return;
        pendingLocalChangeRef.current = true;
        onChangeRef.current(e.getJSON() as Description);
      },
      editorProps: {
        transformPasted: (slice, view) => {
          if (!view.editable) return slice;

          const defaultColor = getComputedStyle(view.dom).color;
          const { textStyle } = view.state.schema.marks;
          if (!textStyle) return slice;

          const defaultHex = cssColorToHex(defaultColor);

          const transformFragment = (fragment: Fragment): Fragment => {
            const nodes: Node[] = [];
            fragment.forEach((node) => {
              let newNode = node;

              if (node.isText) {
                // Process marks: normalize color, drop default ones
                const newMarks = node.marks
                  .map((mark) => {
                    if (mark.type !== textStyle) return mark;
                    const { color } = mark.attrs;
                    const hex = color ? cssColorToHex(color) : defaultHex;
                    return hex === defaultHex
                      ? null // drop default-colored mark
                      : textStyle.create({ ...mark.attrs, color: hex });
                  })
                  .filter((e) => e !== null);

                // Replace text node only if marks actually changed
                const changed =
                  newMarks.length !== node.marks.length ||
                  newMarks.some((m, i) => m !== node.marks[i]);

                if (changed) {
                  newNode = view.state.schema.text(node.text ?? '', newMarks);
                }
              } else if (node.isBlock) {
                const newContent = transformFragment(node.content);
                if (newContent !== node.content) {
                  newNode = node.type.create(
                    node.attrs,
                    newContent,
                    node.marks,
                  );
                }
              }

              nodes.push(newNode);
            });
            return Fragment.fromArray(nodes);
          };

          const newContent = transformFragment(slice.content);
          return new Slice(newContent, slice.openStart, slice.openEnd);
        },
      },
    },
    [id],
  );

  // Keep ref in sync with editor for callbacks
  editorRef.current = editor;

  useEffect(() => {
    editor?.setEditable(!readOnly, false);
  }, [editor, readOnly]);

  // When value passed externally updates, update the editor too
  const lastValueRef = useRef({ editor, value });
  useEffect(() => {
    if (!editor) return;

    // If the incoming value already matches the live document, we're fully
    // caught up: any local edits have been confirmed by this round-trip, so
    // it's safe to clear the pending flag. This also covers the normal
    // "editor just mounted/switched" case.
    if (isEqual(editor.getJSON(), value)) {
      pendingLocalChangeRef.current = false;
      lastValueRef.current = { editor, value };
      return;
    }

    // There are local edits the outside world hasn't echoed back yet (e.g. a
    // debounced save is still in flight). Don't let a stale `value` clobber
    // them. We can't rely on `editor.isFocused` for this: clicking into a
    // shortcut's embedded input/popover blurs the ProseMirror view even
    // though the user is still actively editing via that shortcut's UI.
    if (pendingLocalChangeRef.current) return;

    // Don't fight the user while they're actively typing/selecting directly
    // in the editor to prevent shortcuts from disappearing.
    if (editor.isFocused) return;

    const previous = lastValueRef.current;
    lastValueRef.current = { editor, value };

    if (previous.editor === editor && isEqual(previous.value, value)) {
      return;
    }

    editor.commands.setContent(value?.content?.length ? value : '', {
      emitUpdate: false,
    });
  }, [editor, value]);

  return (
    <Box
      style={{
        minHeight,
        height: '100%',
        pointerEvents: readOnly ? 'none' : undefined,
      }}
      className="description-editor-container"
    >
      {!readOnly && (
        <DescriptionToolbar
          editor={editor}
          onEditHtml={openHtmlModal}
          onInsertMedia={openMediaModal}
          onPreview={onPreview}
          onOpenLinkModal={openLinkModal}
        />
      )}
      <EditorColorSchemeSection>
        <Box
          className="tiptap-editor-wrapper editor-background"
          style={{ flex: 1 }}
        >
          {editor && !readOnly && <BubbleToolbar editor={editor} />}
          <EditorContent editor={editor} />
        </Box>
      </EditorColorSchemeSection>
      {editor && (
        <HtmlEditModal
          editor={editor}
          opened={htmlModalOpened}
          onClose={closeHtmlModal}
        />
      )}
      {editor && (
        <InsertMediaModal
          editor={editor}
          opened={mediaModalOpened}
          onClose={closeMediaModal}
        />
      )}
      {editor && (
        <LinkModal
          editor={editor}
          opened={linkModalOpened}
          onClose={closeLinkModal}
        />
      )}
    </Box>
  );
}

/**
 * Normalize a CSS color string to a 6‑digit hex (e.g. '#c9c9c9').
 * Handles rgb/rgba/okhl/other
 */
function cssColorToHex(color: string): string {
  const el = document.createElement('div');
  el.style.color = color;
  el.style.display = 'none';
  document.body.appendChild(el);
  const computed = getComputedStyle(el).color;
  document.body.removeChild(el);

  // computed is like "rgb(r, g, b)" or "rgba(r, g, b, a)"
  const rgbMatch = computed.match(/^rgba?\s*\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!rgbMatch) return '';

  const r = parseInt(rgbMatch[1], 10);
  const g = parseInt(rgbMatch[2], 10);
  const b = parseInt(rgbMatch[3], 10);
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}
