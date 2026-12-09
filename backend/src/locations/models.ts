/**
 * Global location master data: countries, states (provinces, regions), cities and postal codes, plus the history of
 * imports that filled them. The Resident API and the Admin Portal (web/backend) both import this module, so it must
 * not import backend/src/platform (the Admin Portal registers its own copies of those models).
 *
 * Conventions:
 * - Codes are strings. Postal codes keep their leading zeros and their source spelling; `normalizedCode` (upper case,
 *   no spaces or dashes) is only for matching.
 * - `normalizedName` / `normalizedArea` are `fold()`ed names: the keys for uniqueness and search.
 * - `verified: true` marks a record an administrator created or edited. Imports never overwrite it unless run with
 *   the explicit `overwriteVerified` option.
 * - `isActive: false` hides a record from residents. Imports never change `isActive` of an existing record.
 */
import { model, Schema, type Types } from 'mongoose';

const oid = Schema.Types.ObjectId;
const options = { timestamps: true, strict: 'throw' } as const;
const source = { type: new Schema({
  name: { type: String, required: true }, version: String, externalId: String, importId: { type: oid, ref: 'LocationImport' },
}, { _id: false, strict: 'throw' }), default: undefined };
const coordinate = (min: number, max: number) => ({ type: Number, min, max });

/** Case, accent and punctuation insensitive form of a place name ("Raipur (Ahmedabad)" → "raipur ahmedabad"). */
export const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').replace(/&/g, ' and ').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Matching form of a postal code: "sw1a 1aa" → "SW1A1AA", "01001" stays "01001". */
export const normalizeCode = (value: string) => value.toUpperCase().replace(/[\s-]+/g, '');
/** Accepted spelling of a postal code from any country: letters, digits, single spaces or dashes, up to 20 characters. */
export const postalCodePattern = /^[A-Za-z0-9](?:[A-Za-z0-9 -]{0,18}[A-Za-z0-9])?$/;

export type SourceInfo = { name: string; version?: string; externalId?: string; importId?: Types.ObjectId };

export const Country = model('Country', new Schema({
  name: { type: String, required: true, trim: true },
  normalizedName: { type: String, required: true },
  officialName: String,
  iso2: { type: String, required: true, uppercase: true, match: /^[A-Z]{2}$/ },
  iso3: { type: String, required: true, uppercase: true, match: /^[A-Z]{3}$/ },
  numericCode: { type: String, match: /^\d{3}$/ },
  phoneCode: { type: String, match: /^\+\d{1,4}(?:[ -]\d{1,4})*$/ },
  currencyCode: { type: String, uppercase: true, match: /^[A-Z]{3}$/ },
  currencyName: String,
  timezone: String,
  /** Postal code description and pattern published with the source (for example GeoNames "######" and "^(\d{6})$"). */
  postalCodeFormat: String,
  postalCodeRegex: String,
  /** False when the country does not use postal codes. Unknown is undefined, never assumed. */
  hasPostalCodes: Boolean,
  isActive: { type: Boolean, default: true, required: true },
  verified: { type: Boolean, default: false },
  source,
}, { ...options, collection: 'countries' })
  .index({ iso2: 1 }, { unique: true }).index({ iso3: 1 }, { unique: true }).index({ name: 1 }).index({ isActive: 1, normalizedName: 1 }));

export const State = model('State', new Schema({
  countryId: { type: oid, ref: 'Country', required: true },
  name: { type: String, required: true, trim: true },
  normalizedName: { type: String, required: true },
  /** Code the source uses for the division (GeoNames admin1 code, for example "09" for Gujarat). Unique in a country. */
  stateCode: { type: String, uppercase: true, match: /^[A-Z0-9-]{1,20}$/ },
  /** ISO 3166-2 code when known, for example "IN-GJ". */
  isoCode: { type: String, uppercase: true, match: /^[A-Z]{2}-[A-Z0-9]{1,3}$/ },
  isActive: { type: Boolean, default: true, required: true },
  verified: { type: Boolean, default: false },
  source,
}, { ...options, collection: 'states' })
  .index({ countryId: 1, normalizedName: 1 }, { unique: true })
  .index({ countryId: 1, stateCode: 1 }, { unique: true, partialFilterExpression: { stateCode: { $type: 'string' } } })
  // One record per source identifier (GeoNames admin1 / geonameid). Records an administrator created have none.
  .index({ 'source.name': 1, 'source.externalId': 1 }, { unique: true, partialFilterExpression: { 'source.externalId': { $type: 'string' } } }));

