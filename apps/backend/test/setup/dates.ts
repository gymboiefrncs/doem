/*
 * Dashboard ranges may only go back one year from today, so test dates are built relative to
 * today instead of being fixed. They all sit around one recent week that starts on a Sunday,
 * which keeps weekdays predictable: day 1 is a Monday, day 6 a Saturday.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

// the last Sunday that is at least two weeks old, so the whole week is in the past
const weekStart = new Date(Date.now() - 14 * DAY_MS);
weekStart.setUTCHours(0, 0, 0, 0);
weekStart.setUTCDate(weekStart.getUTCDate() - weekStart.getUTCDay());

/** `YYYY-MM-DD` of a day, counted from the Sunday that starts the week. */
export const date = (day: number) =>
  new Date(weekStart.getTime() + day * DAY_MS).toISOString().slice(0, 10);

/** A UTC timestamp on that day. */
export const at = (day: number, time = "00:00:00") => `${date(day)}T${time}Z`;

export const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
