import { Types } from 'mongoose';
import { HttpError } from '../../../../backend/src/http';
import { fold, normalizeCode } from '../../../../backend/src/locations/models';
import { resolveSocietyLocation, societyLocationInput } from '../../../../backend/src/locations/service';
import { Society } from '../../../../backend/src/resident/models';
import type { Setup } from './schemas';

/*
 * Society registration and the location master. An address may carry countryId, stateId, cityId and postalCodeId from
 * the master. They are validated together here; the text copies (country, state, city, postal code) then come from the
 * master, not from the client. An address without references keeps working as plain text.
 */
type Address = NonNullable<Setup['address']>;
const referenceKeys = ['countryId', 'stateId', 'cityId', 'postalCodeId'] as const;
type References = Partial<Record<typeof referenceKeys[number], Types.ObjectId>>;
type Linked = { [K in typeof referenceKeys[number]]?: Types.ObjectId | null } & {
  country?: string | null; state?: string | null; city?: string | null; postalCode?: string | null; locality?: string | null };

/** The address without references: what is stored in `setup`. The references live only on the society itself. */
export function plainAddress(address: Address): Address {
  const plain = { ...address };
  for (const key of referenceKeys) delete plain[key];
  return plain;
}

/** Validates the references of an address. Null when it has none. */
async function locate(address: Address) {
  if (!referenceKeys.some(key => address[key])) return null;
  if (!address.countryId || !address.stateId || !address.cityId) {
    throw new HttpError(400, 'LOCATION_INCOMPLETE', 'Select the country, state and city');
  }
  const { set } = await resolveSocietyLocation(societyLocationInput.parse({ countryId: address.countryId, stateId: address.stateId,
    cityId: address.cityId, postalCodeId: address.postalCodeId, postalCode: address.postalCode }));
  const references: References = { countryId: set.countryId, stateId: set.stateId, cityId: set.cityId,
    ...('postalCodeId' in set ? { postalCodeId: set.postalCodeId } : {}) };
  return { address: { ...plainAddress(address), country: set.country, state: set.state, city: set.city,
    postalCode: 'postalCode' in set ? set.postalCode : undefined } as Address, references };
}

const same = (a?: string | null, b?: string | null) => fold(a ?? '') === fold(b ?? '');

/**
 * The address to store, the references to set, and the ones to remove. `existing` is the society being edited: its own
 * unchanged location is not validated again (a place may since have been deactivated), and a text-only edit that names
 * another place drops the references rather than leaving them wrong.
 */
export async function resolveAddress<T extends Address>(address: T, existing?: Linked) {
  const keep = (keys: readonly (typeof referenceKeys[number])[]) => Object.fromEntries(keys.map(key => [key, existing?.[key]])) as References;
  let result: { address: Address; references: References } | null = null;
  if (existing?.cityId) {
    const sent = referenceKeys.some(key => address[key]);
    const samePostal = normalizeCode(address.postalCode ?? '') === normalizeCode(existing.postalCode ?? '');
    if (sent ? samePostal && referenceKeys.every(key => (address[key] ?? '') === String(existing[key] ?? ''))
      : same(address.country ?? 'IN', existing.country) && same(address.state, existing.state) && same(address.city, existing.city)) {
      result = { address: plainAddress({ ...address, country: existing.country ?? undefined, state: existing.state ?? undefined,
        city: existing.city ?? undefined }), references: keep(samePostal ? referenceKeys : referenceKeys.slice(0, 3)) };
    }
  }
  result ??= await locate(address) ?? { address: plainAddress(address), references: {} };
  const set = { ...Object.fromEntries(Object.entries(result.references).filter(([, value]) => value)),
    ...(result.address.area ? { locality: result.address.area } : {}) };
  const unset = Object.fromEntries([...referenceKeys, 'locality'].filter(key => !(key in set)).map(key => [key, 1 as const]));
  // JSON drops undefined values, which would otherwise be stored as null.
  return { address: JSON.parse(JSON.stringify(result.address)) as T, set, unset };
}

/** The saved address as the portal edits it: plain fields, plus the location the society is linked to. */
export function withLocation(address: Address | undefined, record: Linked): Address | undefined {
  if (!record.cityId) return address;
  return { ...address, country: record.country ?? undefined, state: record.state ?? undefined, city: record.city ?? undefined,
    postalCode: record.postalCode ?? undefined, area: record.locality ?? address?.area,
    ...Object.fromEntries(referenceKeys.filter(key => record[key]).map(key => [key, String(record[key])])) };
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
type Candidate = { name: string; registrationNumber?: string | null; state?: string | null; city?: string | null; postalCode?: string | null; cityId?: unknown };

/**
 * Rejects a society that is already on MyEgate: the same registration number, or the same name in the same city (and
 * the same postal code, where both have one). Archived societies are ignored.
 */
export async function rejectDuplicate(input: Candidate, options: { excludeId?: string; reveal: boolean }) {
  const exact = (value: string) => new RegExp('^\\s*' + escape(value.trim()) + '\\s*$', 'i');
  const matches = [
    ...(input.registrationNumber?.trim() ? [{ registrationNumber: exact(input.registrationNumber) }] : []),
    ...(input.cityId ? [{ cityId: input.cityId }] : []), ...(input.city?.trim() ? [{ city: exact(input.city) }] : []),
  ];
  if (!matches.length) return;
  const rows = await Society.find({ status: { $ne: 'ARCHIVED' }, ...(options.excludeId ? { _id: { $ne: options.excludeId } } : {}), $or: matches as object[] })
    .select('name societyCode registrationNumber city state postalCode cityId').lean();
  const found = rows.find(row => input.registrationNumber?.trim() && same(row.registrationNumber, input.registrationNumber)
    || (same(row.name, input.name)
      && (input.cityId && row.cityId ? String(row.cityId) === String(input.cityId)
        : same(row.city, input.city) && (!row.state || !input.state || same(row.state, input.state)))
      && (!row.postalCode || !input.postalCode || normalizeCode(row.postalCode) === normalizeCode(input.postalCode))));
  if (!found) return;
  throw new HttpError(409, 'DUPLICATE_SOCIETY', options.reveal
    ? 'This looks like a society already on MyEgate: ' + [found.name, found.city, found.postalCode].filter(Boolean).join(', ') + ' (' + found.societyCode + ')'
    : 'A society with this name or registration number is already on MyEgate. Contact MyEgate support.');
}
