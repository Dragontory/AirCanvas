import type { Stroke } from '../engine/types';
import type { Bounds } from '../math/bounds';
import { highlighterBlendFor } from '../render/background';
import { BRUSH_RENDER_STYLES } from '../render/brushRenderStyles';
import { hasSharpCorners, type RenderableStroke } from '../render/drawStroke';
import { traceShape, traceSmoothPath, type ShapePathSink } from '../render/strokePath';
import { exportBounds, visibleStrokes, type ExportScene } from './exportScene';

/** Shortest decimal form with at most two decimals (1/100 world unit). */
function num(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Collects Canvas path calls as SVG path data, so strokes are traced by exactly the same code
 * that draws them on screen (`traceSmoothPath`, `traceShape`).
 */
export class SvgPathSink implements ShapePathSink {
  private readonly parts: string[] = [];

  get data(): string {
    return this.parts.join(' ');
  }

  moveTo(x: number, y: number): void {
    this.parts.push(`M${num(x)} ${num(y)}`);
  }

  lineTo(x: number, y: number): void {
    this.parts.push(`L${num(x)} ${num(y)}`);
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    this.parts.push(`Q${num(cpx)} ${num(cpy)} ${num(x)} ${num(y)}`);
  }

  closePath(): void {
    this.parts.push('Z');
  }

  /** Full ellipses only (the only kind `traceShape` emits): two half-ellipse arcs. */
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number): void {
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const start = { x: x + rx * cos, y: y + rx * sin };
    const opposite = { x: x - rx * cos, y: y - rx * sin };
    const degrees = num((rotation * 180) / Math.PI);
    const arc = (to: { x: number; y: number }) =>
      `A${num(rx)} ${num(ry)} ${degrees} 0 1 ${num(to.x)} ${num(to.y)}`;
    this.parts.push(`M${num(start.x)} ${num(start.y)}`, arc(opposite), arc(start));
  }
}

/** SVG path data for a stroke's geometry. */
export function strokePathData(stroke: RenderableStroke): string {
  const sink = new SvgPathSink();
  if (stroke.shape !== undefined) {
    traceShape(sink, stroke.shape);
  } else {
    traceSmoothPath(sink, stroke.points);
  }
  return sink.data;
}

/**
 * One stroke as an SVG element. Erasers are emitted in black for use inside a mask; everything
 * else uses its colour. A single sample (a tap) becomes a dot of the brush's cap shape.
 */
function strokeElement(stroke: Stroke, blend: string): string {
  const render = BRUSH_RENDER_STYLES[stroke.brush];
  const paint = render.erases ? '#000' : stroke.color;
  const attributes: string[] = [];
  if (stroke.opacity < 1) {
    attributes.push(`opacity="${Math.round(stroke.opacity * 1000) / 1000}"`);
  }
  if (stroke.brush === 'highlighter') {
    attributes.push(`style="mix-blend-mode:${blend}"`);
  }
  const extra = attributes.length > 0 ? ` ${attributes.join(' ')}` : '';
  const first = stroke.points[0];
  if (stroke.shape === undefined && stroke.points.length === 1 && first !== undefined) {
    const radius = stroke.width / 2;
    return render.lineCap === 'round'
      ? `<circle cx="${num(first.x)}" cy="${num(first.y)}" r="${num(radius)}" fill="${paint}"${extra}/>`
      : `<rect x="${num(first.x - radius)}" y="${num(first.y - radius)}" width="${num(stroke.width)}" height="${num(stroke.width)}" fill="${paint}"${extra}/>`;
  }
  const join = hasSharpCorners(stroke) ? 'miter' : render.lineJoin;
  return (
    `<path d="${strokePathData(stroke)}" fill="none" stroke="${paint}" ` +
    `stroke-width="${num(stroke.width)}" stroke-linecap="${render.lineCap}" ` +
    `stroke-linejoin="${join}"${extra}/>`
  );
}

interface LayerMarkup {
  readonly body: string;
  readonly masks: readonly string[];
}

/**
 * A layer's strokes as SVG. Canvas erasers (`destination-out`) remove ink painted *before* them
 * in the same layer; the SVG equivalent is a luminance mask. Strokes so far are wrapped in a
 * group masked by a white rectangle with each eraser painted black at its opacity, which scales
 * the alpha beneath by (1 − opacity), the same arithmetic as `destination-out`. Ink drawn after
 * an eraser stays outside that group, so it is not cut.
 */
