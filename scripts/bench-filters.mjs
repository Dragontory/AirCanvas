#!/usr/bin/env node
/**
 * Runs the synthetic filter benchmark (src/signal/benchmark/) and writes the results to
 * docs/benchmarks/filter-benchmark.md. The benchmark is seeded, so the output only changes when
 * the filters, presets or scenarios change.
 *
 *   npm run bench:filters            regenerate the results file
 *   npm run bench:filters -- --check exit 1 if the file is out of date
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { argv, exit } from 'node:process';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, 'docs/benchmarks/filter-benchmark.md');

const started = performance.now();
const { module } = await runnerImport(resolve(root, 'src/signal/benchmark/report.ts'), {
  root,
  configFile: false,
  logLevel: 'error',
});
const report = module.renderFilterBenchmark();
const seconds = ((performance.now() - started) / 1000).toFixed(1);

if (argv.includes('--check')) {
  const current = await readFile(target, 'utf8').catch(() => '');
  if (current !== report) {
    console.error(
      'docs/benchmarks/filter-benchmark.md is out of date. Run `npm run bench:filters`.',
    );
    exit(1);
  }
  console.log(`docs/benchmarks/filter-benchmark.md is up to date (${seconds} s).`);
} else {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, report);
  console.log(`Wrote docs/benchmarks/filter-benchmark.md (${seconds} s).`);
}
