import type { Vec2 } from './vec2';

/**
 * Point-in-polygon by ray casting (even–odd rule): count how many polygon edges a horizontal ray
 * from p crosses; an odd count means p is inside. Works for any simple polygon, convex or not.
 */
export function pointInPolygon(p: Vec2, polygon: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    const crosses =
      a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x;
    if (crosses) {
      inside = !inside;
    }
  }
  return inside;
}
