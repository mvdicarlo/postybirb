import { LoginWindowCommandSchema } from './login-window-command.dto';

const size = { width: 800, height: 600, scale: 1 };
const mouse = {
  id: '1',
  type: 'mouse',
  action: 'down',
  x: 1.5,
  y: 2,
  clicks: 1,
};
const open = {
  id: '1',
  type: 'open',
  accountId: 'account',
  url: 'https://example.com/login',
  ...size,
};

describe('LoginWindowCommandSchema', () => {
  it.each([
    open,
    { id: '1', type: 'resize', ...size },
    mouse,
    { id: '1', type: 'wheel', x: 1, y: 2, deltaX: 0, deltaY: -120 },
    { id: '1', type: 'key', key: 'Enter', modifiers: ['shift'] },
    { id: '1', type: 'text', text: 'ë' },
    { id: '1', type: 'reload' },
    { id: '1', type: 'close' },
  ])('accepts $type', (command) => {
    expect(LoginWindowCommandSchema.parse(command)).toEqual(command);
  });

  it.each([
    ['a page that is not https', { ...open, url: 'http://example.com' }],
    ['a local file', { ...open, url: 'file:///etc/passwd' }],
    ['a window without a size', { ...open, width: 0 }],
    ['a very wide window', { ...open, width: 100_000 }],
    ['a very high window', { ...open, height: 100_000 }],
    ['a picture larger than any screen', { ...open, scale: 10 }],
    ['a place that is no number', { ...mouse, x: NaN }],
    ['a hundred clicks at once', { ...mouse, clicks: 100 }],
    ['a very long text', { id: '1', type: 'text', text: 'a'.repeat(20_000) }],
    ['an unknown key', { id: '1', type: 'key', key: 'F12', modifiers: [] }],
    ['an unknown command', { id: '1', type: 'evaluate', script: '1' }],
    ['a missing id', { type: 'close' }],
  ])('rejects %s', (_name, command) => {
    expect(LoginWindowCommandSchema.safeParse(command).success).toBe(false);
  });
});