export const City = model('City', new Schema({
  countryId: { type: oid, ref: 'Country', required: true },
  stateId: { type: oid, ref: 'State', required: true },
  name: { type: String, required: true, trim: true },
  normalizedName: { type: String, required: true },
  cityCode: { type: String, uppercase: true, match: /^[A-Z0-9-]{1,20}$/ },
  latitude: coordinate(-90, 90),
  longitude: coordinate(-180, 180),
  population: { type: Number, min: 0 },
  isActive: { type: Boolean, default: true, required: true },
  verified: { type: Boolean, default: false },
  source,
}, { ...options, collection: 'cities' })
  .index({ countryId: 1, stateId: 1, normalizedName: 1 }, { unique: true })
  .index({ stateId: 1, isActive: 1, normalizedName: 1 })
  // Lists and searches without a state, over every city of the world.
  .index({ normalizedName: 1 })
  // One record per source identifier (GeoNames admin1 / geonameid). Records an administrator created have none.
  .index({ 'source.name': 1, 'source.externalId': 1 }, { unique: true, partialFilterExpression: { 'source.externalId': { $type: 'string' } } }));

export const PostalCode = model('PostalCode', new Schema({
  countryId: { type: oid, ref: 'Country', required: true },
  /** Unset when the source gives no state for the code. */
  stateId: { type: oid, ref: 'State' },
  /** Unset when no city of the master data could be matched. A code is never linked to a guessed city. */
  cityId: { type: oid, ref: 'City' },
  postalCode: { type: String, required: true, trim: true, match: postalCodePattern },
  normalizedCode: { type: String, required: true },
  /** Post office, locality or place the code serves. One code can serve many areas, and an area many codes. */
  areaName: { type: String, required: true, trim: true },
  normalizedArea: { type: String, required: true },
  locality: String,
  latitude: coordinate(-90, 90),
  longitude: coordinate(-180, 180),
  isActive: { type: Boolean, default: true, required: true },
  verified: { type: Boolean, default: false },
  source,
}, { ...options, collection: 'postal_codes' })
  .index({ countryId: 1, normalizedCode: 1 })
  .index({ cityId: 1, postalCode: 1 })
  // The identity of a record. cityId is left out on purpose: importing cities later links existing codes to them
  // instead of creating a second copy.
  .index({ countryId: 1, stateId: 1, normalizedCode: 1, normalizedArea: 1 }, { unique: true })
  .index({ countryId: 1, stateId: 1, cityId: 1, postalCode: 1, areaName: 1 }));

export const importKinds = ['countries', 'states', 'cities', 'postal-codes'] as const;
export type ImportKind = typeof importKinds[number];

export const LocationImport = model('LocationImport', new Schema({
  kind: { type: String, enum: importKinds, required: true },
  provider: { type: String, required: true },
  sourceName: { type: String, required: true },
  sourceVersion: String,
  sourceUrl: String,
  license: String,
  fileName: String,
  fileSha256: String,
  dryRun: { type: Boolean, required: true },
  overwriteVerified: { type: Boolean, default: false },
  countryFilter: [String],
  status: { type: String, enum: ['RUNNING', 'COMPLETED', 'FAILED'], required: true },
  counts: { type: new Schema({
    read: Number, valid: Number, inserted: Number, updated: Number, unchanged: Number, skippedVerified: Number,
    duplicates: Number, rejected: Number, withoutCity: Number,
  }, { _id: false, strict: 'throw' }), default: () => ({}) },
  /** The first 500 rejected rows; the CLI can write the full report to a file. */
  rejectedRows: { type: [new Schema({ line: Number, code: String, message: String, value: String }, { _id: false, strict: 'throw' })], default: [] },
  failure: String,
  startedBy: { type: oid, ref: 'User' },
  startedAt: { type: Date, required: true },
  finishedAt: Date,
}, { ...options, collection: 'location_imports' }).index({ startedAt: -1 }).index({ kind: 1, startedAt: -1 }));

export const locationModels = [Country, State, City, PostalCode, LocationImport];
