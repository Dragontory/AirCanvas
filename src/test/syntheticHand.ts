import {
  FINGER_LANDMARKS,
  FINGER_NAMES,
  LANDMARK_COUNT,
  type FingerName,
  type Handedness,
  type HandObservation,
} from '../hands/landmarks';
import {
  add3,
  centroid3,
  cross3,
  normalize3,
  rotateAboutAxis3,
  scale3,
  subtract3,
  type Vec3,
} from '../math/vec3';

/**
 * Builds synthetic hands with known geometry: ground truth for tests that cannot use a camera.
 *
 * The canonical pose is a right hand in the unmirrored camera frame (x right, y down, z away from
 * the camera), palm facing the camera, fingers pointing up and the thumb on the +x side.
 * Bone lengths are typical adult proportions. Each finger curls about the axis perpendicular to
 * its direction within the palm plane, so the joint bends that `analyzeFinger` measures are
 * exactly the angles specified here.
 */

/** Full-curl joint angles (radians), base joint first. Scaled by each finger's curl in [0, 1]. */
export const FULL_CURL: Readonly<Record<FingerName, readonly [number, number, number]>> = {
  thumb: [0.3, 0.9, 1.2],
  index: [1.45, 1.75, 1.15],
  middle: [1.45, 1.75, 1.15],
  ring: [1.45, 1.75, 1.15],
  pinky: [1.45, 1.75, 1.15],
};

interface FingerTemplate {
  /** Position of the finger's first landmark (thumb CMC, or MCP), metres from the wrist. */
  readonly base: Vec3;
  readonly bones: readonly [number, number, number];
}

const TEMPLATE: Readonly<Record<FingerName, FingerTemplate>> = {
  thumb: { base: { x: 0.022, y: -0.022, z: 0 }, bones: [0.04, 0.032, 0.027] },
  index: { base: { x: 0.025, y: -0.085, z: 0 }, bones: [0.04, 0.025, 0.022] },
  middle: { base: { x: 0.005, y: -0.09, z: 0 }, bones: [0.045, 0.028, 0.024] },
  ring: { base: { x: -0.014, y: -0.085, z: 0 }, bones: [0.042, 0.027, 0.023] },
  pinky: { base: { x: -0.03, y: -0.075, z: 0 }, bones: [0.032, 0.02, 0.02] },
};

const PALM_FACING_CAMERA: Vec3 = { x: 0, y: 0, z: -1 };

export interface Rotation {
  readonly axis: Vec3;
  readonly angle: number;
}

export interface SyntheticHandOptions {
  readonly handedness?: Handedness;
  /** Per-finger curl: 0 = straight, 1 = fully curled (`FULL_CURL`). */
  readonly curls?: Partial<Record<FingerName, number>>;
  /** Rotations applied to the whole hand, in order. */
  readonly rotations?: readonly Rotation[];
  /** Normalised image position of the wrist. */
  readonly wrist?: { readonly x: number; readonly y: number };
  /** Normalised image widths per metre. */
  readonly scale?: number;
  /** Image width / height. */
  readonly aspect?: number;
  readonly score?: number;
  /** Places the thumb tip this many metres from the index tip (along +x). */
  readonly pinchGap?: number;
  /** Uniformly scales the hand (1 = template size). */
  readonly size?: number;
}

/** World landmarks (metres), wrist at the origin, before centring. */
function canonicalRightHand(curls: Partial<Record<FingerName, number>>, size: number): Vec3[] {
  const points: Vec3[] = new Array<Vec3>(LANDMARK_COUNT).fill({ x: 0, y: 0, z: 0 });
  for (const finger of FINGER_NAMES) {
    const template = TEMPLATE[finger];
    const curl = curls[finger] ?? 0;
    const angles = FULL_CURL[finger].map((angle) => angle * curl);
    const base = scale3(template.base, size);
    const direction = normalize3(base);
    const axis = normalize3(cross3(direction, PALM_FACING_CAMERA));
    const indices = FINGER_LANDMARKS[finger];
    points[indices[0]] = base;
    let current = base;
    let accumulated = 0;
    for (let bone = 0; bone < 3; bone += 1) {
      accumulated += angles[bone] ?? 0;
      const segment = scale3(
        rotateAboutAxis3(direction, axis, accumulated),
        template.bones[bone]! * size,
      );
      current = add3(current, segment);
      points[indices[bone + 1]!] = current;
    }
  }
  return points;
}

export function syntheticHand(options: SyntheticHandOptions = {}): HandObservation {
  const handedness = options.handedness ?? 'right';
  const scale = options.scale ?? 3;
  const aspect = options.aspect ?? 16 / 9;
  const wristPosition = options.wrist ?? { x: 0.5, y: 0.7 };

  let world = canonicalRightHand(options.curls ?? {}, options.size ?? 1);
  if (options.pinchGap !== undefined) {
    const indexTip = world[8]!;
    world[4] = { x: indexTip.x + options.pinchGap, y: indexTip.y, z: indexTip.z };
  }
  if (handedness === 'left') {
    // A left hand is the mirror image of a right hand.
    world = world.map((point) => ({ x: -point.x, y: point.y, z: point.z }));
  }
  for (const rotation of options.rotations ?? []) {
    const axis = normalize3(rotation.axis);
    world = world.map((point) => rotateAboutAxis3(point, axis, rotation.angle));
  }

  const wrist = world[0]!;
  const landmarks = world.map((point) => ({
    x: wristPosition.x + (point.x - wrist.x) * scale,
    y: wristPosition.y + (point.y - wrist.y) * scale * aspect,
    z: (point.z - wrist.z) * scale,
  }));
  const center = centroid3(world);
  const worldLandmarks = world.map((point) => subtract3(point, center));

  return {
    handedness,
    handednessScore: options.score ?? 0.97,
    landmarks,
    worldLandmarks,
  };
}

/** Moves a hand's image landmarks by (dx, dy) normalised units. World landmarks are unchanged. */
export function translateHand(hand: HandObservation, dx: number, dy: number): HandObservation {
  return {
    ...hand,
    landmarks: hand.landmarks.map((point) => ({ x: point.x + dx, y: point.y + dy, z: point.z })),
  };
}