function layerMarkup(
  strokes: readonly Stroke[],
  bounds: Bounds,
  blend: string,
  nextMaskId: () => string,
): LayerMarkup {
  let content: string[] = [];
  const masks: string[] = [];
  let index = 0;
  while (index < strokes.length) {
    const stroke = strokes[index]!;
    if (stroke.brush !== 'eraser') {
      content.push(strokeElement(stroke, blend));
      index += 1;
      continue;
    }
    const cuts: string[] = [];
    while (strokes[index]?.brush === 'eraser') {
      cuts.push(strokeElement(strokes[index]!, blend));
      index += 1;
    }
    if (content.length === 0) {
      continue; // an eraser over nothing has no effect
    }
    const id = nextMaskId();
    const area = `x="${num(bounds.minX)}" y="${num(bounds.minY)}" width="${num(bounds.maxX - bounds.minX)}" height="${num(bounds.maxY - bounds.minY)}"`;
    masks.push(
      `<mask id="${id}" maskUnits="userSpaceOnUse" ${area}><rect ${area} fill="#fff"/>${cuts.join('')}</mask>`,
    );
    content = [`<g mask="url(#${id})">\n${content.join('\n')}\n</g>`];
  }
  return { body: content.join('\n'), masks };
}

/**
 * Exports the visible layers as an SVG document of resolution-independent paths: freehand strokes
 * are the same midpoint quadratic Béziers the canvas draws, shapes are exact lines, rectangles
 * and elliptical arcs.
 *
 * - Each layer is a group carrying the layer's opacity and `isolation: isolate`, so blending and
 *   erasing stay within the layer as they do on the canvas. Groups are marked as Inkscape layers.
 * - Highlighters use CSS `mix-blend-mode` (browsers honour it; some editors ignore it).
 * - The pencil's grain texture is procedural and is exported as flat colour.
 * - The grid is never exported. The background is a rectangle unless `transparent` is set.
 *
 * Returns `null` when nothing is visible.
 */
export function renderSvg(
  scene: ExportScene,
  options: { transparent: boolean; bounds?: Bounds },
): string | null {
  const bounds = options.bounds ?? exportBounds(scene);
  if (bounds === null) {
    return null;
  }
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const blend = highlighterBlendFor(scene.background) === 'screen' ? 'screen' : 'multiply';
  const strokes = visibleStrokes(scene);
  let maskCount = 0;
  const nextMaskId = () => `cut-${(maskCount += 1)}`;

  const masks: string[] = [];
  const groups: string[] = [];
  scene.layers.forEach((layer, index) => {
    const layerStrokes = strokes.filter((stroke) => stroke.layerId === layer.id);
    if (!layer.visible || layer.opacity <= 0 || layerStrokes.length === 0) {
      return;
    }
    const markup = layerMarkup(layerStrokes, bounds, blend, nextMaskId);
    masks.push(...markup.masks);
    const opacity =
      layer.opacity < 1 ? ` opacity="${Math.round(layer.opacity * 1000) / 1000}"` : '';
    groups.push(
      `<g id="layer-${index + 1}" inkscape:groupmode="layer" inkscape:label="${escapeXml(layer.name)}"${opacity} style="isolation:isolate">\n${markup.body}\n</g>`,
    );
  });

  const background =
    !options.transparent && scene.background.color !== null
      ? `<rect x="${num(bounds.minX)}" y="${num(bounds.minY)}" width="${num(width)}" height="${num(height)}" fill="${scene.background.color}"/>\n`
      : '';
  const defs = masks.length > 0 ? `<defs>\n${masks.join('\n')}\n</defs>\n` : '';
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" ` +
    `xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ` +
    `width="${num(width)}" height="${num(height)}" ` +
    `viewBox="${num(bounds.minX)} ${num(bounds.minY)} ${num(width)} ${num(height)}">\n` +
    `<title>${escapeXml(scene.name)}</title>\n` +
    defs +
    background +
    groups.join('\n') +
    `\n</svg>\n`
  );
}
