import { describe, expect, it } from 'vitest';
import { cross3, dot3, length3, pointOnRay, subtract3, vec3, type Vec3 } from '../math/vec3';
import { mulberry32 } from '../math/random';
import {
  cameraBasis,
  DEFAULT_ORBIT_VIEW,
  dollyBy,
  fitView,
  matchingPreset,
  MAX_DISTANCE,
  MAX_ELEVATION,
  MIN_DISTANCE,
  orbitBy,
  orbitByDrag,
  panByPixels,
  presetView,
  projectPoint,
  rayThrough,
  twoHandOrbit,
  wrapAngle,
  type OrbitView,
} from './orbitView';

const VIEWPORT = { width: 1200, height: 800 };

const close3 = (a: Vec3, b: Vec3, digits = 6): void => {
  expect(a.x).toBeCloseTo(b.x, digits);
  expect(a.y).toBeCloseTo(b.y, digits);
  expect(a.z).toBeCloseTo(b.z, digits);
};

function randomView(random: () => number): OrbitView {
  return {
    target: vec3(random() * 10 - 5, random() * 4, random() * 10 - 5),
    distance: 2 + random() * 30,
    azimuth: random() * Math.PI * 2 - Math.PI,
    elevation: (random() - 0.5) * 2 * MAX_ELEVATION,
  };
}

describe('cameraBasis', () => {
  it('looks at the target from +Z in the front view, with +X right and +Y up', () => {
    const basis = cameraBasis({ ...DEFAULT_ORBIT_VIEW, elevation: 0, target: vec3(0, 0, 0) });
    close3(basis.position, vec3(0, 0, DEFAULT_ORBIT_VIEW.distance));
    close3(basis.forward, vec3(0, 0, -1));
    close3(basis.right, vec3(1, 0, 0));
    close3(basis.up, vec3(0, 1, 0));
  });

  it('is orthonormal and right-handed for any view', () => {
    const random = mulberry32(3);
    for (let index = 0; index < 50; index += 1) {
      const { forward, right, up, position } = cameraBasis(randomView(random));
      expect(length3(forward)).toBeCloseTo(1);
      expect(length3(right)).toBeCloseTo(1);
      expect(length3(up)).toBeCloseTo(1);
      expect(dot3(forward, right)).toBeCloseTo(0);
      expect(dot3(forward, up)).toBeCloseTo(0);
      // right × up points backwards (towards the viewer), as in a right-handed camera frame.
      close3(cross3(right, up), vec3(-forward.x, -forward.y, -forward.z));
      expect(right.y).toBe(0); // the horizon stays level
      expect(Number.isFinite(position.x)).toBe(true);
    }
  });
});

describe('projection', () => {
  it('projects the target to the viewport centre', () => {
    const view = randomView(mulberry32(1));
    const centre = projectPoint(view, view.target, VIEWPORT);
    expect(centre.x).toBeCloseTo(600);
    expect(centre.y).toBeCloseTo(400);
    expect(centre.depth).toBeCloseTo(view.distance);
  });

  it('round-trips: a point on the ray through a pixel projects back to that pixel', () => {
    const random = mulberry32(11);
    for (let index = 0; index < 100; index += 1) {
      const view = randomView(random);
      const pixel = { x: random() * VIEWPORT.width, y: random() * VIEWPORT.height };
      const ray = rayThrough(view, pixel, VIEWPORT);
      const projected = projectPoint(view, pointOnRay(ray, 1 + random() * 50), VIEWPORT);
      expect(projected.x).toBeCloseTo(pixel.x, 6);
      expect(projected.y).toBeCloseTo(pixel.y, 6);
    }
  });

  it('puts points above the target higher on screen and points to the right further right', () => {
    const view: OrbitView = { ...DEFAULT_ORBIT_VIEW, target: vec3(0, 0, 0), elevation: 0 };
    expect(projectPoint(view, vec3(0, 1, 0), VIEWPORT).y).toBeLessThan(400);
    expect(projectPoint(view, vec3(1, 0, 0), VIEWPORT).x).toBeGreaterThan(600);
  });
});

