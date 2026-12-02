export const roleLabel = (role: string) => role.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, value => value.toUpperCase());
export const initials = (name: string | null) => name?.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase() || 'ME';

export function dayPart(timezone: string, now = new Date()) {
  let hour = now.getHours();
  try { hour = Number(new Intl.DateTimeFormat('en', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).format(now)); }
  catch { /* Invalid timezone, use the browser's hour. */ }
  if (hour >= 5 && hour < 12) return 'Good Morning';
  if (hour >= 12 && hour < 17) return 'Good Afternoon';
  if (hour >= 17 && hour < 21) return 'Good Evening';
  return 'Good Night';
}
export function localDate(timezone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export const dateOffset = (date: string, days: number) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
export const shortDate = (date: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(date));
export const localTime = (date: string, timezone: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date(date));
