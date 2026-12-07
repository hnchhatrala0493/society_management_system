/*
 * Location master import from the command line.
 *
 *   npm run locations:import -- --provider <name> --file <path> [options]
 *   npm run locations:seed-sample [-- --dry-run]
 *
 * Options:
 *   --provider            geonames-countries | geonames-admin1 | geonames-cities | geonames-postal | india-post | csv
 *   --kind                countries | states | cities | postal-codes (only for --provider csv)
 *   --file                the source file (unzipped, UTF-8). Read as a stream, line by line.
 *   --timezones           GeoNames timeZones.txt, to fill each country's primary time zone (geonames-countries)
 *   --country IN,US       import only these countries
 *   --min-population N    skip smaller places (geonames-cities)
 *   --source-version V    the source's release or download date, stored with every record and in the import history
 *   --batch-size N        records per write (default 1000, at most 5000)
 *   --dry-run             validate and count, write nothing (the run is still recorded in the import history)
 *   --overwrite-verified  also update records an administrator verified (off by default)
 *   --report <path>       write every rejected row as JSON lines
 *
 * Connects to MONGODB_URI (loaded from .env by the npm script). Prints a JSON summary; exits 1 when rows were rejected
 * or the import failed, so a pipeline can stop.
 */
import { createReadStream, createWriteStream, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from './entry.js';
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { runImport, type ImportOptions, type ImportResult } from './importer.js';
import { importKinds, locationModels, type ImportKind } from './models.js';
import {
  geonamesAdmin1, geonamesCities, geonamesCountries, geonamesPostal, indiaPost, myegateCsv, providerNames, readTimezones, type Provider,
} from './providers.js';

/** Lines of a file, read lazily: the stream opens only when iteration starts, so no line is emitted before anyone listens. */
async function* lines(file: string) {
  yield* createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
}

export function providerFor(name: string, values: { kind?: string; timezones?: string; minPopulation?: number }): Provider {
  switch (name) {
    case 'geonames-countries':
      return geonamesCountries(values.timezones ? readTimezones(readFileSync(values.timezones, 'utf8').split(/\r?\n/)) : undefined);
    case 'geonames-admin1': return geonamesAdmin1();
    case 'geonames-cities': return geonamesCities(values.minPopulation);
    case 'geonames-postal': return geonamesPostal();
    case 'india-post': return indiaPost();
    case 'csv':
      if (!importKinds.includes(values.kind as ImportKind)) throw new Error('--kind must be one of ' + importKinds.join(', '));
      return myegateCsv(values.kind as ImportKind);
    default: throw new Error('--provider must be one of ' + providerNames.join(', '));
  }
}

async function importFile(provider: Provider, file: string, options: ImportOptions & { report?: string }) {
  const report = options.report ? createWriteStream(options.report, { flags: 'a' }) : undefined;
  const started = Date.now();
  const result = await runImport(provider, lines(file), {
    ...options, fileName: basename(file),
    onRejected: row => report?.write(JSON.stringify({ file: basename(file), ...row }) + '\n'),
    onProgress: counts => process.stderr.write(`  ${provider.kind}: ${counts.read} read, ${counts.inserted} new, ${counts.updated} updated\r`),
  });
  report?.end();
  process.stderr.write('\n');
  return { file: basename(file), provider: provider.name, kind: provider.kind, seconds: Math.round((Date.now() - started) / 100) / 10, ...result,
    rejectedRows: result.rejectedRows.slice(0, 20) };
}

/** The bundled India development sample (real GeoNames extracts, see data/locations/sample-india/README.md). */
async function seedSample(options: ImportOptions & { report?: string }) {
  const folder = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'locations', 'sample-india');
  const version = readFileSync(join(folder, 'VERSION'), 'utf8').trim();
  const steps: [Provider, string][] = [
    [geonamesCountries(readTimezones(readFileSync(join(folder, 'timeZones.txt'), 'utf8').split(/\r?\n/))), 'countryInfo.txt'],
    [geonamesAdmin1(), 'admin1-IN.txt'],
    [geonamesCities(), 'cities-IN.txt'],
    [geonamesPostal(), 'postal-IN.txt'],
  ];
  const results: Awaited<ReturnType<typeof importFile>>[] = [];
  for (const [provider, file] of steps) results.push(await importFile(provider, join(folder, file), { ...options, sourceVersion: version }));
  return results;
}

async function main() {
  const { values } = parseArgs({ options: {
    provider: { type: 'string' }, kind: { type: 'string' }, file: { type: 'string' }, timezones: { type: 'string' }, country: { type: 'string' },
    'min-population': { type: 'string' }, 'source-version': { type: 'string' }, 'batch-size': { type: 'string' }, 'dry-run': { type: 'boolean' },
    'overwrite-verified': { type: 'boolean' }, report: { type: 'string' }, sample: { type: 'boolean' },
  } });
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  const options = {
    dryRun: values['dry-run'], overwriteVerified: values['overwrite-verified'], report: values.report,
    countries: values.country?.split(',').map(value => value.trim()).filter(Boolean), sourceVersion: values['source-version'],
    batchSize: values['batch-size'] ? Number(values['batch-size']) : undefined,
  };
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  try {
    await Promise.all(locationModels.map(model => model.createIndexes()));
    let results: Awaited<ReturnType<typeof importFile>>[];
    if (values.sample) results = await seedSample(options);
    else {
      if (!values.provider || !values.file) throw new Error('Give --provider and --file (or --sample)');
      const provider = providerFor(values.provider, { kind: values.kind, timezones: values.timezones,
        minPopulation: values['min-population'] ? Number(values['min-population']) : undefined });
      results = [await importFile(provider, values.file, options)];
    }
    process.stdout.write(JSON.stringify(results, null, 2) + '\n');
    if (results.some((result: ImportResult) => result.status === 'FAILED' || result.counts.rejected > result.counts.duplicates)) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (isEntryPoint(import.meta.url)) {
  main().catch(error => {
    process.stderr.write((error instanceof Error ? error.message : 'Import failed') + '\n');
    process.exitCode = 1;
    return mongoose.disconnect();
  });
}
