#!/usr/bin/env node
/**
 * Downloads the MediaPipe hand-tracking model into public/models/ and verifies it.
 *
 *   npm run setup:model                  download (skipped if a verified copy exists)
 *   npm run setup:model -- --check       verify only; exit code 1 if missing or corrupt
 *   npm run setup:model -- --from FILE   install a copy you downloaded yourself (proxies, offline)
 *
 * The URL, size and SHA-256 are pinned in src/tracking/modelManifest.json, so every install
 * gets byte-identical weights. The only network request is the download itself.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { argv, exit, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(
  await readFile(join(root, 'src/tracking/modelManifest.json'), 'utf8'),
).handLandmarker;
const destination = join(root, 'public/models', manifest.file);

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function describe(bytes) {
  return `${(bytes.length / 1024 / 1024).toFixed(1)} MiB, sha256 ${sha256(bytes).slice(0, 16)}…`;
}

/** Returns null when `bytes` matches the manifest, otherwise a reason. */
function verify(bytes) {
  if (bytes.length !== manifest.bytes) {
    return `expected ${manifest.bytes} bytes, got ${bytes.length}`;
  }
  const digest = sha256(bytes);
  if (digest !== manifest.sha256) {
    return `SHA-256 mismatch (expected ${manifest.sha256}, got ${digest})`;
  }
  return null;
}

async function readExisting() {
  return existsSync(destination) ? new Uint8Array(await readFile(destination)) : null;
}

async function install(bytes) {
  const problem = verify(bytes);
  if (problem !== null) {
    throw new Error(`Refusing to install the model: ${problem}.`);
  }
  await mkdir(dirname(destination), { recursive: true });
  // Write then rename, so an interrupted run never leaves a truncated model behind.
  const temporary = `${destination}.partial`;
  await writeFile(temporary, bytes);
  await rename(temporary, destination);
  console.log(`Installed ${manifest.file} (${describe(bytes)}) → public/models/`);
}

async function download() {
  console.log(`Downloading ${manifest.file} (${(manifest.bytes / 1024 / 1024).toFixed(1)} MiB)…`);
  const response = await fetch(manifest.url);
  if (!response.ok || response.body === null) {
    throw new Error(`Download failed: HTTP ${response.status} ${response.statusText}`);
  }
  const chunks = [];
  let received = 0;
  for await (const chunk of response.body) {
    chunks.push(chunk);
    received += chunk.length;
    if (stdout.isTTY) {
      stdout.write(`\r  ${Math.round((received / manifest.bytes) * 100)}%`);
    }
  }
  if (stdout.isTTY) {
    stdout.write('\n');
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

async function main() {
  const args = argv.slice(2);
  const existing = await readExisting();
  const existingProblem = existing === null ? 'missing' : verify(existing);

  if (args.includes('--check')) {
    if (existingProblem === null) {
      console.log(`${manifest.file}: OK (${describe(existing)})`);
      return;
    }
    console.error(`${manifest.file}: ${existingProblem}. Run \`npm run setup:model\`.`);
    exit(1);
  }

  const fromIndex = args.indexOf('--from');
  if (fromIndex !== -1) {
    const source = args[fromIndex + 1];
    if (source === undefined) {
      throw new Error('--from needs a file path.');
    }
    await install(new Uint8Array(await readFile(resolve(source))));
    return;
  }

  if (existingProblem === null) {
    console.log(`${manifest.file} is already installed and verified (${describe(existing)}).`);
    return;
  }
  if (existing !== null) {
    console.warn(`Existing ${manifest.file} is invalid (${existingProblem}); replacing it.`);
    await rm(destination);
  }
  await install(await download());
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  console.error(
    `If you are behind a proxy, download ${manifest.url} in a browser and run\n` +
      '  npm run setup:model -- --from <path-to-downloaded-file>',
  );
  exit(1);
});
