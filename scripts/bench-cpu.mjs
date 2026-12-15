#!/usr/bin/env node
/**
 * Measures main-thread CPU timings in Node (src/perf/cpuBenchmark.ts) and writes them, with the
 * machine they were measured on, to docs/benchmarks/cpu-timing.md. Wall-clock timings change
 * from run to run, so there is no --check mode: the file records one measured run.
 *
 *   npm run bench:cpu            measure and write the results file
 *   npm run bench:cpu -- --print measure and print without writing
 */
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { dirname, resolve } from 'node:path';
import { argv, version } from 'node:process';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, 'docs/benchmarks/cpu-timing.md');

const started = performance.now();
const { module } = await runnerImport(resolve(root, 'src/perf/cpuBenchmark.ts'), {
  root,
  configFile: false,
  logLevel: 'error',
});
const rows = module.runCpuBenchmark();
const report = module.renderCpuBenchmark(rows, {
  cpu: os.cpus()[0]?.model.trim() ?? 'unknown CPU',
  threads: os.cpus().length,
  memoryGb: Math.round(os.totalmem() / 1024 ** 3),
  platform: `${os.type()} ${os.release()} (${os.arch()})`,
  node: version,
  date: new Date().toISOString().slice(0, 10),
});
const seconds = ((performance.now() - started) / 1000).toFixed(1);

if (argv.includes('--print')) {
  console.log(report);
} else {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, report);
  console.log(`Wrote docs/benchmarks/cpu-timing.md (${seconds} s).`);
}
