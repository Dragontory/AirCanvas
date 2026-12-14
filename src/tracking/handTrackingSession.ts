import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  CameraManager,
  INITIAL_CAMERA_STATE,
  type CameraEnvironment,
  type CameraState,
} from '../camera/cameraManager';
import { DEFAULT_CAMERA_RESOLUTION, type CameraResolutionId } from '../camera/resolutions';
import type { FrameSource } from '../camera/videoFrameSource';
import {
  classifyGesture,
  DEFAULT_THRESHOLDS,
  type GestureThresholds,
} from '../gestures/classifier';
import { gestureFeatures, type GestureFeatures } from '../gestures/features';
import {
  GestureMachine,
  machineConfig,
  type GestureEvent,
  type GestureUpdate,
} from '../gestures/gestureMachine';
import type { GestureKind } from '../gestures/gestures';
import {
  centeredOn,
  DEFAULT_REGION,
  toDisplayed,
  type RegionSettings,
} from '../gestures/interactionRegion';
import {
  DEFAULT_GESTURE_SETTINGS,
  engageThresholds,
  type GestureSettings,
} from '../gestures/settings';
import { HandCursorTracker, type HandCursor } from '../hands/handCursor';
import { HandIdentityTracker, type TrackedHand } from '../hands/handIdentity';
import { analyzeHand, type HandAnalysis } from '../hands/handModel';
import type { HandFrame } from '../hands/landmarks';
import { LandmarkRecorder, type LandmarkRecording } from '../hands/recording';
import { DEFAULT_SMOOTHING, type SmoothingSettings } from '../signal/smoothing';
import { createLiveValue, type LiveValue } from '../state/liveValue';
import { MODEL_INFO, trackerAssets } from './assets';
import { DEFAULT_TRACKER_OPTIONS, type DelegatePreference, type TrackerOptions } from './protocol';
import { RecordingPlayer, type FrameScheduler } from './recordingPlayer';
import { RateMeter, RollingStats } from './stats';
import {
  INITIAL_TRACKER_STATE,
  TrackerClient,
  type CapturedFrame,
  type TrackerResult,
  type TrackerState,
  type WorkerLike,
} from './trackerClient';

export type TrackingSource = 'camera' | 'playback';

export interface TrackingPreferences {
  /** null = the browser's default camera. */
  readonly deviceId: string | null;
  readonly resolution: CameraResolutionId;
  readonly delegate: DelegatePreference;
  readonly maxHands: 1 | 2;
  /** Show the preview as a mirror (natural for a front camera). Tracking data is unaffected. */
  readonly mirror: boolean;
  readonly showLandmarkIds: boolean;
  /** Filter applied to each hand's cursor (index fingertip). */
  readonly smoothing: SmoothingSettings;
  /** Developer overlay: raw and filtered cursor paths in the preview. */
  readonly showCursorTrails: boolean;
  readonly gestures: GestureSettings;
}

export const DEFAULT_TRACKING_PREFERENCES: TrackingPreferences = {
  deviceId: null,
  resolution: DEFAULT_CAMERA_RESOLUTION,
  delegate: 'auto',
  maxHands: 2,
  mirror: true,
  showLandmarkIds: false,
  smoothing: DEFAULT_SMOOTHING,
  showCursorTrails: true,
  gestures: DEFAULT_GESTURE_SETTINGS,
};

export interface PlaybackInfo {
  readonly name: string;
  readonly frames: number;
  readonly durationMs: number;
  readonly frameSize: { readonly width: number; readonly height: number };
}

/** Low-frequency state that React renders. Per-frame data lives in `HandTrackingSession.frame`. */
export interface TrackingState {
  readonly camera: Omit<CameraState, 'stream'>;
  /** The live camera stream, for the preview's own `<video>` element. */
  readonly stream: MediaStream | null;
  readonly tracker: TrackerState;
  readonly source: TrackingSource | null;
  readonly preferences: TrackingPreferences;
  readonly previewVisible: boolean;
  readonly recording: boolean;
  readonly playback: PlaybackInfo | null;
  /** Requests to other origins refused inside the tracking worker (see networkGuard.ts). */
  readonly blockedRequests: number;
  readonly lastBlockedUrl: string | null;
}

export interface AnalyzedHand {
  readonly tracked: TrackedHand;
  readonly analysis: HandAnalysis;
  /** The hand's cursor (index fingertip), raw and smoothed. */
  readonly cursor: HandCursor;
  readonly features: GestureFeatures;
  /** This frame's gesture classification (no debouncing). */
  readonly gesture: GestureKind;
}

