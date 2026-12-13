# Testing

## Commands

```bash
npm test              # run all tests once (Vitest)
npm run test:watch    # watch mode
npm run check         # typecheck + lint + format check + tests (the full local quality gate)
npm run build         # typecheck + production build
```

## Strategy

| Layer          | Tooling                                       | What is verified                                                                               |
| -------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Pure logic     | Vitest                                        | Matrix/similarity maths, view operations, geometry, shapes, brushes, colour, shortcuts, stores |
| Property-style | Vitest + seeded PRNG (`mulberry32`)           | Random round-trips, 10,000-step drift checks, reversed operation sequences                     |
| Engine         | Vitest                                        | Document batch ops, commands, selection, transient move/erase, snapshot semantics              |
| Rendering      | Vitest + recording canvas stub + fake timers  | Draw-call sequences, transform matrices, adaptive rebake policy, overlays, HiDPI sizing        |
| Input          | Vitest + jsdom `PointerEvent` / `WheelEvent`  | Coordinate mapping through the view, sessions per tool, wheel, modifiers, Escape               |
| UI integration | Testing Library + user-event                  | Drawing, shapes, selection, view controls, Space-pan, background, eraser modes, dialogs        |
| Static         | `tsc` (strict), ESLint (type-aware), Prettier | Types, hooks rules, consistent style                                                           |

Test files sit next to the code they test (`*.test.ts` / `*.test.tsx`). Shared helpers live in
`src/test/`:

- `setup.ts` installs jest-dom matchers, a `ResizeObserver` stub (jsdom has no layout engine) and
  the canvas stub.
- `canvasStub.ts` gives every `<canvas>` a **recording 2D context**. jsdom does not implement the
  Canvas API, so the stub records method calls and stores property writes. Rendering code then runs
  unmodified, and tests can assert on draw-call sequences, for example that a live eraser is
  previewed with a single composited `drawImage` rather than painted on top.
- `fixtures.ts` builds deterministic strokes, sample sequences and id generators.

Randomised tests use the seeded `mulberry32` generator from `src/math/random.ts`, so every run
tests the same cases and any failure reproduces exactly.

## Edge cases covered

- Pointer cancelled mid-stroke, listeners detached mid-stroke, secondary pointers during a stroke.
- Undo while a stroke is in progress (commit-then-undo, redo restores it).
- Clearing an empty canvas (rejected), clearing and restoring paint order.
- 1,000-stroke histories, history limits dropping old entries while keeping their effect.
- Shortcuts while typing in text fields (suppressed), auto-repeat (only for repeatable actions).
- Insecure contexts without `crypto.randomUUID` (UUID fallback).
- Invalid device pixel ratios and oversized displays (backing-store cap).
- Singular matrices (rejected), zoom clamping at both limits, rotation wrap-around after a full turn.
- Non-contiguous deletes restored in exact order; moves undone/redone 1,000 times without drift.
- Escape during a stroke, a move or a marquee; undo requested mid-drag; clicks that are not drags.
- Fast eraser sweeps (path sampled between events), eraser strokes never selectable.
- Pencil texture when `CanvasPattern` is unavailable (falls back to a flat colour).

## Automated tests vs. real-browser verification

Automated tests run in **jsdom**, which has no rendering. They prove logic and draw-call
behaviour, not pixels. At the end of each iteration the app is also exercised in a real browser.
This table records what was checked and how.

| Iteration | Environment                                                     | Verified                                                                                                                                                                                      |
| --------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1         | Headless Chromium (Playwright 1.66) against `npm run dev`, WSL2 | Workspace renders; pen/marker/highlighter draw (pixel alpha sampled); eraser clears pixels and undo restores them; clear + undo; ink survives resize; 2× DPR backing store; no console errors |
| 2         | Headless Chromium (Playwright 1.66) against `npm run dev`, WSL2 | See the iteration 2 log below                                                                                                                                                                 |

### Iteration 2 log (pixels read back with `getImageData`)

- **Ctrl + wheel zoom** at (300, 200) reached 232%. The ink under the anchor stayed there, and a
  stroke point 80 px to the right of it appeared at 80·s px. A pixel off the line was background.
- **Ctrl + 0** restored 100% with the ink back in place.
- **Space + drag** set the hand tool while held and moved the ink by exactly the drag offset.
  **Middle-button drag** moved it back.
- **`.` twice** showed the "Rotation 30°" indicator, and clicking it reset the rotation.
- **Pencil vs pen**, same colour and size, at DPR 2: the pen's red channel was constant (1
  distinct value over 100 px), while the pencil's ranged from 94 to 212 (69 distinct values).
- **Shapes:**
  - Shift + rectangle produced a square (ink on the right and bottom edges at the expected
    coordinates).
  - Alt + Shift ellipse was centred on the press point.
  - The undo label read "Undo draw shape".
- **Selection:**
  - Clicking a stroke gave "1 selected".
  - Dragging moved the ink (old location became background, new location inked), with an
    "Undo move" label.
  - Delete removed it, and Ctrl + Z restored it.
  - A marquee selected exactly the 2 shapes it touched, and Escape cleared the selection.
- **Stroke eraser** removed one whole stroke (5 → 4) with the label "Undo erase strokes".
- **Backgrounds:** the empty pixel was `[22, 23, 27, 255]` on dark, `[247, 247, 244, 255]` on
  light, and `[0, 0, 0, 0]` on transparent.
- **Zoom to fit** set 117% for the test drawing.
- **Console:** no errors. The only warning was Chromium's `willReadFrequently` hint, caused by the
  test harness's own repeated `getImageData` calls.

**Not verified in a real browser in this iteration:**

- the transformed-bitmap path for documents whose rebuild exceeds 6 ms (covered by unit tests
  only);
- trackpad pinch and real pen or touch hardware;
- Windows Chrome/Edge specifically: the checks ran in Linux headless Chromium under WSL2;
- that Ctrl + `=`/`-` is kept from the browser's page zoom on Windows. The handler calls
  `preventDefault`, which Chromium honours, but this was not observed on Windows.

No physical webcam testing applies yet. Hand tracking starts in iteration 3, and from then on this
table will separate fixture-based results from physical-camera checks.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on pull requests:

- **Static checks** (Ubuntu): `typecheck`, `lint`, `format:check`.
- **Tests and build** on **Ubuntu and Windows**: Windows is the primary target platform.
