/* The settings form is drawn from the field list the API sends. The same rules are in app/src/services/societySettings.ts. */
export type FieldType = 'boolean' | 'integer' | 'money' | 'text' | 'multiline' | 'email' | 'phone' | 'url' | 'date' | 'datetime' | 'select' | 'choices' | 'list';
export type Field = {
  key: string; label: string; type: FieldType; help: string | null; group: string | null; min: number | null; max: number | null;
  options: [string, string][] | null; optional: boolean; confirm: { text: string; when?: 'off' | 'on' } | null; locked: boolean;
};
export type Category = {
  key: string; path: string; title: string; description: string; icon: string; fields: Field[]; values: Record<string, unknown>;
  revision: string; updatedAt: string | null; updatedBy: string | null;
};
export type Settings = { society: { id: string; name: string }; currency: string; categories: Category[] };
export type Change = { field: string; label: string; type: FieldType; options: [string, string][] | null; from: unknown; to: unknown };
export type History = {
  items: { id: string; category: string; title: string; updatedBy: string | null; source: 'ADMIN_WEB' | 'RESIDENT_APP'; at: string; changes: Change[] }[];
  pagination: { page: number; limit: number; total: number; hasMore: boolean };
};

/** An ISO time as the value of a datetime-local input, in this browser's time zone. */
export function toLocalInput(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (number: number) => String(number).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + 'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

/** What the inputs hold: numbers, amounts and lists as the text being typed. */
export type Draft = Record<string, boolean | string | string[]>;

export function toDraft(category: Category): Draft {
  return Object.fromEntries(category.fields.map(field => {
    const value = category.values[field.key];
    switch (field.type) {
      case 'boolean': return [field.key, value === true];
      case 'choices': return [field.key, Array.isArray(value) ? value as string[] : []];
      case 'list': return [field.key, Array.isArray(value) ? value.join('\n') : ''];
      case 'money': return [field.key, typeof value === 'number' ? String(value / 100) : ''];
      case 'datetime': return [field.key, typeof value === 'string' && value ? toLocalInput(value) : ''];
      default: return [field.key, value === null || value === undefined ? '' : String(value)];
    }
  }));
}

const limits = (field: Field, unit = 1) => 'Enter ' + (unit === 1 ? 'a whole number' : 'an amount') + ' from ' + (field.min ?? 0) / unit + ' to ' + ((field.max ?? 0) / unit).toLocaleString('en-IN') + '.';
/** The value to send, or why it cannot be sent. The server checks everything again. */
export function readField(field: Field, input: Draft[string] | undefined): { value: unknown; error?: string } {
  if (field.type === 'boolean') return { value: input === true };
  if (field.type === 'choices') return { value: Array.isArray(input) ? input : [] };
  const text = String(input ?? '').trim();
  const within = (number: number) => number >= (field.min ?? -Infinity) && number <= (field.max ?? Infinity);
  if (field.type === 'list') {
    const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
    const error = lines.length > (field.max ?? Infinity) ? 'Enter at most ' + field.max + '.' : lines.some(line => line.length > 100) ? 'Keep each line within 100 characters.'
      : new Set(lines.map(line => line.toLowerCase())).size < lines.length ? 'Each line must be different.' : undefined;
    return { value: lines, error };
  }
  if (field.type === 'integer') {
    if (!text && field.optional) return { value: null };
    return /^\d+$/.test(text) && within(Number(text)) ? { value: Number(text) } : { value: null, error: limits(field) };
  }
  if (field.type === 'money') {
    const minor = /^\d+(?:\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : NaN;
    return within(minor) ? { value: minor } : { value: null, error: limits(field, 100) };
  }
  if (!text) return field.optional ? { value: '' } : { value: '', error: field.label + ' is required.' };
  if (field.type === 'datetime') {
    const time = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) ? new Date(text).getTime() : NaN;
    return Number.isNaN(time) ? { value: '', error: 'Enter a date and time.' } : { value: new Date(time).toISOString() };
  }
  const error = /[<>]/.test(text) && field.type !== 'url' ? 'Remove the < and > signs.'
    : field.max !== null && text.length > field.max ? 'Keep this within ' + field.max + ' characters.'
    : (field.type === 'text' || field.type === 'multiline') && field.min !== null && text.length < field.min ? 'Enter at least ' + field.min + ' characters.'
    : field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? 'Enter a valid email address.'
    : field.type === 'phone' && !/^(?:[6-9]\d{9}|\+[1-9]\d{7,14})$/.test(text.replace(/[\s()-]/g, '')) ? 'Enter a 10-digit mobile number, or a number that starts with + and the country code.'
    : field.type === 'url' && !/^https:\/\/\S+\.\S+$/.test(text) ? 'Enter a link that starts with https://.'
    : field.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))) ? 'Enter a date as YYYY-MM-DD.' : undefined;
  return { value: text, error };
}

const same = (a: Draft[string] | undefined, b: Draft[string] | undefined) => Array.isArray(a) && Array.isArray(b) ? [...a].sort().join() === [...b].sort().join() : a === b;
export function readDraft(category: Category, draft: Draft) {
  const values: Record<string, unknown> = {}, errors: Record<string, string> = {}, warnings: { label: string; text: string }[] = [];
  const before = toDraft(category);
  for (const field of category.fields) {
    const { value, error } = readField(field, draft[field.key]);
    values[field.key] = value;
    if (error) errors[field.key] = error;
    const asked = field.confirm?.when === 'off' ? value === false : field.confirm?.when === 'on' ? value === true : true;
    if (field.confirm && !same(before[field.key], draft[field.key]) && asked) warnings.push({ label: field.label, text: field.confirm.text });
  }
  return { values, errors, warnings };
}
export function isDirty(category: Category, draft: Draft) {
  const before = toDraft(category);
  return category.fields.some(field => !same(before[field.key], draft[field.key]));
}

/** Fields in their order, split where the group changes. */
export function grouped(fields: Field[]) {
  const groups: { title: string | null; fields: Field[] }[] = [];
  for (const field of fields) {
    const last = groups[groups.length - 1];
    if (last && last.title === field.group) last.fields.push(field); else groups.push({ title: field.group, fields: [field] });
  }
  return groups;
}

/** A saved value in words, for the change history. */
export function display(change: Pick<Change, 'type' | 'options'>, value: unknown, currency: string) {
  if (change.type === 'boolean') return value ? 'On' : 'Off';
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return 'None';
  const label = (code: unknown) => change.options?.find(([option]) => option === code)?.[1] ?? String(code);
  if (Array.isArray(value)) return value.map(label).join(', ');
  if (change.type === 'datetime') return new Date(String(value)).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  return change.type === 'money' ? new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(Number(value) / 100) : label(value);
}
