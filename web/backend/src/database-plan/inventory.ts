import mongoose from 'mongoose';
import '../../../../backend/src/auth/models';
import '../../../../backend/src/resident/models';
import '../access';
import '../dashboard.models';
import '../demo-requests';
import '../role-registry';
import '../settings-service';
import '../society-role-policy';
import '../setup/models';
import { mpinCredentialSchema, mpinTrustedBrowserSchema } from '../mpin/models';
import { registerPreparedModels, schemas } from './schemas';

function describe(name: string, collection: string, schema: mongoose.Schema, status: string) {
  const fields = Object.entries(schema.paths).map(([field, path]) => {
    const options = path.options;
    return { field, type: path.instance, required: Boolean(options.required),
      default: typeof options.default === 'function' ? options.default.name || 'function' : options.default,
      validation: Object.fromEntries(['enum', 'match', 'min', 'max', 'minlength', 'maxlength', 'validate'].flatMap(rule => {
        const value: unknown = options[rule];
        return value === undefined ? [] : [[rule, value instanceof RegExp ? String(value) : typeof value === 'function' ? value.name || 'function' : value]];
      })),
      reference: typeof options.ref === 'string' ? options.ref : undefined, excluded: options.select === false };
  });
  const scope = schema.path('societyId') ? (schema.path('societyId').options.required ? 'society' : 'mixed') : 'platform/account';
  return { name, collection, status, scope, fields, indexes: schema.indexes() };
}

export function inventory() {
  return [
    ...Object.values(mongoose.models).map(model => describe(model.modelName, model.collection.name, model.schema, 'canonical')),
    ...Object.entries(schemas).map(([name, schema]) => describe(name, schema.options.collection!, schema, 'prepared')),
    describe('MpinCredential', 'mpincredentials', mpinCredentialSchema, 'inactive; excluded from initialization'),
    describe('MpinTrustedBrowser', 'mpintrustedbrowsers', mpinTrustedBrowserSchema, 'inactive; excluded from initialization'),
  ];
}

export function validateInventory() {
  const rows = inventory();
  const unique = new Set(rows.map(row => row.collection));
  if (unique.size !== rows.length) throw new Error('Duplicate planned collection');
  const connection = mongoose.createConnection();
  try {
    registerPreparedModels(connection);
    registerPreparedModels(connection);
    return { collections: rows.length, indexes: rows.reduce((sum, row) => sum + row.indexes.length, 0) };
  } finally {
    void connection.destroy();
  }
}
