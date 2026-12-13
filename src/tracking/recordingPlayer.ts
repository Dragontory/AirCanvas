import type { HandFrame } from '../hands/landmarks';
import { recordingDuration, recordingToFrames, type LandmarkRecording } from '../hands/recording';

export interface FrameScheduler {
  now(): number;
  request(callback: () => void): number;
  cancel(handle: number): void;
}

export const animationFrameScheduler: FrameScheduler = {
  now: () => performance.now(),
  request: (callback) => requestAnimationFrame(callback),
  cancel: (handle) => {
    cancelAnimationFrame(handle);
  },
};

export interface RecordingPlayerOptions {
  readonly onFrame: (frame: HandFrame) => void;
  /** Called when playback wraps around (looping) so consumers can reset per-hand state. */
  readonly onLoop?: () => void;
  readonly onEnd?: () => void;
  readonly loop?: boolean;
  readonly scheduler?: FrameScheduler;
}

/**
 * Plays a landmark recording in real time, as if it were a live camera: on each display frame it
 * emits the most recent recorded frame that is due, with timestamps on the current clock.
 * Frames that fall between two display frames are skipped, as a busy tracker would skip them.
 */
export class RecordingPlayer {
  private readonly frames: HandFrame[];
  private readonly duration: number;
  private readonly options: RecordingPlayerOptions;
  private readonly scheduler: FrameScheduler;
  private handle: number | null = null;
  private startedAt = 0;
  private nextIndex = 0;

  constructor(recording: LandmarkRecording, options: RecordingPlayerOptions) {
    this.frames = recordingToFrames(recording);
    this.duration = recordingDuration(recording);
    this.options = options;
    this.scheduler = options.scheduler ?? animationFrameScheduler;
  }

  get playing(): boolean {
    return this.handle !== null;
  }

  get frameCount(): number {
    return this.frames.length;
  }

  get durationMs(): number {
    return this.duration;
  }

  play(): void {
    if (this.handle !== null || this.frames.length === 0) {
      return;
    }
    this.startedAt = this.scheduler.now();
    this.nextIndex = 0;
    this.schedule();
  }

  stop(): void {
    if (this.handle !== null) {
      this.scheduler.cancel(this.handle);
      this.handle = null;
    }
  }

  private schedule(): void {
    this.handle = this.scheduler.request(() => {
      this.tick();
    });
  }

  private tick(): void {
    const now = this.scheduler.now();
    let elapsed = now - this.startedAt;
    if (elapsed > this.duration && this.nextIndex >= this.frames.length) {
      if (!(this.options.loop ?? true)) {
        this.handle = null;
        this.options.onEnd?.();
        return;
      }
      this.startedAt = now;
      this.nextIndex = 0;
      elapsed = 0;
      this.options.onLoop?.();
    }
    let due: HandFrame | null = null;
    while (
      this.nextIndex < this.frames.length &&
      this.frames[this.nextIndex]!.timestamp <= elapsed
    ) {
      due = this.frames[this.nextIndex]!;
      this.nextIndex += 1;
    }
    if (due !== null) {
      this.options.onFrame({ ...due, timestamp: this.startedAt + due.timestamp });
    }
    this.schedule();
  }
}
