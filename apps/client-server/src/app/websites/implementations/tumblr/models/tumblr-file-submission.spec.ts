import { formBuilder, SelectOption } from '@postybirb/form-builder';
import { TumblrFileSubmission } from './tumblr-file-submission';
import { TumblrMessageSubmission } from './tumblr-message-submission';

describe.each([TumblrFileSubmission, TumblrMessageSubmission])(
  '%p blog field',
  (Model) => {
    const first = { label: 'first', value: 'uuid-1' };
    const second = { label: 'second', value: 'uuid-2' };

    const getBlogField = (blogs: SelectOption[]) =>
      formBuilder(new Model(), { blogs } as never).blog;

    it('should default to the only blog', () => {
      expect(getBlogField([first]).defaultValue).toBe(first.value);
    });

    it('should not choose between multiple blogs', () => {
      expect(getBlogField([first, second]).defaultValue).toBeUndefined();
    });

    it('should not set a default when there are no blogs', () => {
      expect(getBlogField([]).defaultValue).toBeUndefined();
    });
  },
);
