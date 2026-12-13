import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import manifest from '../src/tracking/modelManifest.json' with { type: 'json' };

/** URL prefix the WASM runtime is served under (relative to the app's base URL). */
export const MEDIAPIPE_WASM_PREFIX = 'mediapipe/';

/**
 * The ES-module flavour of the runtime: the tracker runs in a module worker, where the loader
 * script is brought in with `import()` rather than `importScripts`.
 */
export const MEDIAPIPE_WASM_FILES = [
  'vision_wasm_module_internal.js',
  'vision_wasm_module_internal.wasm',
] as const;

const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
};

/** Absolute path of a runtime file, resolved through the package's own `exports` map. */
function wasmFilePath(name: string): string {
  return createRequire(import.meta.url).resolve(`@mediapipe/tasks-vision/${name}`);
}

function modelProblem(root: string): string | null {
  const path = join(root, 'public/models', manifest.handLandmarker.file);
  if (!existsSync(path)) {
    return 'is missing';
  }
  return statSync(path).size === manifest.handLandmarker.bytes ? null : 'has the wrong size';
}

/**
 * Serves MediaPipe's WASM runtime from the installed npm package, so it always matches the
 * JavaScript API version, needs no copy step, and is never fetched from a CDN.
 *
 * - Dev: a middleware answers `/mediapipe/<file>` straight from `node_modules`, bypassing Vite's
 *   module transforms (the loader must reach the worker byte-for-byte).
 * - Build: the same files are emitted into `dist/mediapipe/`.
 *
 * It also warns at startup when the hand-tracking model has not been downloaded yet.
 */
export function mediapipeAssets(): Plugin {
  let root = process.cwd();
  let base = '/';
  return {
    name: 'aircanvas:mediapipe-assets',
    configResolved(config) {
      root = config.root;
      base = config.base;
    },
    buildStart() {
      const problem = modelProblem(root);
      if (problem !== null) {
        this.warn(
          `public/models/${manifest.handLandmarker.file} ${problem}. Drawing works, but hand ` +
            'tracking needs it: run `npm run setup:model`.',
        );
      }
    },
    configureServer(server) {
      const prefix = `${base}${MEDIAPIPE_WASM_PREFIX}`;
      server.middlewares.use((request, response, next) => {
        const pathname = (request.url ?? '').split('?')[0] ?? '';
        if (!pathname.startsWith(prefix)) {
          next();
          return;
        }
        const name = pathname.slice(prefix.length);
        if (!(MEDIAPIPE_WASM_FILES as readonly string[]).includes(name)) {
          response.statusCode = 404;
          response.end();
          return;
        }
        const extension = name.slice(name.lastIndexOf('.'));
        response.setHeader('Content-Type', CONTENT_TYPES[extension] ?? 'application/octet-stream');
        response.setHeader('Cache-Control', 'no-cache');
        createReadStream(wasmFilePath(name)).pipe(response);
      });
    },
    generateBundle() {
      for (const name of MEDIAPIPE_WASM_FILES) {
        this.emitFile({
          type: 'asset',
          fileName: `${MEDIAPIPE_WASM_PREFIX}${name}`,
          source: readFileSync(wasmFilePath(name)),
        });
      }
    },
  };
}
