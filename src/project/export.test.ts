import { describe, expect, it } from 'vitest';
import { createLayer, type Layer, type Stroke } from '../engine/types';
import { recordedCalls } from '../test/canvasStub';
import { linePoints, makeStroke } from '../test/fixtures';
import {
  MAX_EXPORT_PIXELS,
  MAX_EXPORT_SIDE,
  rasterSize,
  renderRaster,
  renderThumbnail,
} from './exportRaster';
import { EXPORT_MARGIN, exportBounds, type ExportScene } from './exportScene';
import { escapeXml, renderSvg, strokePathData } from './exportSvg';

const ink = createLayer('ink', 'Ink & <lines>');

function scene(strokes: Stroke[], layers: Layer[] = [ink], color: string | null = '#ffffff') {
  return {
    name: 'Study "one"',
    layers,
    strokes,
    background: { color, grid: 'dots' },
  } satisfies ExportScene;
}

function parseSvg(markup: string): Document {
  const document = new DOMParser().parseFromString(markup, 'image/svg+xml');
  expect(document.querySelector('parsererror')).toBeNull();
  return document;
}

const line = (overrides: Partial<Stroke> = {}) =>
  makeStroke({ layerId: 'ink', points: linePoints(5, 10, 0), ...overrides });

describe('export bounds', () => {
  it('covers visible ink plus a margin and ignores hidden layers and erasers', () => {
    const hidden = { ...createLayer('hidden', 'Hidden'), visible: false };
    const bounds = exportBounds(
      scene(
        [
          line({ width: 4 }),
          makeStroke({ layerId: 'ink', brush: 'eraser', points: linePoints(2, 500) }),
          makeStroke({ layerId: 'hidden', points: linePoints(2, 900) }),
        ],
        [ink, hidden],
      ),
    );
    expect(bounds).toEqual({
      minX: -2 - EXPORT_MARGIN,
      minY: -2 - EXPORT_MARGIN,
      maxX: 42 + EXPORT_MARGIN,
      maxY: 2 + EXPORT_MARGIN,
    });
  });

  it('is null when nothing is visible', () => {
    expect(exportBounds(scene([]))).toBeNull();
    expect(exportBounds(scene([line()], [{ ...ink, opacity: 0 }]))).toBeNull();
  });
});

describe('raster export', () => {
  it('scales by the requested factor', () => {
    expect(rasterSize({ minX: 0, minY: 0, maxX: 300, maxY: 200 }, 2)).toEqual({
      width: 600,
      height: 400,
      scale: 2,
    });
  });

  it('reduces the scale to stay within browser canvas limits', () => {
    const wide = rasterSize({ minX: 0, minY: 0, maxX: 10_000, maxY: 100 }, 4);
    expect(wide.width).toBeLessThanOrEqual(MAX_EXPORT_SIDE);
    const huge = rasterSize({ minX: 0, minY: 0, maxX: 8000, maxY: 8000 }, 4);
    expect(huge.width * huge.height).toBeLessThanOrEqual(MAX_EXPORT_PIXELS);
  });

  it('paints the background unless the export is transparent', () => {
    const opaque = renderRaster(scene([line()]), { scale: 1, transparent: false })!;
    const clear = renderRaster(scene([line()]), { scale: 1, transparent: true })!;
    const fills = (canvas: HTMLCanvasElement) =>
      recordedCalls(canvas).filter((call) => call.method === 'fillRect');
    expect(fills(opaque)).toHaveLength(1);
    expect(fills(clear)).toHaveLength(0);
    expect(recordedCalls(opaque).some((call) => call.method === 'drawImage')).toBe(true);
  });

  it('returns null for an empty drawing', () => {
    expect(renderRaster(scene([]), { scale: 1, transparent: false })).toBeNull();
    expect(renderThumbnail(scene([]))).toBeNull();
  });
});