/** The gesture state machine's output for the hand that controls the canvas. */
export interface HandControl extends GestureUpdate {
  /** The controlling hand, which may be briefly out of view (state `tracking-lost`). */
  readonly handId: number | null;
}

export interface AnalyzedFrame {
  readonly source: TrackingSource;
  readonly timestamp: number;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly hands: readonly AnalyzedHand[];
  /** Null while hand control is switched off. */
  readonly control: HandControl | null;
}

export interface Percentiles {
  readonly p50: number;
  readonly p95: number;
}

export interface TrackingMetrics {
  readonly cameraFps: number;
  readonly trackingFps: number;
  readonly inferenceMs: Percentiles | null;
  readonly pipelineMs: Percentiles | null;
  readonly captureToResultMs: Percentiles | null;
  readonly cameraFrames: number;
  readonly processedFrames: number;
  /** Camera frames skipped because the tracker was still busy with the previous one. */
  readonly droppedFrames: number;
  readonly stalledFrames: number;
  readonly frameErrors: number;
  readonly lastFrameError: string | null;
  readonly recordedFrames: number;
  readonly recordingMs: number;
  readonly recordingFull: boolean;
}

export interface HandTrackingSessionDependencies {
  readonly camera: CameraEnvironment;
  readonly createWorker: () => WorkerLike;
  readonly createFrameSource: (stream: MediaStream) => FrameSource;
  readonly origin: string;
  readonly createBitmap?: (source: ImageBitmapSource) => Promise<ImageBitmap>;
  readonly now?: () => number;
  readonly playbackScheduler?: FrameScheduler;
}

/** Hand model, gesture features and this frame's gesture for one tracked hand. */
export function analyzeTrackedHand(
  tracked: TrackedHand,
  cursor: HandCursor,
  frame: { readonly imageWidth: number; readonly imageHeight: number },
  thresholds: GestureThresholds = DEFAULT_THRESHOLDS,
): AnalyzedHand {
  const analysis = analyzeHand(tracked.observation, frame.imageWidth, frame.imageHeight);
  const features = gestureFeatures(
    tracked.observation,
    analysis,
    frame.imageWidth,
    frame.imageHeight,
  );
  return { tracked, analysis, cursor, features, gesture: classifyGesture(features, thresholds) };
}

function percentiles(stats: RollingStats): Percentiles | null {
  const p50 = stats.percentile(50);
  const p95 = stats.percentile(95);
  return p50 === null || p95 === null ? null : { p50, p95 };
}

function withoutStream(state: CameraState): Omit<CameraState, 'stream'> {
  const { stream, ...rest } = state;
  return rest;
}

/**
 * Orchestrates hand tracking: camera → frame source → tracker worker → identity → analysis,
 * plus recording and playback. Framework-free: React reads `store` (low-frequency state) and
 * samples `frame` (the latest analysed frame) and `metrics()`.
 *
 * The worker and model load lazily the first time the camera starts, concurrently with the
 * browser's permission prompt, and stay loaded when the camera stops so restarting is instant.
 */
export class HandTrackingSession {
  readonly store: StoreApi<TrackingState>;
  /** The most recent analysed frame; null when no source is active. */
  readonly frame: LiveValue<AnalyzedFrame | null> = createLiveValue<AnalyzedFrame | null>(null);

  private readonly deps: HandTrackingSessionDependencies;
  private readonly now: () => number;
  private readonly camera: CameraManager;
  private readonly tracker: TrackerClient;
  private readonly identity = new HandIdentityTracker();
  private readonly cursors = new HandCursorTracker(DEFAULT_SMOOTHING);
  private readonly machine = new GestureMachine(machineConfig(DEFAULT_GESTURE_SETTINGS));
  /** The hand whose gestures control the canvas. */
  private controllerId: number | null = null;
  private readonly recorder = new LandmarkRecorder();
  private frameSource: FrameSource | null = null;
  private player: RecordingPlayer | null = null;

  private readonly cameraRate = new RateMeter();
  private readonly resultRate = new RateMeter();
  private readonly inferenceStats = new RollingStats();
  private readonly pipelineStats = new RollingStats();
  private readonly captureStats = new RollingStats();
  private cameraFrames = 0;
  private processedFrames = 0;
  private droppedFrames = 0;
  private frameErrors = 0;
  private lastFrameError: string | null = null;

