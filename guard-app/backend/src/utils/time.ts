/** Returns [start, end) of the calendar day containing `date` in the given IANA timezone. */
export function dayRange(date: Date, timezone = 'Asia/Kolkata') {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  return zonedDayRange(parts, timezone);
}

/** Converts a YYYY-MM-DD local date in a timezone to a UTC [start, end) range. */
export function zonedDayRange(day: string, timezone = 'Asia/Kolkata') {
  const utcMidnight = new Date(day + 'T00:00:00Z');
  const offset = timezoneOffsetMs(utcMidnight, timezone);
  const start = new Date(utcMidnight.getTime() - offset);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

function timezoneOffsetMs(date: Date, timezone: string) {
  const local = new Date(date.toLocaleString('en-US', { timeZone: timezone }));
  const utc = new Date(date.toLocaleString('en-US', { timeZone: 'UTC' }));
  return local.getTime() - utc.getTime();
}

export const minutesBetween = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / 60000));
