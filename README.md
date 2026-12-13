# AirCanvas

**Draw beyond the screen.**

AirCanvas is a real-time drawing studio for the browser, built to be controlled with your hands
through an ordinary webcam. Everything runs locally: no accounts, no cloud inference, and webcam
frames never leave your machine.

[![CI](https://github.com/Dragontory/AirCanvas/actions/workflows/ci.yml/badge.svg)](https://github.com/Dragontory/AirCanvas/actions/workflows/ci.yml)

> **Project status: early development, iteration 1 of 11.** The drawing studio works today
> with mouse, pen and touch. Hand tracking, gestures, AR and 3D modes are planned and **not yet
> implemented**. See [ROADMAP.md](ROADMAP.md) for exactly what exists and what is next.

![AirCanvas workspace in iteration 1](docs/images/workspace-iteration-1.png)

<sub>Screenshot of the running application (iteration 1, headless Chromium, 1440×860).</sub>

## Features

### Available now

- **Drawing studio:** a large dot-grid canvas, tool rail, collapsible inspector and status bar. It
  opens straight into a usable workspace.
- **Brushes:** pen, marker, highlighter and eraser, each remembering its own size and opacity.
- **Smooth ink:** coalesced high-frequency pointer samples, distance-based decimation, and C¹-continuous
  midpoint Bézier curves.
- **Vector document:** every stroke keeps timestamped samples, pressure, brush, colour, width,
  opacity and layer id, ready for replay, export and re-processing later.
- **Non-destructive eraser:** eraser strokes are vectors composited with `destination-out`, so erasing is undoable.
- **Undo/redo:** a command-pattern history covering drawing, erasing and clearing (with confirmation).
- **Colour:** a curated palette, the system colour picker, hex entry and recent colours.
- **Fast rendering:** committed strokes are cached and only the live stroke is redrawn, with on-demand
  `requestAnimationFrame`, HiDPI output and zero work while idle.
- **Keyboard first:** tool, size, undo/redo, panel and fullscreen shortcuts, plus a built-in reference (`?`).

### Planned

Webcam hand tracking (MediaPipe, 21 landmarks, two hands) · gesture state machine (pinch to draw,
fist to pan, open palm for a radial menu) · One Euro filtering · two-handed zoom/rotate ·
layers · IndexedDB projects and autosave · PNG/SVG/GLB export · AR drawing over the webcam feed ·
3D spatial drawing · smart shape recognition · replay and timelapse · calibration wizard ·
performance panel. Each item is scheduled in [ROADMAP.md](ROADMAP.md).

## Quick start

**Requirements:** [Node.js](https://nodejs.org/) 22.12 or newer (npm 10+), and a current desktop
browser (Chrome, Edge, Firefox or Safari).

### Windows (PowerShell)

```powershell
git clone https://github.com/Dragontory/AirCanvas.git
cd AirCanvas
npm install
npm run dev
```

### macOS / Linux

```bash
git clone https://github.com/Dragontory/AirCanvas.git
cd AirCanvas
npm install
npm run dev
```

Then open the URL Vite prints (normally <http://localhost:5173>).

To build and serve an optimised production bundle:

```bash
npm run build
npm run preview
```

## Usage

Draw by clicking and dragging on the canvas with a mouse, pen or finger. Pick a brush from the
left rail, then adjust its size, opacity and colour in the inspector on the right.

### Keyboard shortcuts

| Action                              | Windows / Linux                  | macOS         |
| ----------------------------------- | -------------------------------- | ------------- |
| Pen / Marker / Highlighter / Eraser | `P` / `M` / `I` / `E`            | same          |
| Decrease / increase size            | `[` / `]`                        | same          |
| Undo                                | `Ctrl+Z`                         | `⌘Z`          |
| Redo                                | `Ctrl+Shift+Z` or `Ctrl+Y`       | `⌘⇧Z` or `⌘Y` |
| Clear canvas (confirms)             | `Ctrl+Delete` / `Ctrl+Backspace` | `⌘⌫`          |
| Cancel the current stroke           | `Esc`                            | `Esc`         |
| Toggle side panel                   | `Ctrl+\`                         | `⌘\`          |
| Toggle fullscreen                   | `F`                              | `F`           |
| Shortcut reference                  | `?`                              | `?`           |

## Architecture

All processing happens in the browser. Hand tracking will run MediaPipe's Hand Landmarker via
WebAssembly in a Web Worker, so there is no server, no frame streaming, and exactly one owner of the
camera. The reasoning, including why a Python/FastAPI backend was considered and rejected, is in
[docs/architecture.md](docs/architecture.md).

```mermaid
flowchart LR
  Pointer["Pointer input<br/>mouse · pen · touch"] --> Engine
  Hands["Hand input<br/>(planned)"] -.-> Engine
  Engine["Drawing engine<br/>document · commands · history"] -- "change events" --> Renderer["Canvas renderer<br/>baked cache + live stroke"]
  Engine -- "discrete snapshots" --> UI["React UI"]
  Store["Editor store<br/>tool · colour · panels"] --> Pointer
  Store --> UI
```

### Tech stack

| Area      | Technology                                                                           |
| --------- | ------------------------------------------------------------------------------------ |
| UI        | React 19, TypeScript 6 (strict), Tailwind CSS 4, Lucide icons, Inter (bundled)       |
| State     | Zustand 5 (UI state) + framework-free drawing engine (document state)                |
| Rendering | Canvas 2D with an incremental bake cache                                             |
| Tooling   | Vite 8, ESLint 10 (type-aware), Prettier, Vitest 5, Testing Library, jsdom           |
| CI        | GitHub Actions on Ubuntu and Windows                                                 |
| Planned   | MediaPipe Tasks Vision, Three.js / React Three Fiber, IndexedDB, optional Python lab |

### Project structure

```
src/
  app/         Composition root, engine context, shortcut table
  engine/      Stroke model, brushes, commands, undo history (no DOM, no React)
  render/      Canvas renderer, Bézier path construction, HiDPI sizing
  input/       Pointer → engine adapter
  state/       Zustand editor store, palette, pointer readout
  components/  UI: layout, canvas, inspector, dialogs, primitives
  hooks/       Fullscreen, keyboard shortcuts, draft inputs, unload guard
  test/        Test setup, recording canvas stub, fixtures
docs/          Technical documentation
```

## Development

| Script               | Purpose                                 |
| -------------------- | --------------------------------------- |
| `npm run dev`        | Start the dev server with hot reload    |
| `npm test`           | Run the test suite once                 |
| `npm run test:watch` | Run tests in watch mode                 |
| `npm run check`      | Typecheck, lint, format check and tests |
| `npm run build`      | Typecheck and build to `dist/`          |
| `npm run format`     | Format all files with Prettier          |

## Documentation

- [Architecture](docs/architecture.md): system design, tracking decision record, module boundaries
- [Drawing engine](docs/drawing-engine.md): data model, smoothing maths, compositing, caching
- [Testing](docs/testing.md): strategy, stubs, real-browser verification log
- [Roadmap](ROADMAP.md): iteration plan and progress

## Known limitations (iteration 1)

- No zoom, pan or rotation yet (iteration 2).
- Drawings are not saved. The browser warns before you leave a page with strokes on it.
  Autosave arrives in iteration 7.
- No export yet (iteration 7).
- The highlighter uses plain alpha blending, so it looks muted on the dark canvas. Blending
  that adapts to the background is planned with background options in iteration 2.

## Troubleshooting

- **`npm install` fails with an engine error:** upgrade to Node.js 22.12 or newer (`node --version`).
- **PowerShell says running scripts is disabled:** run
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or use `npm.cmd` instead of `npm`.
- **Port 5173 is already in use:** Vite picks the next free port automatically; use the URL it prints.

## License

No license has been chosen yet. Until one is added, all rights are reserved by the author.