  constructor(deps: HandTrackingSessionDependencies) {
    this.deps = deps;
    this.now = deps.now ?? (() => performance.now());
    this.store = createStore<TrackingState>()(() => ({
      camera: withoutStream(INITIAL_CAMERA_STATE),
      stream: null,
      tracker: INITIAL_TRACKER_STATE,
      source: null,
      preferences: DEFAULT_TRACKING_PREFERENCES,
      previewVisible: false,
      recording: false,
      playback: null,
      blockedRequests: 0,
      lastBlockedUrl: null,
    }));
    this.camera = new CameraManager(deps.camera, (state) => {
      this.handleCameraState(state);
    });
    this.tracker = new TrackerClient({
      createWorker: deps.createWorker,
      ...(deps.createBitmap === undefined ? {} : { createBitmap: deps.createBitmap }),
      now: this.now,
      onState: (tracker) => {
        const previous = this.store.getState().tracker;
        if (tracker.status === 'ready' && previous.status !== 'ready') {
          // A new tracker (or delegate) starts its own timing history.
          this.resetTimings();
        }
        this.store.setState({ tracker });
      },
      onResult: (result) => {
        this.handleResult(result);
      },
      onBlockedRequest: (url) => {
        this.store.setState((state) => ({
          blockedRequests: state.blockedRequests + 1,
          lastBlockedUrl: url,
        }));
      },
      onFrameError: (message) => {
        this.frameErrors += 1;
        this.lastFrameError = message;
      },
    });
  }

  private get state(): TrackingState {
    return this.store.getState();
  }

  // -------------------------------------------------------------------------------------------
  // Camera

  async startCamera(): Promise<boolean> {
    this.stopPlayback();
    this.ensureTracker();
    this.store.setState({ previewVisible: true });
    const { deviceId, resolution } = this.state.preferences;
    return this.camera.start({ deviceId, resolution });
  }

  stopCamera(): void {
    this.camera.stop();
  }

  toggleCamera(): void {
    const status = this.state.camera.status;
    if (status === 'live' || status === 'starting') {
      this.stopCamera();
    } else {
      void this.startCamera();
    }
  }

  /** Lists cameras (labels appear once permission has been granted). */
  refreshDevices(): Promise<void> {
    return this.camera.refreshDevices();
  }

  selectDevice(deviceId: string | null): void {
    this.updatePreferences({ deviceId });
    this.restartCameraIfActive();
  }

  setResolution(resolution: CameraResolutionId): void {
    this.updatePreferences({ resolution });
    this.restartCameraIfActive();
  }

  // -------------------------------------------------------------------------------------------
  // Tracker

  setDelegate(delegate: DelegatePreference): void {
    this.updatePreferences({ delegate });
    if (this.state.tracker.status !== 'idle') {
      this.startTracker();
    }
  }

  setMaxHands(maxHands: 1 | 2): void {
    this.updatePreferences({ maxHands });
    this.tracker.setOptions(this.trackerOptions());
  }

  /** Reloads the tracker after an error (e.g. once the model has been installed). */
  retryTracker(): void {
    this.startTracker();
  }

  // -------------------------------------------------------------------------------------------
  // Display preferences

  setMirror(mirror: boolean): void {
    this.updatePreferences({ mirror });
  }

  setShowLandmarkIds(showLandmarkIds: boolean): void {
    this.updatePreferences({ showLandmarkIds });
  }

  // -------------------------------------------------------------------------------------------
  // Smoothing

  /** Changes the cursor filter; every hand's filter restarts from its next sample. */
  setSmoothing(patch: Partial<SmoothingSettings>): void {
    const smoothing = { ...this.state.preferences.smoothing, ...patch };
    this.updatePreferences({ smoothing });
    this.cursors.setSettings(smoothing);
  }

  setShowCursorTrails(showCursorTrails: boolean): void {
    this.updatePreferences({ showCursorTrails });
  }

  /** Changes gesture settings. Switching hand control on or off ends any gesture in progress. */
  setGestureSettings(patch: Partial<Omit<GestureSettings, 'region'>>): void {
    const previous = this.state.preferences.gestures;
    const gestures = { ...previous, ...patch };
    this.updatePreferences({ gestures });
    this.machine.setConfig(machineConfig(gestures));
    if (gestures.enabled !== previous.enabled) {
      this.resetControl();
    }
  }

