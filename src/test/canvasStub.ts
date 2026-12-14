/**
 * jsdom does not implement the Canvas 2D API. This stub returns a recording context so that
 * rendering code runs unmodified in tests, and lets tests assert which drawing calls were made.
 */

export interface RecordedCall {
  readonly method: string;
  readonly args: readonly unknown[];
  /** For `drawImage`: the context's `globalAlpha` when the image was drawn. */
  readonly alpha?: number;
}

export interface RecordingContext {
  readonly calls: RecordedCall[];
}

const recordings = new WeakMap<HTMLCanvasElement, RecordingContext>();

function createRecordingContext(canvas: HTMLCanvasElement): unknown {
  const recording: RecordingContext = { calls: [] };
  recordings.set(canvas, recording);
  const properties: Record<string | symbol, unknown> = { canvas };
  return new Proxy(properties, {
    get(target, property) {
      if (property in target) {
        return target[property];
      }
      if (typeof property === 'symbol') {
        return undefined;
      }
      if (property === 'measureText') {
        // Approximate metrics so text layout code can run.
        return (text: string) => {
          recording.calls.push({ method: property, args: [text] });
          return { width: text.length * 6 };
        };
      }
      if (property === 'drawImage') {
        return (...args: unknown[]) => {
          const alpha = typeof target.globalAlpha === 'number' ? target.globalAlpha : 1;
          recording.calls.push({ method: property, args, alpha });
        };
      }
      return (...args: unknown[]) => {
        recording.calls.push({ method: property, args });
      };
    },
    set(target, property, value) {
      target[property] = value;
      return true;
    },
  });
}

export function installCanvasStub(): void {
  const contexts = new WeakMap<HTMLCanvasElement, unknown>();
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value(this: HTMLCanvasElement, contextId: string) {
      if (contextId !== '2d') {
        return null;
      }
      let context = contexts.get(this);
      if (context === undefined) {
        context = createRecordingContext(this);
        contexts.set(this, context);
      }
      return context;
    },
  });
}

/** Drawing calls made on `canvas`'s 2D context, oldest first. */
export function recordedCalls(canvas: HTMLCanvasElement): RecordedCall[] {
  return recordings.get(canvas)?.calls ?? [];
}
