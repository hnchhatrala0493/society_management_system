/** Dialing codes offered in the provider form. The API accepts any valid country code. */
export const dialCodes = ['+91', '+1', '+44', '+61', '+65', '+94', '+880', '+965', '+966', '+968', '+971', '+973', '+974', '+977'];

/** Splits a stored E.164 number for editing. A code outside the list keeps everything in the number, joined back unchanged. */
export function splitPhone(value?: string | null): [string, string] {
  if (!value) return ['+91', ''];
  const code = dialCodes.filter(item => value.startsWith(item)).sort((a, b) => b.length - a.length)[0];
  return code ? [code, value.slice(code.length)] : ['+91', value];
}

/** A number typed with its own + code wins over the selected code. Anything invalid is left for the API to refuse. */
export function joinPhone(code: string, number: string) {
  const text = number.trim();
  return !text || text.startsWith('+') ? text : code + ' ' + text.replace(/^0+(?=\d)/, '');
}
