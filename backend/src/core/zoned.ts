import { Society } from '../resident/models.js';

/* Wall-clock dates and times of a society. Dates are YYYY-MM-DD and times HH:MM, always in the society's own timezone. */
const DAY = 86400_000;
export const shiftDay = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
export const localDay = (timezone: string, now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export const localTime = (timezone: string, at: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
/** 0 is Sunday. */
export const weekday = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay();
/** Adds months to a date whose day is 1–28. */
export function addMonths(date: string, months: number) {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1 + months, day)).toISOString().slice(0, 10);
}

/** Converts a wall-clock time in a timezone into an instant. */
export function zonedInstant(date: string, clock: string, timezone: string) {
  const guess = Date.parse(date + 'T' + clock + ':00Z');
  const offset = (at: number) => {
    const parts = new Intl.DateTimeFormat('en', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at));
    const value = (type: string) => Number(parts.find(part => part.type === type)?.value);
    return Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second')) - at;
  };
  const first = guess - offset(guess);
  return new Date(guess - offset(first));
}

export async function societyZone(societyId: string) {
  const row = await Society.findById(societyId).select('timezone').lean();
  return row?.timezone ?? 'Asia/Kolkata';
}
