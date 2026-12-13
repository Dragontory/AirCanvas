import { mulberry32 } from '../math/random';

const GRAIN_SIZE = 64;
const GRAIN_SEED = 0x5eed_a1c;
const MAX_CACHED_PATTERNS = 32;

let grainTile: HTMLCanvasElement | null | undefined;
const patternCache = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasPattern>>();

/**
 * A tileable alpha-noise texture resembling graphite on paper. Generated once from a fixed seed,
 * so pencil strokes render identically every time (important for replay and export).
 */
function getGrainTile(): HTMLCanvasElement | null {
  if (grainTile !== undefined) {
    return grainTile;
  }
  grainTile = null;
  const canvas = document.createElement('canvas');
  canvas.width = GRAIN_SIZE;
  canvas.height = GRAIN_SIZE;
  const context = canvas.getContext('2d');
  const image = context?.createImageData(GRAIN_SIZE, GRAIN_SIZE);
  if (context === null || context === undefined || image === undefined) {
    return null;
  }
  const random = mulberry32(GRAIN_SEED);
  for (let offset = 0; offset < image.data.length; offset += 4) {
    const sample = random();
    // Mostly solid coverage with sparse light speckles where the "paper" shows through.
    image.data[offset + 3] = sample < 0.14 ? 70 : Math.round(150 + sample * 105);
  }
  context.putImageData(image, 0, 0);
  grainTile = canvas;
  return canvas;
}

/**
 * A repeating pattern of the grain tinted with `color`, cached per context and colour.
 * Patterns follow the context's current transform, so the grain is anchored in world space:
 * overlapping pencil strokes share the same paper texture, as real graphite would.
 * Returns `null` when patterns are unsupported; callers fall back to a flat colour.
 */
export function getPencilPattern(
  context: CanvasRenderingContext2D,
  color: string,
): CanvasPattern | null {
  let cache = patternCache.get(context);
  const cached = cache?.get(color);
  if (cached !== undefined) {
    return cached;
  }
  const grain = getGrainTile();
  if (grain === null) {
    return null;
  }
  const tinted = document.createElement('canvas');
  tinted.width = GRAIN_SIZE;
  tinted.height = GRAIN_SIZE;
  const tintContext = tinted.getContext('2d');
  if (tintContext === null) {
    return null;
  }
  tintContext.fillStyle = color;
  tintContext.fillRect(0, 0, GRAIN_SIZE, GRAIN_SIZE);
  tintContext.globalCompositeOperation = 'destination-in';
  tintContext.drawImage(grain, 0, 0);
  const pattern = context.createPattern(tinted, 'repeat');
  if (pattern === null || pattern === undefined) {
    return null;
  }
  if (cache === undefined) {
    cache = new Map();
    patternCache.set(context, cache);
  }
  if (cache.size >= MAX_CACHED_PATTERNS) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(color, pattern);
  return pattern;
}
