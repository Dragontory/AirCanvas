#!/usr/bin/env node
/**
 * Writes the bundled example drawing, public/examples/harbour-at-dusk.aircanvas.json, from
 * src/replay/exampleDrawing.ts (a scripted session drawn through the real drawing engine). The
 * script is deterministic, so the file only changes when the engine, the format or the script do.
 *
 *   npm run example            regenerate the file
 *   npm run example -- --check exit 1 if the file is out of date
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { argv, exit } from 'node:process';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { module } = await runnerImport(resolve(root, 'src/replay/exampleDrawing.ts'), {
  root,
  configFile: false,
  logLevel: 'error',
});
const relative = `public/${module.EXAMPLE_PATH}`;
const target = resolve(root, relative);
const text = module.exampleProjectJson();

if (argv.includes('--check')) {
  const current = await readFile(target, 'utf8').catch(() => '');
  if (current !== text) {
    console.error(`${relative} is out of date. Run \`npm run example\`.`);
    exit(1);
  }
  console.log(`${relative} is up to date.`);
} else {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, text);
  console.log(`Wrote ${relative} (${(text.length / 1024).toFixed(0)} KB).`);
}