describe('view operations', () => {
  it('orbits with the drag: dragging right turns the front of the scene to the right', () => {
    const view: OrbitView = { ...DEFAULT_ORBIT_VIEW, target: vec3(0, 0, 0), elevation: 0 };
    const front = vec3(0, 0, 2);
    const after = orbitByDrag(view, 100, 0, VIEWPORT);
    expect(projectPoint(after, front, VIEWPORT).x).toBeGreaterThan(600);
    // Dragging down looks from higher up.
    expect(orbitByDrag(view, 0, 100, VIEWPORT).elevation).toBeGreaterThan(0);
  });

  it('clamps elevation and distance, and wraps azimuth', () => {
    expect(orbitBy(DEFAULT_ORBIT_VIEW, 0, 10).elevation).toBe(MAX_ELEVATION);
    expect(orbitBy(DEFAULT_ORBIT_VIEW, 0, -10).elevation).toBe(-MAX_ELEVATION);
    expect(dollyBy(DEFAULT_ORBIT_VIEW, 1e6).distance).toBe(MIN_DISTANCE);
    expect(dollyBy(DEFAULT_ORBIT_VIEW, 1e-6).distance).toBe(MAX_DISTANCE);
    expect(orbitBy({ ...DEFAULT_ORBIT_VIEW, azimuth: 3 }, 1, 0).azimuth).toBeCloseTo(
      4 - Math.PI * 2,
    );
    expect(wrapAngle(Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(Math.PI);
  });

  it('pans so that content at the target depth follows the pointer exactly', () => {
    const random = mulberry32(5);
    for (let index = 0; index < 20; index += 1) {
      const view = randomView(random);
      const before = projectPoint(view, view.target, VIEWPORT);
      const after = projectPoint(panByPixels(view, 37, -21, VIEWPORT), view.target, VIEWPORT);
      expect(after.x - before.x).toBeCloseTo(37, 6);
      expect(after.y - before.y).toBeCloseTo(-21, 6);
    }
  });

  it('shows presets from fixed directions and recognises them', () => {
    const right = presetView(DEFAULT_ORBIT_VIEW, 'right');
    close3(cameraBasis(right).forward, vec3(-1, 0, 0));
    expect(matchingPreset(right)).toBe('right');
    expect(matchingPreset(presetView(DEFAULT_ORBIT_VIEW, 'top'))).toBe('top');
    expect(matchingPreset(DEFAULT_ORBIT_VIEW)).toBeNull();
    expect(presetView(DEFAULT_ORBIT_VIEW, 'front').distance).toBe(DEFAULT_ORBIT_VIEW.distance);
  });

  it('fits a box so that every corner is inside the viewport', () => {
    const bounds = { min: vec3(-3, 0, -1), max: vec3(5, 4, 2) };
    const view = fitView(presetView(DEFAULT_ORBIT_VIEW, 'perspective'), bounds, VIEWPORT);
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) {
          const point = projectPoint(view, vec3(x, y, z), VIEWPORT);
          expect(point.x).toBeGreaterThan(0);
          expect(point.x).toBeLessThan(VIEWPORT.width);
          expect(point.y).toBeGreaterThan(0);
          expect(point.y).toBeLessThan(VIEWPORT.height);
        }
      }
    }
    expect(fitView(DEFAULT_ORBIT_VIEW, null, VIEWPORT)).toBe(DEFAULT_ORBIT_VIEW);
  });
});

describe('twoHandOrbit', () => {
  const from = [
    { x: 400, y: 400 },
    { x: 700, y: 400 },
  ] as const;

  it('changes nothing while the hands stay where they started', () => {
    const view = twoHandOrbit(DEFAULT_ORBIT_VIEW, from, from, VIEWPORT, true);
    expect(view.distance).toBeCloseTo(DEFAULT_ORBIT_VIEW.distance);
    expect(view.azimuth).toBeCloseTo(DEFAULT_ORBIT_VIEW.azimuth);
    close3(view.target, DEFAULT_ORBIT_VIEW.target);
  });

  it('zooms by the ratio of the spans, pans with the midpoint and turns with a twist', () => {
    const spread = twoHandOrbit(
      DEFAULT_ORBIT_VIEW,
      from,
      [
        { x: 250, y: 400 },
        { x: 850, y: 400 },
      ],
      VIEWPORT,
      false,
    );
    expect(spread.distance).toBeCloseTo(DEFAULT_ORBIT_VIEW.distance / 2);
    const moved = twoHandOrbit(
      DEFAULT_ORBIT_VIEW,
      from,
      [
        { x: 450, y: 400 },
        { x: 750, y: 400 },
      ],
      VIEWPORT,
      false,
    );
    const shift = projectPoint(moved, DEFAULT_ORBIT_VIEW.target, VIEWPORT);
    expect(shift.x).toBeCloseTo(650, 4);
    // A clockwise twist (on screen) turns the scene like a drag to the right.
    const twisted = twoHandOrbit(
      DEFAULT_ORBIT_VIEW,
      from,
      [
        { x: 400, y: 350 },
        { x: 700, y: 450 },
      ],
      VIEWPORT,
      true,
    );
    expect(twisted.azimuth).toBeLessThan(DEFAULT_ORBIT_VIEW.azimuth);
    expect(
      twoHandOrbit(DEFAULT_ORBIT_VIEW, from, [from[0], { x: 700, y: 450 }], VIEWPORT, false)
        .azimuth,
    ).toBe(DEFAULT_ORBIT_VIEW.azimuth);
  });

  it('depends only on the start and the current hands (no drift through many updates)', () => {
    const target = [
      { x: 380, y: 420 },
      { x: 760, y: 360 },
    ] as const;
    const direct = twoHandOrbit(DEFAULT_ORBIT_VIEW, from, target, VIEWPORT, true);
    let last = DEFAULT_ORBIT_VIEW;
    for (let step = 1; step <= 200; step += 1) {
      const t = step / 200;
      last = twoHandOrbit(
        DEFAULT_ORBIT_VIEW,
        from,
        [
          { x: 400 + (380 - 400) * t, y: 400 + (420 - 400) * t },
          { x: 700 + (760 - 700) * t, y: 400 + (360 - 400) * t },
        ],
        VIEWPORT,
        true,
      );
    }
    expect(last).toEqual(direct);
    expect(subtract3(last.target, direct.target)).toEqual(vec3(0, 0, 0));
  });
});
