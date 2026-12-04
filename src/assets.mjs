/**
 * Read bundled files (the GUI in web/, the Woolworths GraphQL query).
 *
 * When running as a single executable the files are embedded in the binary
 * and read with node:sea. Otherwise they are read from the source tree.
 * Asset names are paths relative to the project root, using forward slashes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSea, getAsset } from 'node:sea';

const IN_SEA = isSea();
const ROOT = IN_SEA ? null : fileURLToPath(new URL('..', import.meta.url));

/** Return the asset's contents as a Buffer, or null if it does not exist. */
export function readAsset(name) {
  try {
    if (IN_SEA) return Buffer.from(getAsset(name));
    return readFileSync(join(ROOT, ...name.split('/')));
  } catch {
    return null;
  }
}

/** Like readAsset, but throws when the asset is missing. */
export function requireAsset(name) {
  const data = readAsset(name);
  if (!data) throw new Error(`Missing bundled file: ${name}`);
  return data;
}
