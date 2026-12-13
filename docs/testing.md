# Testing

## Commands

```bash
npm test              # run all tests once (Vitest)
npm run test:watch    # watch mode
npm run check         # typecheck + lint + format check + tests (the full local quality gate)
npm run build         # typecheck + production build
```

## Strategy

| Layer          | Tooling                                       | What is verified                                                  |
| -------------- | --------------------------------------------- | ----------------------------------------------------------------- |
| Pure logic     | Vitest                                        | Geometry, brushes, colour, shortcuts, store reducers              |
| Engine         | Vitest                                        | Document mutations, command history, snapshot semantics           |
| Rendering      | Vitest + recording canvas stub                | Draw-call sequences, cache invalidation, HiDPI sizing             |
| Input          | Vitest + jsdom `PointerEvent`                 | Coordinate mapping, coalesced events, multi-pointer rejection     |
| UI integration | Testing Library + user-event                  | Drawing via pointer events, undo/redo, dialogs, shortcuts, naming |
| Static         | `tsc` (strict), ESLint (type-aware), Prettier | Types, hooks rules, consistent style                              |

Test files sit next to the code they test (`*.test.ts` / `*.test.tsx`). Shared helpers live in
`src/test/`:

- `setup.ts` installs jest-dom matchers, a `ResizeObserver` stub (jsdom has no layout engine) and
  the canvas stub.
- `canvasStub.ts` gives every `<canvas>` a **recording 2D context**. jsdom does not implement the
  Canvas API, so the stub records method calls and stores property writes. Rendering code then runs
  unmodified, and tests can assert on draw-call sequences, for example that a live eraser is
  previewed with a single composited `drawImage` rather than painted on top.
- `fixtures.ts` builds deterministic strokes, sample sequences and id generators.

## Edge cases covered

- Pointer cancelled mid-stroke, listeners detached mid-stroke, secondary pointers during a stroke.
- Undo while a stroke is in progress (commit-then-undo, redo restores it).
- Clearing an empty canvas (rejected), clearing and restoring paint order.
- 1,000-stroke histories, history limits dropping old entries while keeping their effect.
- Shortcuts while typing in text fields (suppressed), auto-repeat (only for repeatable actions).
- Insecure contexts without `crypto.randomUUID` (UUID fallback).
- Invalid device pixel ratios and oversized displays (backing-store cap).

## Automated tests vs. real-browser verification

Automated tests run in **jsdom**, which has no rendering. They prove logic and draw-call
behaviour, not pixels. At the end of each iteration the app is also exercised in a real browser.
This table records what was checked and how.

| Iteration | Environment                                                     | Verified                                                                                                                                                                                      |
| --------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1         | Headless Chromium (Playwright 1.66) against `npm run dev`, WSL2 | Workspace renders; pen/marker/highlighter draw (pixel alpha sampled); eraser clears pixels and undo restores them; clear + undo; ink survives resize; 2× DPR backing store; no console errors |

No physical webcam testing applies yet. Hand tracking starts in iteration 3, and from then on this
table will separate fixture-based results from physical-camera checks.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on pull requests:

- **Static checks** (Ubuntu): `typecheck`, `lint`, `format:check`.
- **Tests and build** on **Ubuntu and Windows**: Windows is the primary target platform.