  setInteractionRegion(patch: Partial<RegionSettings>): void {
    const gestures = this.state.preferences.gestures;
    this.updatePreferences({ gestures: { ...gestures, region: { ...gestures.region, ...patch } } });
  }

  resetInteractionRegion(): void {
    this.setInteractionRegion(DEFAULT_REGION);
  }

  /**
   * Centres the interaction region on the controlling hand's palm (or the first hand's), so the
   * position where the hand rests comfortably maps to the middle of the canvas. Returns false when
   * no hand is visible.
   */
  centreRegionOnHand(): boolean {
    const frame = this.frame.get();
    const hand =
      frame?.hands.find((candidate) => candidate.tracked.id === frame.control?.handId) ??
      frame?.hands[0];
    if (hand === undefined) {
      return false;
    }
    const { gestures, mirror } = this.state.preferences;
    this.updatePreferences({
      gestures: {
        ...gestures,
        region: centeredOn(gestures.region, toDisplayed(hand.cursor.palm, mirror)),
      },
    });
    return true;
  }

  setPreviewVisible(previewVisible: boolean): void {
    this.store.setState({ previewVisible });
  }

  // -------------------------------------------------------------------------------------------
  // Recording and playback

  startRecording(): void {
    if (this.state.source !== 'camera' || this.recorder.isRecording) {
      return;
    }
    this.recorder.start({
      source: 'camera',
      tracker: {
        model: `${MODEL_INFO.file} (${MODEL_INFO.precision} v${MODEL_INFO.version})`,
        delegate: this.state.tracker.delegate,
        numHands: this.state.preferences.maxHands,
      },
    });
    this.store.setState({ recording: true });
  }

  /** Ends the recording and returns it (null when nothing was recording). */
  stopRecording(): LandmarkRecording | null {
    const recording = this.recorder.stop();
    this.store.setState({ recording: false });
    return recording;
  }

  /** Replays a recording through the same identity → analysis → preview path as the camera. */
  playRecording(recording: LandmarkRecording, name: string): void {
    this.stopCamera();
    this.stopPlayback();
    this.resetFrameState();
    const player = new RecordingPlayer(recording, {
      onFrame: (frame) => {
        this.publish(frame, 'playback');
      },
      onLoop: () => {
        this.identity.reset();
        this.cursors.reset();
        this.resetControl();
      },
      ...(this.deps.playbackScheduler === undefined
        ? {}
        : { scheduler: this.deps.playbackScheduler }),
    });
    this.player = player;
    this.store.setState({
      source: 'playback',
      previewVisible: true,
      playback: {
        name,
        frames: player.frameCount,
        durationMs: player.durationMs,
        frameSize: recording.frameSize,
      },
    });
    player.play();
  }

  stopPlayback(): void {
    if (this.player === null) {
      return;
    }
    this.player.stop();
    this.player = null;
    this.store.setState({ source: null, playback: null });
    this.resetFrameState();
  }

  // -------------------------------------------------------------------------------------------
  // Metrics

  metrics(): TrackingMetrics {
    const now = this.now();
    return {
      cameraFps: this.cameraRate.rate(now),
      trackingFps: this.resultRate.rate(now),
      inferenceMs: percentiles(this.inferenceStats),
      pipelineMs: percentiles(this.pipelineStats),
      captureToResultMs: percentiles(this.captureStats),
      cameraFrames: this.cameraFrames,
      processedFrames: this.processedFrames,
      droppedFrames: this.droppedFrames,
      stalledFrames: this.tracker.stalls,
      frameErrors: this.frameErrors,
      lastFrameError: this.lastFrameError,
      recordedFrames: this.recorder.frameCount,
      recordingMs: this.recorder.durationMs,
      recordingFull: this.recorder.isFull,
    };
  }

  /** Stops the camera, playback and worker. The session can be started again afterwards. */
  shutdown(): void {
    this.stopPlayback();
    this.stopCamera();
    this.tracker.dispose();
  }

  // -------------------------------------------------------------------------------------------
  // Internals

  private updatePreferences(patch: Partial<TrackingPreferences>): void {
    this.store.setState((state) => ({ preferences: { ...state.preferences, ...patch } }));
  }

  private trackerOptions(): TrackerOptions {
    return { ...DEFAULT_TRACKER_OPTIONS, numHands: this.state.preferences.maxHands };
  }

  private ensureTracker(): void {
    const status = this.state.tracker.status;
    if (status === 'idle' || status === 'error') {
      this.startTracker();
    }
  }

