import type { CanvasBackground } from '../render/background';
import { ReplayPlayer } from './replayPlayer';
import type { ReplayScript } from './replayScript';
import { ReplaySurface } from './replaySurface';

/**
 * Timelapse video export with the browser's own encoder (`MediaRecorder` on a canvas stream).
 * The replay is played into a hidden canvas at the speed that makes it last the chosen length,
 * and recorded as it plays, so recording takes as long as the video. Nothing leaves the browser.
 */

export interface TimelapseFormat {
  readonly mimeType: string;
  readonly extension: string;
  readonly label: string;
}

/** Preferred first: WebM (Chromium, Firefox), then MP4 (Safari). */
const CANDIDATES: readonly TimelapseFormat[] = [
  { mimeType: 'video/webm;codecs=vp9', extension: '.webm', label: 'WebM (VP9)' },
  { mimeType: 'video/webm;codecs=vp8', extension: '.webm', label: 'WebM (VP8)' },
  { mimeType: 'video/webm', extension: '.webm', label: 'WebM' },
  { mimeType: 'video/mp4;codecs=avc1', extension: '.mp4', label: 'MP4 (H.264)' },
  { mimeType: 'video/mp4', extension: '.mp4', label: 'MP4' },
];

/** The video format this browser can record, or null when it cannot record a canvas. */
export function timelapseFormat(): TimelapseFormat | null {
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof HTMLCanvasElement === 'undefined' ||
    typeof HTMLCanvasElement.prototype.captureStream !== 'function'
  ) {
    return null;
  }
  return CANDIDATES.find((format) => MediaRecorder.isTypeSupported(format.mimeType)) ?? null;
}

export const TIMELAPSE_SIZES = {
  '720p': { width: 1280, height: 720, bitsPerSecond: 5_000_000 },
  '1080p': { width: 1920, height: 1080, bitsPerSecond: 8_000_000 },
} as const;
export type TimelapseSize = keyof typeof TIMELAPSE_SIZES;

/** The playback speed that fits `duration` (replay ms) into `length` (ms), never below 1×. */
export function timelapseSpeed(duration: number, length: number): number {
  return Math.max(1, duration / Math.max(1, length));
}

export const TIMELAPSE_FPS = 30;
/** The last frame is held this long so the finished drawing can be seen. */
export const TIMELAPSE_END_HOLD_MS = 1500;
/** Videos have no transparency: a transparent canvas is recorded on the dark background. */
const OPAQUE_FALLBACK = '#16171b';

export interface TimelapseOptions {
  readonly script: ReplayScript;
  readonly background: CanvasBackground;
  readonly size: TimelapseSize;
  /** Target length of the video (ms). */
  readonly length: number;
  readonly showCursor: boolean;
  readonly format: TimelapseFormat;
  /** Fraction done, 0–1. */
  readonly onProgress?: (fraction: number) => void;
  readonly signal?: AbortSignal;
}

export class TimelapseCancelled extends Error {
  constructor() {
    super('Recording cancelled');
    this.name = 'TimelapseCancelled';
  }
}

export async function recordTimelapse(options: TimelapseOptions): Promise<Blob> {
  const { width, height, bitsPerSecond } = TIMELAPSE_SIZES[options.size];
  const canvas = document.createElement('canvas');
  // Kept in the document (some browsers only capture attached canvases) but out of sight.
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = `position:fixed;left:-${width + 100}px;top:0;width:${width}px;height:${height}px;pointer-events:none`;
  document.body.append(canvas);

  const player = new ReplayPlayer(options.script);
  const surface = new ReplaySurface(canvas, player, {
    background: { color: options.background.color ?? OPAQUE_FALLBACK, grid: 'none' },
    showCursor: options.showCursor,
    paintCaption: true,
  });
  surface.resize({ cssWidth: width, cssHeight: height, devicePixelRatio: 1 });
  player.seek(0);
  surface.renderer.renderNow();

  const stream = canvas.captureStream(TIMELAPSE_FPS);
  const recorder = new MediaRecorder(stream, {
    mimeType: options.format.mimeType,
    videoBitsPerSecond: bitsPerSecond,
  });
  const chunks: Blob[] = [];
  recorder.addEventListener('dataavailable', (event) => {
    if (event.data.size > 0) {
      chunks.push(event.data);
    }
  });
  const stopped = new Promise<void>((resolve) => {
    recorder.addEventListener('stop', () => {
      resolve();
    });
  });

  const speed = timelapseSpeed(player.duration, options.length);
  const total = player.duration / speed + TIMELAPSE_END_HOLD_MS;
  let frame = 0;
  let cancelled = false;
  const cleanUp = () => {
    cancelAnimationFrame(frame);
    for (const track of stream.getTracks()) {
      track.stop();
    }
    surface.dispose();
    player.dispose();
    canvas.remove();
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        cancelled = true;
        reject(new TimelapseCancelled());
      };
      if (options.signal?.aborted === true) {
        abort();
        return;
      }
      options.signal?.addEventListener('abort', abort, { once: true });
      recorder.start(1000);
      const started = performance.now();
      const tick = () => {
        if (cancelled) {
          return;
        }
        const elapsed = performance.now() - started;
        player.seek(elapsed * speed);
        surface.renderer.renderNow();
        options.onProgress?.(Math.min(1, elapsed / total));
        if (elapsed >= total) {
          options.signal?.removeEventListener('abort', abort);
          resolve();
          return;
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    });
  } finally {
    // A recorder that never started fires no "stop" event.
    if (recorder.state !== 'inactive') {
      recorder.stop();
      await stopped;
    }
    cleanUp();
  }
  return new Blob(chunks, { type: options.format.mimeType.split(';')[0] });
}