describe('SVG export', () => {
  it('writes a well-formed document sized to the artwork', () => {
    const markup = renderSvg(scene([line()]), { transparent: false })!;
    const svg = parseSvg(markup).documentElement;
    const bounds = exportBounds(scene([line()]))!;
    expect(svg.getAttribute('viewBox')).toBe(
      `${bounds.minX} ${bounds.minY} ${bounds.maxX - bounds.minX} ${bounds.maxY - bounds.minY}`,
    );
    expect(svg.querySelector('title')?.textContent).toBe('Study "one"');
    expect(svg.querySelector(':scope > rect')?.getAttribute('fill')).toBe('#ffffff');
  });

  it('omits the background when transparent or when the canvas has none', () => {
    for (const markup of [
      renderSvg(scene([line()]), { transparent: true })!,
      renderSvg(scene([line()], [ink], null), { transparent: false })!,
    ]) {
      expect(parseSvg(markup).querySelector('svg > rect')).toBeNull();
    }
  });

  it('groups strokes by visible layer with the layer name and opacity', () => {
    const faded = { ...createLayer('faded', 'Faded'), opacity: 0.4 };
    const hidden = { ...createLayer('hidden', 'Hidden'), visible: false };
    const markup = renderSvg(
      scene(
        [line(), makeStroke({ layerId: 'faded' }), makeStroke({ layerId: 'hidden' })],
        [ink, faded, hidden],
      ),
      { transparent: true },
    )!;
    const groups = [...parseSvg(markup).querySelectorAll('svg > g')];
    expect(groups.map((group) => group.getAttribute('inkscape:label'))).toEqual([
      'Ink & <lines>',
      'Faded',
    ]);
    expect(groups[1]!.getAttribute('opacity')).toBe('0.4');
    expect(markup).toContain('Ink &amp; &lt;lines&gt;');
  });

  it('traces freehand strokes as the same quadratic curves the canvas draws', () => {
    const stroke = line({ points: linePoints(3, 10, 0) });
    expect(strokePathData(stroke)).toBe('M0 0 Q10 0 15 0 L20 0');
  });

  it('exports shapes exactly', () => {
    const ellipse = line({
      shape: {
        kind: 'ellipse',
        center: { x: 0, y: 0 },
        halfWidth: 20,
        halfHeight: 10,
        rotation: 0,
      },
    });
    expect(strokePathData(ellipse)).toBe('M20 0 A20 10 0 0 1 -20 0 A20 10 0 0 1 20 0 Z');
    const rectangle = line({
      shape: {
        kind: 'rectangle',
        center: { x: 0, y: 0 },
        halfWidth: 5,
        halfHeight: 5,
        rotation: 0,
      },
    });
    const markup = renderSvg(scene([rectangle]), { transparent: true })!;
    expect(markup).toContain('d="M-5 -5 L5 -5 L5 5 L-5 5 Z"');
    expect(markup).toContain('stroke-linejoin="miter"');
  });

  it('turns erasers into masks that cut only the ink drawn before them', () => {
    const before = line({ id: 'before' });
    const eraser = line({ id: 'cut', brush: 'eraser', opacity: 0.5 });
    const after = line({ id: 'after', color: '#123456' });
    const document = parseSvg(renderSvg(scene([before, eraser, after]), { transparent: true })!);
    const mask = document.querySelector('defs > mask')!;
    expect(mask.querySelector('rect')?.getAttribute('fill')).toBe('#fff');
    expect(mask.querySelector('path')?.getAttribute('stroke')).toBe('#000');
    expect(mask.querySelector('path')?.getAttribute('opacity')).toBe('0.5');
    const masked = document.querySelector(`g[mask="url(#${mask.id})"]`)!;
    expect(masked.querySelectorAll('path')).toHaveLength(1);
    // The stroke drawn after the eraser sits outside the masked group.
    const layer = document.querySelector('svg > g')!;
    expect(layer.querySelector(':scope > path')?.getAttribute('stroke')).toBe('#123456');
  });

  it('ignores an eraser with nothing beneath it', () => {
    const markup = renderSvg(scene([line({ brush: 'eraser' }), line({ id: 'ink-after' })]), {
      transparent: true,
    })!;
    expect(markup).not.toContain('<mask');
  });

  it('draws taps as dots of the brush cap shape', () => {
    const markup = renderSvg(
      scene([
        line({ points: linePoints(1), width: 6 }),
        line({ brush: 'highlighter', points: linePoints(1), width: 6 }),
      ]),
      { transparent: true },
    )!;
    expect(markup).toContain('<circle cx="0" cy="0" r="3"');
    expect(markup).toContain('<rect x="-3" y="-3" width="6" height="6"');
    expect(markup).toContain('mix-blend-mode:multiply');
  });

  it('is null when nothing is visible', () => {
    expect(renderSvg(scene([]), { transparent: false })).toBeNull();
  });

  it('escapes XML special characters', () => {
    expect(escapeXml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;',
    );
  });
});
