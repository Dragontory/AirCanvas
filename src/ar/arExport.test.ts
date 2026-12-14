import { describe, expect, it } from 'vitest';
import { createLayer, type Stroke } from '../engine/types';
import type { ExportScene } from '../project/exportScene';
import { renderSvg } from '../project/exportSvg';
import { recordedCalls } from '../test/canvasStub';
import { linePoints, makeStroke } from '../test/fixtures';
import { arFrameBounds } from './arFrame';
import { renderArComposite } from './arExport';

const ink = createLayer('ink', 'Ink');

function scene(strokes: Stroke[]): ExportScene {
  return { name: 'AR sketch', layers: [ink], strokes, background: { color: null, grid: 'none' } };
}

const frame = arFrameBounds(16 / 9);
const stroke = makeStroke({ layerId: 'ink', points: linePoints(5, 10, 0) });

function backdrop(width = 1280, height = 720) {
  const source = document.createElement('canvas');
  source.width = width;
  source.height = height;
  return { source, width, height };
}

describe('AR composite export', () => {
  it('is the size of the AR frame at the chosen scale', () => {
    const canvas = renderArComposite(scene([stroke]), {
      frame,
      scale: 1,
      backdrop: backdrop(),
      mirror: false,
      opacity: 1,
    })!;
    expect([canvas.width, canvas.height]).toEqual([1280, 720]);
    const twice = renderArComposite(scene([stroke]), {
      frame,
      scale: 2,
      backdrop: null,
      mirror: false,
      opacity: 1,
    })!;
    expect([twice.width, twice.height]).toEqual([2560, 1440]);
  });

  it('paints black, then the camera image at its opacity, mirrored as shown, then the ink', () => {
    const camera = backdrop();
    const canvas = renderArComposite(scene([stroke]), {
      frame,
      scale: 1,
      backdrop: camera,
      mirror: true,
      opacity: 0.6,
    })!;
    const calls = recordedCalls(canvas);
    const methods = calls.map((call) => call.method);
    expect(methods.indexOf('fillRect')).toBeLessThan(methods.indexOf('drawImage'));
    expect(calls.find((call) => call.method === 'scale')?.args).toEqual([-1, 1]);
    const images = calls.filter((call) => call.method === 'drawImage');
    expect(images).toHaveLength(2);
    expect(images[0]!.args[0]).toBe(camera.source);
    expect(images[0]!.alpha).toBe(0.6);
    expect(images[0]!.args.slice(1)).toEqual([0, 0, 1280, 720]);
    expect(images[1]!.alpha).toBe(1); // the ink is never faded with the video
  });

  it('fits a camera image of another shape whole, centred', () => {
    const canvas = renderArComposite(scene([]), {
      frame,
      scale: 1,
      backdrop: backdrop(640, 480),
      mirror: false,
      opacity: 1,
    })!;
    const image = recordedCalls(canvas).find((call) => call.method === 'drawImage')!;
    expect(image.args.slice(1)).toEqual([160, 0, 960, 720]);
    expect(recordedCalls(canvas).some((call) => call.method === 'scale')).toBe(false);
  });

  it('exports a black image with the ink when there is no camera image', () => {
    const canvas = renderArComposite(scene([stroke]), {
      frame,
      scale: 1,
      backdrop: null,
      mirror: true,
      opacity: 1,
    })!;
    const methods = recordedCalls(canvas).map((call) => call.method);
    expect(methods.filter((method) => method === 'drawImage')).toHaveLength(1);
    expect(methods).toContain('fillRect');
  });
});

describe('AR drawing-only exports', () => {
  it('crops the SVG to the AR frame, without a background', () => {
    const markup = renderSvg(scene([stroke]), { transparent: true, bounds: frame })!;
    const svg = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
    expect(svg.getAttribute('viewBox')).toBe('-640 -360 1280 720');
    expect(svg.querySelector('svg > rect')).toBeNull();
  });
});
