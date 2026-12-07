import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** True when this module is the script node was started with (paths compared case-insensitively on Windows). */
export function isEntryPoint(moduleUrl: string) {
  if (!process.argv[1]) return false;
  const normalize = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
  return normalize(fileURLToPath(moduleUrl)) === normalize(process.argv[1]);
}
