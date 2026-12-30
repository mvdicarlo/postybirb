import { escapeExecArg } from './auto-launch';

jest.mock('electron', () => ({ app: {} }));

describe('escapeExecArg', () => {
  it('leaves a plain path alone', () => {
    expect(escapeExecArg('/opt/PostyBirb/PostyBirb')).toBe(
      '/opt/PostyBirb/PostyBirb',
    );
  });

  it('quotes a path containing spaces', () => {
    expect(escapeExecArg('/home/a/My Apps/pb.AppImage')).toBe(
      '"/home/a/My Apps/pb.AppImage"',
    );
  });

  it('escapes reserved characters and field codes', () => {
    expect(escapeExecArg('/a/$b 100%')).toBe('"/a/\\\\$b 100%%"');
  });
});
