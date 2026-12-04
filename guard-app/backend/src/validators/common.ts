import { z } from 'zod';
import { VISITOR_CATEGORIES, VISITOR_CATEGORY_CODES, type VisitorCategory } from '../constants';
import { paginationQuery } from '../utils/pagination';

export const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid identifier').transform(value => value.toLowerCase());
export const idParams = z.strictObject({ id: objectId });
export const clientRequestId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Use a UUID or 8-64 URL-safe characters');
export const text = (max: number, min = 1) => z.string().trim().min(min).max(max).regex(/^[^\p{Cc}]*$/u, 'Control characters are not allowed');
// eslint-disable-next-line no-control-regex -- rejecting control characters is the purpose of this pattern
export const multiline = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]*$/, 'Control characters are not allowed');
export const countryCode = z.string().regex(/^\+[1-9]\d{0,2}$/).default('+91');
export const mobileNumber = z.string().trim().regex(/^\+?[\d ()-]{6,24}$/, 'Invalid mobile number');
export const vehicleNumber = z.string().trim().toUpperCase().regex(/^[A-Z0-9 -]{4,16}$/, 'Invalid vehicle number').transform(value => value.replace(/\s+/g, ' '));
export const storageKey = z.string().regex(/^guard\/[a-f0-9]{24}\/[a-z-]+\/[A-Za-z0-9-]+\.(jpg|png|webp|pdf)$/, 'Invalid storage key');
export const isoDate = z.union([z.iso.datetime({ offset: true }), z.iso.date()]).transform(value => new Date(value));
export const day = z.iso.date();
export const page = paginationQuery;
export const pageQuery = z.strictObject(page);
export const dateRange = { from: isoDate.optional(), to: isoDate.optional() };

/** Case-insensitive enum accepting e.g. "domestic staff" for "Domestic Staff". */
export function looseEnum<const T extends readonly [string, ...string[]]>(values: T) {
  return z.string().trim().transform((value, ctx) => {
    const match = values.find(item => item.toLowerCase() === value.toLowerCase());
    if (!match) {
      ctx.addIssue({ code: 'custom', message: 'Expected one of: ' + values.join(', ') });
      return z.NEVER;
    }
    return match as T[number];
  });
}
export const csvEnum = <const T extends readonly [string, ...string[]]>(values: T) =>
  z.string().transform(value => value.split(',').map(item => item.trim()).filter(Boolean)).pipe(z.array(looseEnum(values)).min(1).max(values.length));

/** Visitor category: a stored value ("Service Provider") or an API v1 code ("SERVICE_PROVIDER"). Output is always the stored value. */
export const categoryInput = z.string().trim().transform((value, ctx) => {
  const code = VISITOR_CATEGORY_CODES[value.toUpperCase() as keyof typeof VISITOR_CATEGORY_CODES];
  const match: VisitorCategory | undefined = code ?? VISITOR_CATEGORIES.find(item => item.toLowerCase() === value.toLowerCase());
  if (!match) {
    ctx.addIssue({ code: 'custom', message: 'Expected one of: ' + Object.keys(VISITOR_CATEGORY_CODES).join(', ') });
    return z.NEVER;
  }
  return match;
});
export const categoryCsv = z.string().transform(value => value.split(',').map(item => item.trim()).filter(Boolean))
  .pipe(z.array(categoryInput).min(1).max(VISITOR_CATEGORIES.length));
