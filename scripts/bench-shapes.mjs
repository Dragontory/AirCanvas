#!/usr/bin/env node
/**
 * Runs the synthetic shape-recognition benchmark (src/recognition/benchmark.ts) and writes the results to
 * docs/benchmarks/shape-recognition.md. The benchmark is seeded, so the output only changes when
 * the recogniser, its thresholds or the synthetic strokes change.
 *
 *   npm run bench:shapes            regenerate the results file
 *   npm run bench:shapes -- --check exit 1 if the file is out of date
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { argv, exit } from 'node:process';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, 'docs/benchmarks/shape-recognition.md');

const started = performance.now();
const { module } = await runnerImport(resolve(root, 'src/recognition/benchmark.ts'), {
  root,
  configFile: false,
  logLevel: 'error',
});
const report = module.renderShapeBenchmark();
const seconds = ((performance.now() - started) / 1000).toFixed(1);

if (argv.includes('--check')) {
  const current = await readFile(target, 'utf8').catch(() => '');
  if (current !== report) {
    console.error(
      'docs/benchmarks/shape-recognition.md is out of date. Run `npm run bench:shapes`.',
    );
    exit(1);
  }
  console.log(`docs/benchmarks/shape-recognition.md is up to date (${seconds} s).`);
} else {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, report);
  console.log(`Wrote docs/benchmarks/shape-recognition.md (${seconds} s).`);
}
