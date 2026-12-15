# CPU timing benchmark

<!-- Written by `npm run bench:cpu` (scripts/bench-cpu.mjs). Wall-clock timings of one run. -->

Measured 2026-12-15 with Node v22.24.0 on Linux 6.18.58.1-microsoft-standard-WSL2 (x64),
12th Gen Intel(R) Core(TM) i9-12900HK (20 threads), 8 GB RAM.

These are **wall-clock times of one run on one machine**, not guarantees: they vary between
runs and between machines (over three runs on this machine the medians moved by under 10%,
the 95th percentiles by up to 50%). Rerun `npm run bench:cpu` to measure
yours. Node runs the same V8 engine as Chrome and Edge but without a page, rendering or
garbage from the UI, so the browser adds overhead; rendering itself is measured by the
in-app rendering benchmark instead (see [performance.md](../performance.md)).

| Operation | Workload | Unit | Median | p95 | Samples |
| --- | --- | --- | ---: | ---: | ---: |
| Hand pipeline, one hand drawing | 5.3 s of 30 fps frames, 20 runs | per frame | 30 µs | 97 µs | 3,180 |
| Hand pipeline, two hands zooming | 3 s of 30 fps frames, 20 runs | per frame | 32 µs | 78 µs | 1,800 |
| Shape recognition | 120 synthetic hand-drawn shapes, 120–320 units | per stroke | 0.19 ms | 0.29 ms | 600 |
| Save a project (serialise) | 5,000 strokes × 100 samples (10.9 MB JSON) | per save | 182.3 ms | 233.7 ms | 15 |
| Open a project (parse and validate) | 5,000 strokes × 100 samples | per open | 146.0 ms | 268.7 ms | 15 |
| Open the example drawing (incl. timeline check) | 18 strokes, 29 timeline events | per open | 0.49 ms | 0.99 ms | 200 |
| Replay seek to a random time | example drawing, checkpoints every 64 steps | per seek | 20 µs | 58 µs | 400 |

- **Hand pipeline** is what the performance panel calls _gesture processing_: hand identity,
  hand model, cursor filters, gesture state machines, the two-hand coordinator and the hand
  input controller (tool sessions, stroke conditioning) for one tracker result. Inference is
  not included; it runs in the worker and is measured in the browser.
- Synthetic hands from `src/test/gestureFixtures.ts`; seeded strokes and drawings.
