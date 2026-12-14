import { describe, expect, it } from 'vitest';
import { HandCursorTracker } from '../hands/handCursor';
import { HandIdentityTracker } from '../hands/handIdentity';
import { HAND_CONNECTIONS } from '../hands/landmarks';
import type { HandObservation } from '../hands/landmarks';
import { recordedCalls } from '../test/canvasStub';
import { syntheticHand, translateHand } from '../test/syntheticHand';
import { analyzeTrackedHand, type AnalyzedFrame } from '../tracking/handTrackingSession';
import { drawHandOverlay, handColor, HAND_COLORS, type HandOverlayOptions } from './handOverlay';

const OPTIONS: HandOverlayOptions = {
  width: 400,
  height: 300,
  pixelRatio: 2,
  mirror: false,
  showLandmarkIds: false,
  showCursorTrails: false,
};

/** Runs frames through identity and cursor tracking, returning the last analysed frame. */
function analyzedFrames(sequence: readonly (readonly HandObservation[])[]): AnalyzedFrame {
  const identity = new HandIdentityTracker();
  const cursors = new HandCursorTracker({ kind: 'one-euro', strength: 0.5 });
  let frame: AnalyzedFrame | null = null;
  sequence.forEach((hands, index) => {
    const timestamp = index * 33;
    const update = identity.update({ timestamp, imageWidth: 640, imageHeight: 480, hands });
    const cursorMap = cursors.update(update.hands, timestamp, 640, 480);
    frame = {
      source: 'camera',
      timestamp,
      imageWidth: 640,
      imageHeight: 480,
      hands: update.hands.map((tracked) =>
        analyzeTrackedHand(tracked, cursorMap.get(tracked.id)!, {
          imageWidth: 640,
          imageHeight: 480,
        }),
      ),
      control: null,
    };
  });
  return frame!;
}

function analyzedFrame(hands = [syntheticHand()]): AnalyzedFrame {
  return analyzedFrames([hands]);
}

function draw(frame: AnalyzedFrame | null, options: Partial<HandOverlayOptions> = {}) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  drawHandOverlay(context, frame, { ...OPTIONS, ...options });
  return recordedCalls(canvas);
}

describe('drawHandOverlay', () => {
  it('clears at the device pixel ratio and draws nothing without a frame', () => {
    const calls = draw(null);
    expect(calls.map((call) => call.method)).toEqual(['setTransform', 'clearRect']);
    expect(calls[0]!.args).toEqual([2, 0, 0, 2, 0, 0]);
  });

  it('draws every bone, every joint and a labelled wrist', () => {
    const calls = draw(analyzedFrame());
    expect(calls.filter((call) => call.method === 'lineTo')).toHaveLength(HAND_CONNECTIONS.length);
    expect(calls.filter((call) => call.method === 'arc')).toHaveLength(21);
    // The synthetic hand is an open palm.
    expect(calls.find((call) => call.method === 'fillText')!.args[0]).toBe('#1 R · Open palm');
  });

  it("names the controlling hand's debounced gesture, which may lag the raw one", () => {
    const frame = analyzedFrame();
    const controlled: AnalyzedFrame = {
      ...frame,
      control: {
        handId: 1,
        time: frame.timestamp,
        state: 'drawing',
        gesture: 'pinch',
        rawGesture: 'open-palm',
        action: 'draw',
        hold: null,
        blocked: null,
        tentative: true,
        events: [],
        mode: 'normal',
        secondary: null,
      },
    };
    const label = draw(controlled).find((call) => call.method === 'fillText')!.args[0];
    expect(label).toBe('#1 R · Pinch');
  });

  it('outlines the interaction region when one is given', () => {
    const frame = analyzedFrame();
    expect(draw(frame).some((call) => call.method === 'strokeRect')).toBe(false);
    const region = { x: 0.1, y: 0.2, width: 0.5, height: 0.4 };
    const rect = draw(frame, { region }).find((call) => call.method === 'strokeRect')!;
    expect(rect.args.map(Number)).toEqual([40.5, 60.5, 199, 119]);
  });

  it('maps normalised coordinates to the overlay, mirrored when asked', () => {
    const hand = syntheticHand();
    const wrist = hand.landmarks[0]!;
    const plain = draw(analyzedFrame([hand]));
    const mirrored = draw(analyzedFrame([hand]), { mirror: true });
    const firstArc = (calls: typeof plain) => calls.find((call) => call.method === 'arc')!.args;
    expect(firstArc(plain)[0]).toBeCloseTo(wrist.x * 400, 9);
    expect(firstArc(mirrored)[0]).toBeCloseTo((1 - wrist.x) * 400, 9);
    expect(firstArc(plain)[1]).toBeCloseTo(wrist.y * 300, 9);
  });

  it('numbers landmarks only when enabled', () => {
    const texts = (calls: ReturnType<typeof draw>) =>
      calls.filter((call) => call.method === 'fillText').map((call) => call.args[0]);
    expect(texts(draw(analyzedFrame()))).toEqual(['#1 R · Open palm']);
    const numbered = texts(draw(analyzedFrame(), { showLandmarkIds: true }));
    expect(numbered).toContain('0');
    expect(numbered).toContain('20');
  });

  it('links thumb and index only when they are close', () => {
    const dashes = (calls: ReturnType<typeof draw>) =>
      calls.filter(
        (call) => call.method === 'setLineDash' && (call.args[0] as number[]).length > 0,
      );
    expect(dashes(draw(analyzedFrame([syntheticHand()])))).toHaveLength(0);
    expect(dashes(draw(analyzedFrame([syntheticHand({ pinchGap: 0.005 })])))).toHaveLength(1);
  });

  it('draws cursor trails only when enabled', () => {
    const moving = Array.from({ length: 6 }, (_, index) => [
      translateHand(syntheticHand(), index * 0.02, 0),
    ]);
    const frame = analyzedFrames(moving);
    const rings = (calls: ReturnType<typeof draw>) =>
      calls.filter((call) => call.method === 'arc' && call.args[2] === 7);
    const dots = (calls: ReturnType<typeof draw>) =>
      calls.filter((call) => call.method === 'arc' && call.args[2] === 1.25);
    expect(rings(draw(frame))).toHaveLength(0);
    const calls = draw(frame, { showCursorTrails: true });
    expect(rings(calls)).toHaveLength(1);
    expect(dots(calls)).toHaveLength(6); // one per raw sample
    // The filtered trail is drawn as a densified curve: many more segments than samples.
    const strokes = calls.filter((call) => call.method === 'stroke').length;
    expect(strokes).toBeGreaterThan(20);
  });

  it('draws the filtered cursor where the filter put it, mirrored with the preview', () => {
    const frame = analyzedFrame();
    const cursor = frame.hands[0]!.cursor.filtered;
    const ring = (calls: ReturnType<typeof draw>) =>
      calls.find((call) => call.method === 'arc' && call.args[2] === 7)!.args;
    expect(ring(draw(frame, { showCursorTrails: true }))[0]).toBeCloseTo(cursor.x * 400, 9);
    expect(ring(draw(frame, { showCursorTrails: true, mirror: true }))[0]).toBeCloseTo(
      (1 - cursor.x) * 400,
      9,
    );
  });

  it('gives each hand id its own colour, cycling', () => {
    expect(handColor(1)).toBe(HAND_COLORS[0]);
    expect(handColor(2)).toBe(HAND_COLORS[1]);
    expect(handColor(HAND_COLORS.length + 1)).toBe(HAND_COLORS[0]);
  });
});
