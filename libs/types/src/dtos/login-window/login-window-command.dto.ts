import { z } from 'zod';

const Coordinate = z.number().finite();

const LoginWindowSizeSchema = z.object({
  width: z.number().int().min(100).max(4000),
  height: z.number().int().min(100).max(4000),
  /** Device pixels per CSS pixel of the client's screen. */
  scale: z.number().min(1).max(2),
});

/** Everything but text, which is sent as such. */
const LoginWindowKeySchema = z.enum([
  'Backspace',
  'Tab',
  'Enter',
  'Escape',
  'PageUp',
  'PageDown',
  'End',
  'Home',
  'ArrowLeft',
  'ArrowUp',
  'ArrowRight',
  'ArrowDown',
  'Delete',
  // For the shortcuts to select all and to undo
  'a',
  'z',
]);

/** Chosen by the client, and different from those of all other clients. */
const WindowId = z.string().min(1).max(50);

/** What a client may ask of a login page that the server has open for it. */
export const LoginWindowCommandSchema = z.discriminatedUnion('type', [
  LoginWindowSizeSchema.extend({
    id: WindowId,
    type: z.literal('open'),
    accountId: z.string().min(1),
    url: z.string().url().startsWith('https://'),
  }),
  LoginWindowSizeSchema.extend({ id: WindowId, type: z.literal('resize') }),
  z.object({
    id: WindowId,
    type: z.literal('mouse'),
    action: z.enum(['move', 'down', 'up']),
    x: Coordinate,
    y: Coordinate,
    clicks: z.number().int().min(0).max(3),
  }),
  z.object({
    id: WindowId,
    type: z.literal('wheel'),
    x: Coordinate,
    y: Coordinate,
    deltaX: Coordinate,
    deltaY: Coordinate,
  }),
  z.object({
    id: WindowId,
    type: z.literal('key'),
    key: LoginWindowKeySchema,
    modifiers: z.array(z.enum(['shift', 'control', 'alt'])).max(3),
  }),
  z.object({
    id: WindowId,
    type: z.literal('text'),
    text: z.string().min(1).max(10_000),
  }),
  z.object({ id: WindowId, type: z.literal('back') }),
  z.object({ id: WindowId, type: z.literal('forward') }),
  z.object({ id: WindowId, type: z.literal('reload') }),
  z.object({ id: WindowId, type: z.literal('close') }),
]);

export const LOGIN_WINDOW_KEYS: ReadonlySet<string> = new Set(
  LoginWindowKeySchema.options,
);

export type LoginWindowKey = z.infer<typeof LoginWindowKeySchema>;
export type LoginWindowSize = z.infer<typeof LoginWindowSizeSchema>;
export type LoginWindowCommand = z.infer<typeof LoginWindowCommandSchema>;

export interface LoginWindowState {
  url: string;
  isLoading: boolean;
}

/** Mouse cursor the page asks for, under the names CSS uses. */
export type LoginWindowCursor = 'default' | 'pointer' | 'text';
