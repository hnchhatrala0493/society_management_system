import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { HttpError, respond } from '../../../backend/src/http';
import { objectId } from '../../../backend/src/auth/schemas';
import { categories, categoryMetadata, defaults, fields, registry, type Category } from './settings-registry';
import { BrandingAsset, SettingsService } from './settings-service';

const categorySchema = z.enum(categories);
const revision = z.number().int().nonnegative();
const edit = z.strictObject({ version: revision, reason: z.string().trim().min(5).max(500) });
const patch = edit.extend({ values: z.record(z.string(), z.unknown()) });
const historyQuery = z.strictObject({ category: categorySchema.optional(), page: z.coerce.number().int().min(1).max(10000).default(1) });
const permissions = new Set([
  'platform_settings.view', 'platform_settings.audit.view', 'platform_settings.rollback',
  ...categories.map(category => registry[category].permission),
]);
type Actor = { id: string; name?: string; platform: boolean };
const deny = () => new HttpError(403, 'PLATFORM_SETTINGS_FORBIDDEN', 'Platform settings require authorized Super Admin access');
const pick = (data: Record<string, unknown>, keys: readonly string[]) => Object.fromEntries(keys.map(key => [key, data[key]]));
const publicBrandKeys = ['primaryLogo', 'darkLogo', 'lightLogo', 'icon', 'favicon', 'splashLogo', 'socialImage', 'primaryColor', 'secondaryColor', 'accentColor', 'theme'] as const;
const publicGeneralKeys = ['name', 'tagline', 'description', 'website', 'supportEmail', 'contactNumber', 'country', 'currency', 'timezone', 'language', 'dateFormat', 'timeFormat'] as const;
const publicLandingKeys = ['heroHeading', 'heroDescription', 'heroImage', 'demoVideo', 'earlyAccess', 'pricingVisible', 'linkedin', 'seoTitle', 'seoDescription', 'footer'] as const;
const publicMobileKeys = ['androidVersion', 'iosVersion', 'minimumVersion', 'androidStore', 'iosStore', 'maintenanceMessage', 'language'] as const;
const assetInput = z.strictObject({
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  data: z.string().min(8).max(2_796_204).regex(/^[A-Za-z\d+/]+={0,2}$/),
});

