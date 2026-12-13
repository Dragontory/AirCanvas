import { describe, expect, it } from 'vitest';
import { HandIdentityTracker } from '../hands/handIdentity';
import { analyzeHand } from '../hands/handModel';
import { HAND_CONNECTIONS } from '../hands/landmarks';
import { recordedCalls } from '../test/canvasStub';
import { syntheticHand } from '../test/syntheticHand';
import type { AnalyzedFrame } from '../tracking/handTrackingSession';
import { drawHandOverlay, handColor, HAND_COLORS, type HandOverlayOptions } from './handOverlay';

const OPTIONS: HandOverlayOptions = {
  width: 400,
  height: 300,
  pixelRatio: 2,
  mirror: false,
  showLandmarkIds: false,
};

function analyzedFrame(hands = [syntheticHand()]): AnalyzedFrame {
  const update = new HandIdentityTracker().update({
    timestamp: 0,
    imageWidth: 640,
    imageHeight: 480,
    hands,
  });
  return {
    source: 'camera',
    timestamp: 0,
    imageWidth: 640,
    imageHeight: 480,
    hands: update.hands.map((tracked) => ({
      tracked,
      analysis: analyzeHand(tracked.observation, 640, 480),
    })),
  };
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
    expect(calls.find((call) => call.method === 'fillText')!.args[0]).toBe('#1 R');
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
    expect(texts(draw(analyzedFrame()))).toEqual(['#1 R']);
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

  it('gives each hand id its own colour, cycling', () => {
    expect(handColor(1)).toBe(HAND_COLORS[0]);
    expect(handColor(2)).toBe(HAND_COLORS[1]);
    expect(handColor(HAND_COLORS.length + 1)).toBe(HAND_COLORS[0]);
  });
});
