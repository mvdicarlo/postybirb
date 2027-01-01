function isPlainNumber(field: string, min: number, max: number): boolean {
  return /^(0|[1-9]\d?)$/.test(field) && +field >= min && +field <= max;
}

/**
 * Whether the builder can show a CRON expression exactly as it is written.
 * Lists or steps in the day of month, ranges, names and the like need the
 * custom input. An empty value counts as a new schedule.
 */
export function isBuilderCron(cron: string): boolean {
  const trimmed = cron.trim();
  if (!trimmed) return true;

  const parts = trimmed.split(' ');
  if (parts.length !== 5) return false;

  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts;
  if (
    !isPlainNumber(minute, 0, 59) ||
    !isPlainNumber(hour, 0, 23) ||
    month !== '*'
  ) {
    return false;
  }

  if (dayOfMonth !== '*') {
    return dayOfWeek === '*' && isPlainNumber(dayOfMonth, 1, 31);
  }
  return (
    dayOfWeek === '*' ||
    dayOfWeek.split(',').every((day) => isPlainNumber(day, 0, 6))
  );
}
