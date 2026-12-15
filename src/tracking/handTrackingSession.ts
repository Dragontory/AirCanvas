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
  ControlCoordinator,
  DEFAULT_COORDINATOR_TIMING,
  type CoordinatorConfig,
  type ControlUpdate,
} from '../gestures/coordinator';
import { machineConfig } from '../gestures/gestureMachine';
import type { ControlMode, GestureKind } from '../gestures/gestures';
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
import { percentiles, RateMeter, RollingStats, type Percentiles } from './stats';
import {
  INITIAL_TRACKER_STATE,
  TrackerClient,
  type CapturedFrame,
  type TrackerResult,
  type TrackerState,
  type WorkerLike,
} from './trackerClient';

export type TrackingSource = 'camera' | 'playback';

/**
 * How readily the tracker accepts a hand: its minimum detection, presence and tracking
 * confidences. Higher sensitivity finds hands in poor light or at steep angles, but may track
 * things that are not hands and lose fewer frames to noise rejection.
 */
export type TrackingSensitivity = 'low' | 'medium' | 'high';

export const SENSITIVITY_CONFIDENCE: Readonly<Record<TrackingSensitivity, number>> = {
  low: 0.7,
  medium: 0.5,
  high: 0.3,
};

export interface TrackingPreferences {
  /** null = the browser's default camera. */
  readonly deviceId: string | null;
  readonly resolution: CameraResolutionId;
  readonly delegate: DelegatePreference;
  readonly maxHands: 1 | 2;
  /** Show the preview as a mirror (natural for a front camera). Tracking data is unaffected. */
  readonly mirror: boolean;
  readonly sensitivity: TrackingSensitivity;
  /** Draw the tracked hand skeleton over the camera preview. */
  readonly showLandmarks: boolean;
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
  sensitivity: 'medium',
  showLandmarks: true,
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

/** What the hands are doing to the canvas this frame (see `gestures/coordinator.ts`). */
export type HandControl = ControlUpdate;

function coordinatorConfig(settings: GestureSettings): CoordinatorConfig {
  return {
    machine: machineConfig(settings),
    dominantHand: settings.dominantHand,
    timing: DEFAULT_COORDINATOR_TIMING,
  };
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

export type { Percentiles } from './stats';

export interface TrackingMetrics {
  readonly cameraFps: number;
  readonly trackingFps: number;
  readonly inferenceMs: Percentiles | null;
  readonly pipelineMs: Percentiles | null;
  readonly captureToResultMs: Percentiles | null;
  /**
   * Main-thread time to turn one tracker result into canvas actions: hand identity, hand model,
   * cursor filters, gesture state machines, the two-hand coordinator, and everything that reacts
   * to the published frame (hand input, tool sessions, stroke conditioning).
   */
  readonly gestureMs: Percentiles | null;
  /**
   * Estimated processing latency: camera capture (or, when the browser does not report capture
   * times, the frame callback) until the first animation frame after the result was applied.
   * Excludes the camera's exposure and driver buffering before capture, and compositing and
   * display after that animation frame. See `docs/performance.md`.
   */
  readonly latencyMs: Percentiles | null;
  /** What the latency is measured from: `capture` time or the `frame` callback; null if unknown. */
  readonly latencyFrom: 'capture' | 'frame' | null;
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
  /**
   * Runs a callback at the next animation frame, for the latency estimate (defaults to
   * `requestAnimationFrame`; without one, latency is not measured).
   */
  readonly requestFrame?: ((callback: () => void) => void) | null;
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
  private readonly coordinator = new ControlCoordinator(
    coordinatorConfig(DEFAULT_GESTURE_SETTINGS),
  );
  private readonly recorder = new LandmarkRecorder();
  private frameSource: FrameSource | null = null;
  private player: RecordingPlayer | null = null;

  private readonly cameraRate = new RateMeter();
  private readonly resultRate = new RateMeter();
  private readonly inferenceStats = new RollingStats();
  private readonly pipelineStats = new RollingStats();
  private readonly captureStats = new RollingStats();
  private readonly gestureStats = new RollingStats();
  private readonly latencyStats = new RollingStats();
  private latencyFrom: 'capture' | 'frame' | null = null;
  /** A latency measurement waiting for the next animation frame (at most one at a time). */
  private latencyProbe: { readonly resultAt: number; readonly before: number } | null = null;
  private readonly requestFrame: ((callback: () => void) => void) | null;
  private cameraFrames = 0;
  private processedFrames = 0;
  private droppedFrames = 0;
  private frameErrors = 0;
  private lastFrameError: string | null = null;

  constructor(deps: HandTrackingSessionDependencies) {
    this.deps = deps;
    this.now = deps.now ?? (() => performance.now());
    this.requestFrame =
      deps.requestFrame !== undefined
        ? deps.requestFrame
        : typeof requestAnimationFrame === 'function'
          ? (callback) => {
              requestAnimationFrame(() => {
                callback();
              });
            }
          : null;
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

  setShowLandmarks(showLandmarks: boolean): void {
    this.updatePreferences({ showLandmarks });
  }

  setShowLandmarkIds(showLandmarkIds: boolean): void {
    this.updatePreferences({ showLandmarkIds });
  }

  setSensitivity(sensitivity: TrackingSensitivity): void {
    this.updatePreferences({ sensitivity });
    this.tracker.setOptions(this.trackerOptions());
  }

  /**
   * Replaces all preferences at once (settings restored from a previous session). Applied like
   * the individual setters: the filter, gestures and tracker options take effect immediately, and
   * a running camera restarts if the device or resolution changed.
   */
  restorePreferences(preferences: TrackingPreferences): void {
    const previous = this.state.preferences;
    this.store.setState({ preferences });
    this.cursors.setSettings(preferences.smoothing);
    this.coordinator.setConfig(coordinatorConfig(preferences.gestures));
    if (preferences.gestures.enabled !== previous.gestures.enabled) {
      this.resetControl();
    }
    if (
      preferences.sensitivity !== previous.sensitivity ||
      preferences.maxHands !== previous.maxHands
    ) {
      this.tracker.setOptions(this.trackerOptions());
    }
    if (preferences.delegate !== previous.delegate && this.state.tracker.status !== 'idle') {
      this.startTracker();
    }
    if (
      preferences.deviceId !== previous.deviceId ||
      preferences.resolution !== previous.resolution
    ) {
      this.restartCameraIfActive();
    }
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
    this.coordinator.setConfig(coordinatorConfig(gestures));
    if (gestures.enabled !== previous.enabled) {
      this.resetControl();
    }
  }

  /**
   * Switches what gestures mean: drawing, the radial menu (pinch chooses) or a confirmation
   * prompt (thumbs up confirms, fist cancels). Held gestures must be released before they act in
   * the new mode. Set by the input layer that shows the menu or prompt.
   */
  setControlMode(mode: ControlMode): void {
    this.coordinator.setMode(mode);
  }

  /** Lets a held thumbs up accept what is on offer (a shape suggestion); see the coordinator. */
  setAcceptGesture(enabled: boolean): void {
    this.coordinator.setAcceptGesture(enabled);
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
      gestureMs: percentiles(this.gestureStats),
      latencyMs: percentiles(this.latencyStats),
      latencyFrom: this.latencyFrom,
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
    const { maxHands, sensitivity } = this.state.preferences;
    const confidence = SENSITIVITY_CONFIDENCE[sensitivity];
    return {
      ...DEFAULT_TRACKER_OPTIONS,
      numHands: maxHands,
      minHandDetectionConfidence: confidence,
      minHandPresenceConfidence: confidence,
      minTrackingConfidence: confidence,
    };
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
    const resultAt = this.now();
    this.processedFrames += 1;
    this.resultRate.tick(resultAt);
    this.inferenceStats.add(result.inferenceMs);
    this.pipelineStats.add(result.pipelineMs);
    if (result.captureToResultMs !== null) {
      this.captureStats.add(result.captureToResultMs);
    }
    this.publish(result.frame, 'camera');
    this.recorder.add(result.frame);
    this.probeLatency(resultAt, result);
  }

  /**
   * Measures this result's latency at the next animation frame: the time already spent before
   * the result arrived (from capture, or from the frame callback), plus the time from its
   * arrival to that frame (gesture processing and waiting for the display's next frame).
   * Sampled: while one measurement waits for its frame, further results are not measured.
   */
  private probeLatency(resultAt: number, result: TrackerResult): void {
    if (this.requestFrame === null || this.latencyProbe !== null) {
      return;
    }
    const fromCapture = result.captureToResultMs !== null;
    this.latencyFrom = fromCapture ? 'capture' : 'frame';
    const probe = { resultAt, before: result.captureToResultMs ?? result.pipelineMs };
    this.latencyProbe = probe;
    this.requestFrame(() => {
      if (this.latencyProbe !== probe) {
        return; // Timings were reset meanwhile.
      }
      this.latencyProbe = null;
      this.latencyStats.add(probe.before + (this.now() - probe.resultAt));
    });
  }

  private publish(frame: HandFrame, source: TrackingSource): void {
    const startedAt = this.now();
    this.analyse(frame, source);
    this.gestureStats.add(this.now() - startedAt);
  }

  private analyse(frame: HandFrame, source: TrackingSource): void {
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

  /** Runs the gesture coordinator on this frame's hands (see `gestures/coordinator.ts`). */
  private updateControl(time: number, hands: readonly AnalyzedHand[]): HandControl {
    return this.coordinator.update(
      time,
      hands.map((hand) => ({
        id: hand.tracked.id,
        handedness: hand.tracked.handedness,
        features: hand.features,
      })),
    );
  }

  /** Forgets both hands and their gesture state (the input side ends its actions). */
  private resetControl(): void {
    this.coordinator.reset(this.now());
  }

  private resetTimings(): void {
    this.resultRate.reset();
    this.inferenceStats.reset();
    this.pipelineStats.reset();
    this.captureStats.reset();
    this.gestureStats.reset();
    this.latencyStats.reset();
    this.latencyFrom = null;
    this.latencyProbe = null;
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
