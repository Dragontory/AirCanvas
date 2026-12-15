import { roundTo } from '../math/scalar';
import type { Vec3 } from '../math/vec3';
import { LANDMARK_COUNT, type HandFrame, type HandObservation, type Handedness } from './landmarks';

/**
 * Landmark recordings: what the tracker saw, frame by frame, saved as JSON.
 *
 * They contain **landmarks only, never images**, so a recording is safe to keep as a test
 * fixture. They feed the playback mode, and the filter and gesture tests of later iterations.
 *
 * Landmarks are stored as flat [x0, y0, z0, x1, …] arrays (63 numbers per hand) rounded to 5
 * decimals: 1e-5 of a 1920-pixel frame is 0.02 px, and 1e-5 m is 0.01 mm, both far below
 * the tracker's noise.
 */
export const RECORDING_FORMAT = 'aircanvas/hand-landmarks';
export const RECORDING_VERSION = 1;
const DECIMALS = 5;

/** `video`: extracted from a video file by the optional Python lab (`lab/`). */
export type RecordingSourceKind = 'camera' | 'image' | 'synthetic' | 'video';

export interface RecordedHand {
  readonly handedness: Handedness;
  readonly score: number;
  /** 63 numbers: normalised image coordinates of the 21 landmarks. */
  readonly landmarks: readonly number[];
  /** 63 numbers: world coordinates in metres. */
  readonly world: readonly number[];
}

export interface RecordedFrame {
  /** Milliseconds since the first frame of the recording. */
  readonly t: number;
  readonly hands: readonly RecordedHand[];
}

export interface LandmarkRecording {
  readonly format: typeof RECORDING_FORMAT;
  readonly version: typeof RECORDING_VERSION;
  /** ISO 8601 time the recording started. */
  readonly createdAt: string;
  readonly source: RecordingSourceKind;
  /** Size of the camera frames the landmarks were normalised against. */
  readonly frameSize: { readonly width: number; readonly height: number };
  /** Tracker configuration, for reference. */
  readonly tracker: {
    readonly model: string;
    readonly delegate: 'GPU' | 'CPU' | null;
    readonly numHands: number;
  };
  readonly frames: readonly RecordedFrame[];
}

export class RecordingFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecordingFormatError';
  }
}

function flatten(points: readonly Vec3[]): number[] {
  const values: number[] = [];
  for (const point of points) {
    values.push(roundTo(point.x, DECIMALS), roundTo(point.y, DECIMALS), roundTo(point.z, DECIMALS));
  }
  return values;
}

function unflatten(values: readonly number[]): Vec3[] {
  const points: Vec3[] = [];
  for (let index = 0; index + 2 < values.length; index += 3) {
    points.push({ x: values[index]!, y: values[index + 1]!, z: values[index + 2]! });
  }
  return points;
}

export function encodeHand(hand: HandObservation): RecordedHand {
  return {
    handedness: hand.handedness,
    score: roundTo(hand.handednessScore, 4),
    landmarks: flatten(hand.landmarks),
    world: flatten(hand.worldLandmarks),
  };
}

export function decodeHand(hand: RecordedHand): HandObservation {
  return {
    handedness: hand.handedness,
    handednessScore: hand.score,
    landmarks: unflatten(hand.landmarks),
    worldLandmarks: unflatten(hand.world),
  };
}

/** Converts a recording back into tracker frames, with timestamps offset by `start`. */
export function recordingToFrames(recording: LandmarkRecording, start = 0): HandFrame[] {
  return recording.frames.map((frame) => ({
    timestamp: start + frame.t,
    imageWidth: recording.frameSize.width,
    imageHeight: recording.frameSize.height,
    hands: frame.hands.map(decodeHand),
  }));
}

export function recordingDuration(recording: LandmarkRecording): number {
  return recording.frames.at(-1)?.t ?? 0;
}

// ---------------------------------------------------------------------------------------------
// Validation

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateHand(value: unknown, where: string): RecordedHand {
  if (!isRecord(value)) {
    throw new RecordingFormatError(`${where}: expected an object`);
  }
  const { handedness, score, landmarks, world } = value;
  if (handedness !== 'left' && handedness !== 'right') {
    throw new RecordingFormatError(`${where}: handedness must be "left" or "right"`);
  }
  if (!isFiniteNumber(score) || score < 0 || score > 1) {
    throw new RecordingFormatError(`${where}: score must be a number in [0, 1]`);
  }
  for (const [name, list] of [
    ['landmarks', landmarks],
    ['world', world],
  ] as const) {
    if (!Array.isArray(list) || list.length !== LANDMARK_COUNT * 3 || !list.every(isFiniteNumber)) {
      throw new RecordingFormatError(`${where}: ${name} must be ${LANDMARK_COUNT * 3} numbers`);
    }
  }
  return {
    handedness,
    score,
    landmarks: landmarks as number[],
    world: world as number[],
  };
}

/**
 * Parses and validates a recording (from JSON text or an already parsed value). Throws
 * `RecordingFormatError` describing the first problem found.
 */
