#!/usr/bin/env node
/**
 * Writes lab/tests/data/reference.json: filter outputs and hand features computed by the app's
 * TypeScript code, which the Python lab's tests compare its ports with (src/test/labReference.ts).
 *
 *   npm run lab:reference            regenerate the file
 *   npm run lab:reference -- --check exit 1 if it is out of date
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { argv, exit } from 'node:process';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, 'lab/tests/data/reference.json');
const names = ['right_hands', 'thumb_up', 'pointing_up', 'victory', 'fist'];
const fixtures = Object.fromEntries(
  await Promise.all(
    names.map(async (name) => [
      name,
      await readFile(resolve(root, `src/test/fixtures/landmarks/${name}.json`), 'utf8'),
    ]),
  ),
);
const { module } = await runnerImport(resolve(root, 'src/test/labReference.ts'), {
  root,
  configFile: false,
  logLevel: 'error',
});
const reference = module.labReference(fixtures);

if (argv.includes('--check')) {
  const current = await readFile(target, 'utf8').catch(() => '');
  if (current !== reference) {
    console.error('lab/tests/data/reference.json is out of date. Run `npm run lab:reference`.');
    exit(1);
  }
  console.log('lab/tests/data/reference.json is up to date.');
} else {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, reference);
  console.log('Wrote lab/tests/data/reference.json.');
}
