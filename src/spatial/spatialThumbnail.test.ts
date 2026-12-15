import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordedCalls } from '../test/canvasStub';
import { DEFAULT_ORBIT_VIEW, presetView } from './orbitView';
import { renderSpatialThumbnail, SPATIAL_THUMBNAIL_SIZE } from './spatialThumbnail';
import type { SpatialStroke } from './types';

function tube(id: string, points: [number, number, number][], width = 0.1): SpatialStroke {
  return {
    id,
    color: '#5aa9f5',
    width,
    opacity: 1,
    startedAt: 0,
    points: points.map(([x, y, z], index) => ({ x, y, z, t: index * 16 })),
  };
}

/** Captures the thumbnail canvas (jsdom cannot encode images). */
function captureCanvas() {
  const canvases: HTMLCanvasElement[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    canvases.push(this);
    return 'data:image/webp;base64,AAAA';
  });
  return canvases;
}

describe('renderSpatialThumbnail', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is null for an empty scene', () => {
    expect(renderSpatialThumbnail([], DEFAULT_ORBIT_VIEW)).toBeNull();
  });

  it('projects the strokes from the saved camera and fits them in the image', () => {
    const canvases = captureCanvas();
    const strokes = [
      tube('far', [
        [-1, 1, -3],
        [1, 1, -3],
      ]),
      tube('near', [
        [-2, 0, 2],
        [2, 4, 2],
      ]),
    ];
    const url = renderSpatialThumbnail(strokes, DEFAULT_ORBIT_VIEW);
    expect(url).toBe('data:image/webp;base64,AAAA');
    const canvas = canvases[0]!;
    expect(canvas.width).toBe(SPATIAL_THUMBNAIL_SIZE);
    const calls = recordedCalls(canvas);
    const points = calls
      .filter((call) => call.method === 'moveTo' || call.method === 'lineTo')
      .map((call) => call.args as [number, number]);
    expect(points).toHaveLength(4);
    for (const [x, y] of points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(SPATIAL_THUMBNAIL_SIZE);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(SPATIAL_THUMBNAIL_SIZE);
    }
    // Farthest first, so nearer tubes are painted over it.
    expect(points[0]![1]).toBeCloseTo(points[1]![1], 6);
  });

  it('draws a single-sample stroke as a dot', () => {
    const canvases = captureCanvas();
    renderSpatialThumbnail([tube('dot', [[0, 2, 0]])], presetView(DEFAULT_ORBIT_VIEW, 'front'));
    expect(recordedCalls(canvases[0]!).some((call) => call.method === 'arc')).toBe(true);
  });
});
