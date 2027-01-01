import { isBuilderCron } from './cron-picker.utils';

describe('isBuilderCron', () => {
  it.each([
    ['daily', '30 20 * * *'],
    ['weekly', '0 9 * * 5'],
    ['weekly on several days', '0 9 * * 1,3,0'],
    ['monthly', '0 9 31 * *'],
    ['surrounding spaces', ' 0 9 * * 5 '],
    ['an empty value', ''],
  ])('accepts %s', (_, cron) => {
    expect(isBuilderCron(cron)).toBe(true);
  });

  it.each([
    ['a list of month days', '0 20 1,2,3 * *'],
    ['a range of month days', '0 9 1-5 * *'],
    ['the last day of the month', '0 9 L * *'],
    ['a range of weekdays', '0 9 * * 1-5'],
    ['weekday names', '0 9 * * MON'],
    ['the nth weekday', '0 9 * * 1#2'],
    ['Sunday written as 7', '0 9 * * 7'],
    ['month days together with weekdays', '0 9 1 * 1'],
    ['a month', '0 9 1 6 *'],
    ['a step in the day', '0 9 */1 * *'],
    ['a step in the hour', '0 */2 * * *'],
    ['every minute', '* * * * *'],
    ['several minutes', '0,30 9 * * *'],
    ['zero-padded numbers', '00 09 * * *'],
    ['repeated spaces', '0  9 * * 1'],
    ['seconds', '0 0 9 * * 5'],
    ['a nickname', '@daily'],
    ['an incomplete expression', '0 9 * *'],
    ['out of range numbers', '60 24 * * *'],
  ])('rejects %s', (_, cron) => {
    expect(isBuilderCron(cron)).toBe(false);
  });
});