export function registerSettingsRoutes(app: Express, service: SettingsService, actorFor: (req: Request) => Promise<Actor>,
  allowedOrigins: string[], limitUpload: (ip: string) => Promise<void>) {
  const root = '/api/v1/platform-settings';
  const publicPath = '/api/v1/public';
  const publicAssets = publicPath + '/branding/assets';
  function admin(method: 'get' | 'post' | 'patch', path: string, permission: string, run: (req: Request, res: Response, actor: Actor) => Promise<unknown>) {
    app[method](path, async (req, res) => {
      const actor = await actorFor(req);
      if (!actor.platform || !permissions.has(permission)) throw deny();
      if (method !== 'get') {
        if (!allowedOrigins.includes(req.get('origin') ?? '') || req.get('X-MyEgate-Portal') !== '1') {
          throw new HttpError(403, 'INVALID_ORIGIN', 'Request origin could not be verified');
        }
        if (!req.is('application/json')) throw new HttpError(415, 'UNSUPPORTED_BODY', 'Content-Type must be application/json');
      }
      respond(res, await run(req, res, actor));
    });
  }
  const save = (res: Response, actor: Actor, category: Category, body: z.infer<typeof edit>, values: unknown) =>
    service.change({ ...body, category, values, actor, requestId: res.get('X-Request-Id') ?? '' });
  function keyFrom(input: unknown) {
    const qualified = z.string().regex(/^[a-z]+\.[A-Za-z][A-Za-z\d]*$/).parse(input);
    const [categoryName, key] = qualified.split('.') as [string, string];
    const category = categorySchema.parse(categoryName);
    if (!Object.hasOwn(fields(category), key)) throw new HttpError(404, 'SETTING_NOT_FOUND', 'Setting unavailable');
    return { category, key };
  }
  const metadata = async (category: Category) => ({ ...categoryMetadata(category), ...await service.get(category) });
  admin('get', root, 'platform_settings.view', async () => ({ items: await Promise.all(categories.map(metadata)) }));
  admin('get', root + '/categories', 'platform_settings.view', async () => ({ items: categories.map(categoryMetadata), permissions: [...permissions] }));
  admin('get', root + '/category/:category', 'platform_settings.view', async req => metadata(categorySchema.parse(req.params.category)));
  admin('patch', root + '/category/:category', 'platform_settings.update', async (req, res, actor) => {
    const category = categorySchema.parse(req.params.category);
    if (!permissions.has(registry[category].permission)) throw deny();
    const body = patch.parse(req.body);
    const current = await service.get(category, true);
    return save(res, actor, category, body, { ...current.values, ...body.values });
  });
  admin('patch', root + '/:key', 'platform_settings.update', async (req, res, actor) => {
    const { category, key } = keyFrom(req.params.key);
    if (!permissions.has(registry[category].permission)) throw deny();
    const body = edit.extend({ value: z.union([z.string(), z.number(), z.boolean()]) }).parse(req.body);
    const current = await service.get(category, true);
    return save(res, actor, category, body, { ...current.values, [key]: body.value });
  });
  admin('get', root + '/history', 'platform_settings.audit.view', async req => {
    const { category, page } = historyQuery.parse(req.query);
    return service.history(category, page);
  });
  admin('get', root + '/history/:key', 'platform_settings.audit.view', async req => {
    const { category, key } = keyFrom(req.params.key);
    return service.history(category, historyQuery.parse(req.query).page, key);
  });
  admin('post', root + '/rollback', 'platform_settings.rollback', async (req, res, actor) => {
    const body = edit.extend({ category: categorySchema, targetVersion: revision }).parse(req.body);
    if (!permissions.has(registry[body.category].permission)) throw deny();
    if (body.targetVersion >= body.version) throw new HttpError(400, 'INVALID_ROLLBACK', 'Choose an earlier version');
    return save(res, actor, body.category, body, await service.historicalValues(body.category, body.targetVersion));
  });
  admin('post', root + '/reset-category', 'platform_settings.rollback', async (req, res, actor) => {
    const body = edit.extend({ category: categorySchema }).parse(req.body);
    if (!permissions.has(registry[body.category].permission)) throw deny();
    return save(res, actor, body.category, body, defaults(body.category));
  });
  admin('get', '/api/v1/feature-flags', 'platform_settings.view', async () => metadata('features'));
  admin('patch', '/api/v1/feature-flags/:id', 'platform_settings.feature_flags.manage', async (req, res, actor) => {
    const key = z.enum(Object.keys(registry.features.fields)).parse(req.params.id);
    const body = edit.extend({ enabled: z.boolean() }).parse(req.body);
    const current = await service.get('features', true);
    return save(res, actor, 'features', body, { ...current.values, [key]: body.enabled });
  });
  admin('post', root + '/branding/upload', 'platform_settings.branding.manage', async (req, _res, actor) => {
    await limitUpload(req.ip ?? '');
    const { mime, data } = assetInput.parse(req.body);
    const bytes = Buffer.from(data, 'base64');
    const png = bytes.length >= 45 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      bytes.subarray(12, 16).toString('ascii') === 'IHDR' && bytes.subarray(-8, -4).toString('ascii') === 'IEND';
    const jpg = bytes.length >= 32 && bytes.subarray(0, 3).toString('hex') === 'ffd8ff' && bytes.subarray(-2).toString('hex') === 'ffd9';
    const webp = bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' &&
      bytes.readUInt32LE(4) + 8 === bytes.length;
    const valid = { 'image/png': png, 'image/jpeg': jpg, 'image/webp': webp };
    if (bytes.length > 2 * 1024 * 1024 || !valid[mime]) throw new HttpError(400, 'INVALID_BRANDING_ASSET', 'Use a matching PNG, JPEG or WebP image up to 2 MB');
    const asset = await BrandingAsset.create({ mime, bytes, uploadedBy: actor.id });
    return { id: asset.id, url: publicAssets + '/' + asset.id };
  });
  app.get(publicAssets + '/:id', async (req, res) => {
    const asset = await BrandingAsset.findById(objectId.parse(req.params.id)).select('+bytes mime');
    if (!asset) throw new HttpError(404, 'ASSET_NOT_FOUND', 'Branding image unavailable');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin').type(asset.mime).send(asset.bytes);
  });
  const brand = async () => pick((await service.get('branding')).values, publicBrandKeys);
  const general = async () => pick((await service.get('general')).values, publicGeneralKeys);
  app.get(publicPath + '/branding', async (_req, res) => respond(res, await brand()));
  app.get(publicPath + '/platform-config', async (_req, res) => respond(res, await general()));
  app.get(publicPath + '/mobile-config', async (_req, res) => respond(res, {
    ...pick((await service.get('mobile')).values, publicMobileKeys), supportEmail: (await general()).supportEmail,
  }));
  app.get(publicPath + '/landing-config', async (_req, res) => {
    const [landing, branding, identity, demo, maintenance] = await Promise.all([
      service.get('landing'), brand(), general(), service.demoPolicy(), service.get('maintenance'),
    ]);
    respond(res, { ...pick(landing.values, publicLandingKeys), branding, platformName: identity.name, supportEmail: identity.supportEmail,
      demoEnabled: demo.enabled, maintenanceAnnouncement: maintenance.values.announcement });
  });
}