export function parseLandmarkRecording(input: unknown): LandmarkRecording {
  let value: unknown = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch {
      throw new RecordingFormatError('Not a JSON file');
    }
  }
  if (!isRecord(value)) {
    throw new RecordingFormatError('Expected a JSON object');
  }
  if (value.format !== RECORDING_FORMAT) {
    throw new RecordingFormatError('Not an AirCanvas landmark recording');
  }
  if (value.version !== RECORDING_VERSION) {
    throw new RecordingFormatError(`Unsupported recording version ${String(value.version)}`);
  }
  const { createdAt, source, frameSize, tracker, frames } = value;
  if (typeof createdAt !== 'string') {
    throw new RecordingFormatError('createdAt must be a string');
  }
  if (source !== 'camera' && source !== 'image' && source !== 'synthetic' && source !== 'video') {
    throw new RecordingFormatError('source must be "camera", "image", "synthetic" or "video"');
  }
  if (
    !isRecord(frameSize) ||
    !isFiniteNumber(frameSize.width) ||
    !isFiniteNumber(frameSize.height) ||
    frameSize.width <= 0 ||
    frameSize.height <= 0
  ) {
    throw new RecordingFormatError('frameSize must have positive width and height');
  }
  if (
    !isRecord(tracker) ||
    typeof tracker.model !== 'string' ||
    !(tracker.delegate === 'GPU' || tracker.delegate === 'CPU' || tracker.delegate === null) ||
    !isFiniteNumber(tracker.numHands)
  ) {
    throw new RecordingFormatError('tracker must have model, delegate and numHands');
  }
  if (!Array.isArray(frames)) {
    throw new RecordingFormatError('frames must be an array');
  }
  let previous = -Infinity;
  const parsedFrames = frames.map((frame: unknown, index): RecordedFrame => {
    const where = `frames[${index}]`;
    if (!isRecord(frame) || !isFiniteNumber(frame.t) || !Array.isArray(frame.hands)) {
      throw new RecordingFormatError(`${where}: expected { t, hands }`);
    }
    if (frame.t < previous) {
      throw new RecordingFormatError(`${where}: timestamps must not decrease`);
    }
    previous = frame.t;
    return {
      t: frame.t,
      hands: frame.hands.map((hand: unknown, handIndex) =>
        validateHand(hand, `${where}.hands[${handIndex}]`),
      ),
    };
  });
  return {
    format: RECORDING_FORMAT,
    version: RECORDING_VERSION,
    createdAt,
    source,
    frameSize: { width: frameSize.width, height: frameSize.height },
    tracker: {
      model: tracker.model,
      delegate: tracker.delegate,
      numHands: tracker.numHands,
    },
    frames: parsedFrames,
  };
}

export function serializeRecording(recording: LandmarkRecording): string {
  return JSON.stringify(recording);
}

/** e.g. `aircanvas-landmarks-2026-12-13T18-05-22.json` (local time, filename-safe). */
export function recordingFileName(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `aircanvas-landmarks-${stamp}.json`;
}

// ---------------------------------------------------------------------------------------------
// Recorder

/** 10 minutes at 30 fps; roughly 25 MB of JSON with two hands in every frame. */
export const MAX_RECORDED_FRAMES = 18_000;

export interface RecorderMetadata {
  readonly source: RecordingSourceKind;
  readonly tracker: LandmarkRecording['tracker'];
}

/** Accumulates frames while recording. Stops accepting frames at `maxFrames`. */
export class LandmarkRecorder {
  private readonly maxFrames: number;
  private frames: RecordedFrame[] = [];
  private metadata: RecorderMetadata | null = null;
  private startedAt: Date | null = null;
  private firstTimestamp: number | null = null;
  private frameSize: { width: number; height: number } | null = null;

  constructor(maxFrames = MAX_RECORDED_FRAMES) {
    this.maxFrames = maxFrames;
  }

  get isRecording(): boolean {
    return this.metadata !== null;
  }

  get frameCount(): number {
    return this.frames.length;
  }

  get isFull(): boolean {
    return this.frames.length >= this.maxFrames;
  }

  /** Milliseconds between the first and the last recorded frame. */
  get durationMs(): number {
    return this.frames.at(-1)?.t ?? 0;
  }

  start(metadata: RecorderMetadata, now: Date = new Date()): void {
    this.metadata = metadata;
    this.startedAt = now;
    this.frames = [];
    this.firstTimestamp = null;
    this.frameSize = null;
  }

  /** Adds a frame; returns false when not recording or when the recording is full. */
  add(frame: HandFrame): boolean {
    if (this.metadata === null || this.isFull) {
      return false;
    }
    this.firstTimestamp ??= frame.timestamp;
    this.frameSize ??= { width: frame.imageWidth, height: frame.imageHeight };
    this.frames.push({
      t: roundTo(frame.timestamp - this.firstTimestamp, 1),
      hands: frame.hands.map(encodeHand),
    });
    return true;
  }

  /** Ends the recording and returns it, or null if it was not recording. */
  stop(): LandmarkRecording | null {
    const metadata = this.metadata;
    const startedAt = this.startedAt;
    if (metadata === null || startedAt === null) {
      return null;
    }
    const recording: LandmarkRecording = {
      format: RECORDING_FORMAT,
      version: RECORDING_VERSION,
      createdAt: startedAt.toISOString(),
      source: metadata.source,
      frameSize: this.frameSize ?? { width: 1, height: 1 },
      tracker: metadata.tracker,
      frames: this.frames,
    };
    this.metadata = null;
    this.startedAt = null;
    this.frames = [];
    return recording;
  }
}
