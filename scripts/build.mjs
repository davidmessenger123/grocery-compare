#!/usr/bin/env node
/**
 * Build standalone executables (no Node install needed to run them).
 *
 *   npm run build                      all targets
 *   npm run build -- linux-x64         one or more named targets
 *
 * Steps: bundle the CLI into one CommonJS file with esbuild, turn it into a
 * Node single-executable-application (SEA) blob with web/ and the GraphQL
 * query embedded as assets, then inject the blob into an official Node binary
 * for each target. Every target is built from any host OS, because the blob is
 * platform-independent and postject understands ELF and PE files.
 *
 * Output goes to dist/, with a SHA256SUMS file.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile, copyFile, chmod } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { inject } from 'postject';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const DOWNLOADS = join(ROOT, '.cache', 'node-dist');
const NAME = 'grocery-compare';
const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

// The blob must be injected into the same Node version that produced it.
const NODE_VERSION = process.version;

const TARGETS = {
  'linux-x64': { archive: `node-${NODE_VERSION}-linux-x64.tar.gz`, member: 'bin/node', exe: `${NAME}-linux-x64` },
  'linux-arm64': { archive: `node-${NODE_VERSION}-linux-arm64.tar.gz`, member: 'bin/node', exe: `${NAME}-linux-arm64` },
  'win-x64': { archive: 'win-x64/node.exe', member: null, exe: `${NAME}-win-x64.exe` },
};

const log = (msg) => console.log(`[build] ${msg}`);

async function listFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full)));
    else out.push(full);
  }
  return out;
}

async function download(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
}

let shasums = null;
async function expectedSha(file) {
  if (!shasums) {
    const res = await fetch(`https://nodejs.org/dist/${NODE_VERSION}/SHASUMS256.txt`);
    if (!res.ok) throw new Error(`Could not fetch Node checksums (${res.status})`);
    shasums = await res.text();
  }
  const line = shasums.split('\n').find((l) => l.trim().endsWith(`  ${file}`));
  if (!line) throw new Error(`No checksum published for ${file}`);
  return line.split(/\s+/)[0];
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** Download (once) and verify an official Node binary; return its path. */
async function nodeBinary(target) {
  const { archive, member } = TARGETS[target];
  const dir = join(DOWNLOADS, NODE_VERSION, target);
  const binary = join(dir, member ? 'node' : 'node.exe');
  if (existsSync(binary)) return binary;

  await mkdir(dir, { recursive: true });
  const archivePath = join(dir, archive.split('/').pop());
  log(`downloading Node ${NODE_VERSION} for ${target}`);
  await download(`https://nodejs.org/dist/${NODE_VERSION}/${archive}`, archivePath);

  const actual = sha256(await readFile(archivePath));
  if (actual !== (await expectedSha(archive))) {
    await rm(archivePath, { force: true });
    throw new Error(`Checksum mismatch for ${archive}`);
  }

  if (member) {
    const top = archive.replace(/\.tar\.gz$/, '');
    execFileSync('tar', ['-xzf', archivePath, '-C', dir, '--strip-components=2', `${top}/${member}`]);
    await rm(archivePath);
  }
  return binary;
}

async function main() {
  const wanted = process.argv.slice(2);
  for (const t of wanted) {
    if (!TARGETS[t]) throw new Error(`Unknown target "${t}". Known: ${Object.keys(TARGETS).join(', ')}`);
  }
  const targets = wanted.length ? wanted : Object.keys(TARGETS);

  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });

  // 1. Bundle. SEA runs a single CommonJS script, so the ESM sources are
  //    bundled; import.meta.url is mapped onto the bundle's own location.
  const bundle = join(DIST, `${NAME}.cjs`);
  log('bundling');
  await build({
    entryPoints: [join(ROOT, 'bin', 'grocery-compare.mjs')],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    banner: { js: 'const __import_meta_url = require("node:url").pathToFileURL(__filename).href;' },
    define: { 'import.meta.url': '__import_meta_url' },
    legalComments: 'none',
    logLevel: 'warning',
  });

  // 2. SEA blob with embedded assets.
  const assetFiles = [
    ...(await listFiles(join(ROOT, 'web'))),
    join(ROOT, 'src', 'stores', 'ww-query.graphql'),
  ];
  const assets = Object.fromEntries(
    assetFiles.map((f) => [relative(ROOT, f).split('\\').join('/'), f]),
  );
  const blob = join(DIST, 'sea-prep.blob');
  const seaConfig = join(DIST, 'sea-config.json');
  await writeFile(seaConfig, JSON.stringify({
    main: bundle,
    output: blob,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false, // a code cache would tie the blob to the host platform
    assets,
  }, null, 2));
  log(`creating SEA blob (${Object.keys(assets).length} assets)`);
  execFileSync(process.execPath, ['--experimental-sea-config', seaConfig], { stdio: 'inherit' });
  const blobData = await readFile(blob);

  // 3. Inject into each target's Node binary.
  const sums = [];
  for (const target of targets) {
    const out = join(DIST, TARGETS[target].exe);
    await copyFile(await nodeBinary(target), out);
    await chmod(out, 0o755);
    log(`injecting into ${TARGETS[target].exe}`);
    // Node's Windows binary is Authenticode-signed; injecting invalidates that
    // signature. Re-sign on Windows with signtool if you have a certificate.
    await inject(out, 'NODE_SEA_BLOB', blobData, { sentinelFuse: SEA_FUSE });
    sums.push(`${sha256(await readFile(out))}  ${TARGETS[target].exe}`);
  }

  await writeFile(join(DIST, 'SHA256SUMS'), `${sums.join('\n')}\n`);
  for (const f of [bundle, blob, seaConfig]) await rm(f);
  log(`done: ${targets.map((t) => `dist/${TARGETS[t].exe}`).join(', ')}`);
}

main().catch((e) => {
  console.error(`[build] error: ${e.message}`);
  process.exit(1);
});