  private startTracker(): void {
    this.tracker.start(
      trackerAssets(this.deps.origin),
      this.state.preferences.delegate,
      this.trackerOptions(),
    );
  }

  private restartCameraIfActive(): void {
    const status = this.state.camera.status;
    if (status === 'live' || status === 'starting' || status === 'error') {
      void this.startCamera();
    }
  }

  private handleCameraState(camera: CameraState): void {
    const previous = this.state.stream;
    if (camera.stream !== previous) {
      this.frameSource?.stop();
      this.frameSource = null;
      this.resetFrameState();
      if (camera.stream !== null) {
        const source = this.deps.createFrameSource(camera.stream);
        this.frameSource = source;
        source.start((frame) => {
          this.handleCameraFrame(frame);
        });
      }
    }
    const live = camera.status === 'live';
    if (!live && this.recorder.isRecording) {
      this.stopRecording();
    }
    this.store.setState({
      camera: withoutStream(camera),
      stream: camera.stream,
      source: live ? 'camera' : this.state.source === 'camera' ? null : this.state.source,
    });
  }

  private handleCameraFrame(frame: CapturedFrame): void {
    this.cameraFrames += 1;
    this.cameraRate.tick(frame.receivedAt);
    if (this.tracker.state.status !== 'ready') {
      return; // Still loading: not a drop.
    }
    if (!this.tracker.submit(frame)) {
      this.droppedFrames += 1;
    }
  }

  private handleResult(result: TrackerResult): void {
    if (this.state.source !== 'camera') {
      return;
    }
    this.processedFrames += 1;
    this.resultRate.tick(this.now());
    this.inferenceStats.add(result.inferenceMs);
    this.pipelineStats.add(result.pipelineMs);
    if (result.captureToResultMs !== null) {
      this.captureStats.add(result.captureToResultMs);
    }
    this.publish(result.frame, 'camera');
    this.recorder.add(result.frame);
  }

  private publish(frame: HandFrame, source: TrackingSource): void {
    const update = this.identity.update(frame);
    const cursors = this.cursors.update(
      update.hands,
      frame.timestamp,
      frame.imageWidth,
      frame.imageHeight,
    );
    const { gestures } = this.state.preferences;
    const thresholds = engageThresholds(gestures);
    const hands: AnalyzedHand[] = [];
    for (const tracked of update.hands) {
      const cursor = cursors.get(tracked.id);
      if (cursor !== undefined) {
        hands.push(analyzeTrackedHand(tracked, cursor, frame, thresholds));
      }
    }
    this.frame.set({
      source,
      timestamp: frame.timestamp,
      imageWidth: frame.imageWidth,
      imageHeight: frame.imageHeight,
      hands,
      control: gestures.enabled ? this.updateControl(frame.timestamp, hands) : null,
    });
  }

  /**
   * Runs the gesture state machine for the controlling hand. The controller is the longest-tracked
   * visible hand (lowest id). It keeps control while briefly out of view, so a stroke never jumps
   * to the other hand; once the machine has forgotten it, another hand can take over.
   */
  private updateControl(time: number, hands: readonly AnalyzedHand[]): HandControl {
    const visible = (id: number | null) => hands.find((hand) => hand.tracked.id === id);
    let id = this.controllerId;
    if (id !== null && visible(id) === undefined && !this.machine.engaged) {
      id = null;
    }
    id ??= hands[0]?.tracked.id ?? null;
    const events: GestureEvent[] = [];
    if (id !== this.controllerId) {
      if (this.controllerId !== null) {
        events.push(...this.machine.reset(time).events);
      }
      this.controllerId = id;
    }
    const update = this.machine.update(time, visible(id)?.features ?? null);
    return { ...update, events: [...events, ...update.events], handId: id };
  }

  /** Forgets the controlling hand and its gesture state (the input side ends its actions). */
  private resetControl(): void {
    this.machine.reset(this.now());
    this.controllerId = null;
  }

  private resetTimings(): void {
    this.resultRate.reset();
    this.inferenceStats.reset();
    this.pipelineStats.reset();
    this.captureStats.reset();
  }

  private resetFrameState(): void {
    this.identity.reset();
    this.cursors.reset();
    this.resetControl();
    this.frame.set(null);
    this.cameraRate.reset();
    this.resetTimings();
    this.cameraFrames = 0;
    this.processedFrames = 0;
    this.droppedFrames = 0;
    this.frameErrors = 0;
    this.lastFrameError = null;
  }
}
