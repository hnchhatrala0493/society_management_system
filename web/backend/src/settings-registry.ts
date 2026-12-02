import { z } from 'zod';
import { validTimezone } from '../../../backend/src/resident/models';

const text = (max: number) => z.string().trim().max(max);
const required = (max: number) => text(max).min(1);
const email = z.union([z.literal(''), z.email().max(254)]);
const url = z.union([z.literal(''), z.url().max(2048).refine(value => {
  if (!URL.canParse(value)) return false;
  const address = new URL(value);
  return address.protocol === 'https:' && !address.username && !address.password &&
    /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(address.hostname) &&
    !/\.(?:local|internal|localhost|test|invalid|example)$/i.test(address.hostname);
}, 'Enter a public HTTPS URL')]);
const zone = text(80).refine(validTimezone, 'Enter an IANA timezone');
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const version = z.union([z.literal(''), z.string().regex(/^\d+\.\d+\.\d+$/)]);
const number = (min: number, max: number) => z.number().int().min(min).max(max);
const field = <T extends z.ZodType>(label: string, schema: T, value: z.input<T>, kind = 'text', choices?: readonly string[]) =>
  ({ label, schema, value, kind, choices });
const toggle = (label: string, value: boolean) => field(label, z.boolean(), value, 'toggle');
const choice = <const T extends readonly [string, ...string[]]>(label: string, choices: T, value: T[number]) =>
  field(label, z.enum(choices), value, 'select', choices);
const asset = (label: string) => field(label, z.union([url, z.string().regex(/^\/api\/v1\/public\/branding\/assets\/[a-f\d]{24}$/)]), '', 'image');

export const registry = {
  general: { label: 'General', permission: 'platform_settings.update', description: 'Public platform identity and locale defaults.', fields: {
    name: field('Platform name', required(100), 'MyEgate'), tagline: field('Tagline', text(160), 'Smart Living. Secure Community.'),
    description: field('Platform description', text(500), '', 'textarea'), website: field('Website URL', url, '', 'url'),
    supportEmail: field('Support email', email, '', 'email'), contactNumber: field('Business contact number', text(30).regex(/^[+\d ()-]*$/), ''),
    address: field('Business address', text(300), '', 'textarea'),
    country: field('Default country code', z.string().regex(/^[A-Z]{2}$/), 'IN'),
    currency: field('Default currency code', z.string().regex(/^[A-Z]{3}$/), 'INR'),
    timezone: field('Default timezone', zone, 'Asia/Kolkata'),
    language: choice('Default language', ['en', 'gu', 'hi'], 'en'),
    dateFormat: choice('Date format', ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'], 'DD/MM/YYYY'),
    timeFormat: choice('Time format', ['24-hour', '12-hour'], '24-hour'),
    financialYearStart: field('Financial year start month', number(1, 12), 4, 'number'),
  } },
  branding: { label: 'Branding', permission: 'platform_settings.branding.manage', description: 'Public brand assets. Native launcher and splash changes require a new native build.', fields: {
    primaryLogo: asset('Primary logo'), darkLogo: asset('Dark background logo'), lightLogo: asset('Light background logo'),
    icon: asset('Icon-only logo'), favicon: asset('Favicon'), splashLogo: asset('Splash logo'), emailLogo: asset('Email header logo'),
    invoiceLogo: asset('Invoice logo'), socialImage: asset('Social sharing image'),
    primaryColor: field('Primary color', color, '#071e35', 'color'), secondaryColor: field('Secondary color', color, '#00b8b5', 'color'),
    accentColor: field('Accent color', color, '#22d3ee', 'color'), theme: choice('Default theme', ['system', 'light', 'dark'], 'system'),
  } },
  landing: { label: 'Landing & marketing', permission: 'platform_settings.update', description: 'Content used by the public landing website.', fields: {
    heroHeading: field('Hero heading', text(140), ''), heroDescription: field('Hero description', text(500), '', 'textarea'),
    heroImage: asset('Hero image'), demoVideo: field('Demo video URL', url, '', 'url'), earlyAccess: toggle('Show early-access invitation', true),
    pricingVisible: toggle('Show pricing', true), linkedin: field('LinkedIn URL', url, '', 'url'),
    seoTitle: field('Homepage SEO title', text(100), ''), seoDescription: field('Homepage meta description', text(300), '', 'textarea'),
    footer: field('Footer message', text(250), ''),
  } },
  demo: { label: 'Book a Demo', permission: 'platform_settings.update', description: 'Availability and defaults for demo requests.', fields: {
    enabled: toggle('Accept demo requests', true),
    defaultStatus: choice('Default lead status', ['NEW', 'CONTACTED'], 'NEW'),
  } },
  registration: { label: 'Society registration', permission: 'platform_settings.update', description: 'Control new society creation. Existing societies and tenant access are governed by their current status.', fields: {
    enabled: toggle('Allow new society registration', true),
    requireActivation: toggle('Require separate activation after submission', false),
  } },
  mobile: { label: 'Mobile application', permission: 'platform_settings.update', description: 'Approved metadata for mobile clients. Version enforcement requires an app update.', fields: {
    androidVersion: field('Latest Android version', version, ''), iosVersion: field('Latest iOS version', version, ''),
    minimumVersion: field('Minimum supported version', version, ''), androidStore: field('Google Play URL', url, '', 'url'),
    iosStore: field('App Store URL', url, '', 'url'), maintenanceMessage: field('Mobile maintenance message', text(300), '', 'textarea'),
    language: choice('Default mobile language', ['en', 'gu', 'hi'], 'en'),
  } },
  features: { label: 'Feature flags', permission: 'platform_settings.feature_flags.manage', description: 'Global switches for implemented portal features. Society permissions still apply.', fields: {
    demoBooking: toggle('Book a Demo', true),
    visitors: toggle('Visitor management in the portal', true), deliveries: toggle('Deliveries in the portal', true),
    residents: toggle('Resident management in the portal', true), security: toggle('Security guards in the portal', true),
    maintenance: toggle('Maintenance management in the portal', true), parking: toggle('Vehicles and parking in the portal', true),
    amenities: toggle('Amenities in the portal', true), notices: toggle('Society notices in the portal', true), reports: toggle('Reports in the portal', true),
  } },
  maintenance: { label: 'Maintenance', permission: 'platform_settings.maintenance.manage', description: 'Publish a maintenance announcement on the landing site.', fields: {
    announcement: field('Public maintenance announcement', text(350), '', 'textarea'),
  } },
} as const;
export type Category = keyof typeof registry;
export type SettingValue = string | number | boolean;
type Field = { label: string; schema: z.ZodType; value: unknown; kind: string; choices?: readonly string[] };
export const categories = Object.keys(registry) as Category[];
export function fields(category: Category): Record<string, Field> { return registry[category].fields; }
export const values = (category: Category) => z.strictObject(Object.fromEntries(Object.entries(fields(category)).map(([key, spec]) => [key, spec.schema])));
export const defaults = (category: Category) => Object.fromEntries(Object.entries(fields(category)).map(([key, spec]) => [key, spec.value])) as Record<string, SettingValue>;
export const categoryMetadata = (category: Category) => {
  const { label, permission, description } = registry[category];
  return { category, label, permission, description, fields: Object.entries(fields(category)).map(([key, field]) =>
    ({ key, label: field.label, kind: field.kind, choices: field.choices, defaultValue: field.value })) };
};
