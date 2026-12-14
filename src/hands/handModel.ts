import {
  angleBetween3,
  centroid3,
  cross3,
  distance3,
  normalize3,
  subtract3,
  type Vec3,
} from '../math/vec3';
import { clamp } from '../math/scalar';
import {
  FINGER_LANDMARKS,
  FINGER_NAMES,
  LANDMARK,
  PALM_LANDMARKS,
  type FingerName,
  type Handedness,
  type HandObservation,
} from './landmarks';

/**
 * Derived, frame-by-frame measurements of one hand. These are raw per-frame values: smoothing
 * (iteration 4) and hysteresis-based gesture decisions (`gestures/`) build on top of them.
 */
export interface FingerState {
  readonly finger: FingerName;
  /**
   * Bend at the finger's three joints, base to tip, in radians: 0 means the bones are aligned.
   * Thumb: CMC, MCP, IP. Other fingers: MCP, PIP, DIP.
   */
  readonly bends: readonly [number, number, number];
  /** 0 = fully curled, 1 = straight (see `EXTENSION_PROFILES`). */
  readonly extension: number;
  /** `extension ≥ 0.5`. A plain threshold, without hysteresis yet. */
  readonly extended: boolean;
}

export interface HandAnalysis {
  readonly fingers: Readonly<Record<FingerName, FingerState>>;
  /** Fingertips in normalised image coordinates. */
  readonly fingertips: Readonly<Record<FingerName, Vec3>>;
  /** Mean of the wrist and the four finger base joints, in normalised image coordinates. */
  readonly palmCenter: Vec3;
  readonly palmCenterWorld: Vec3;
  /** Unit vector pointing out of the palm (world axes: x right, y down, z away from camera). */
  readonly palmNormal: Vec3;
  /**
   * Cosine of the angle between the palm normal and the direction towards the camera:
   * 1 = palm faces the camera, -1 = back of the hand faces it, 0 = edge-on.
   */
  readonly palmFacing: number;
  /** Wrist to middle-finger base, in metres: a rotation-independent measure of hand size. */
  readonly palmSize: number;
  /** Thumb tip to index tip, in metres. */
  readonly pinchDistance: number;
  /** `pinchDistance / palmSize`: independent of hand size and distance from the camera. */
  readonly pinchRatio: number;
  /** Wrist to middle-finger base in image pixels: grows as the hand approaches the camera. */
  readonly imagePalmSize: number;
}

/**
 * Total bend (radians) of a straight and a fully curled finger. Extension is interpolated
 * between them. The thumb uses only its MCP and IP joints, because its CMC joint is angled even
 * when the thumb is straight.
 *
 * These are initial values derived from hand anatomy (typical flexion ranges) and will be
 * re-tuned against recorded sessions; they are not measured accuracy figures.
 */
export const EXTENSION_PROFILES: Readonly<
  Record<'thumb' | 'finger', { readonly straight: number; readonly curled: number }>
> = {
  thumb: { straight: 0.25, curled: 1.6 },
  finger: { straight: 0.35, curled: 3.4 },
};

const TOWARDS_CAMERA: Vec3 = { x: 0, y: 0, z: -1 };

/** Bend angle at `joint`: the angle between the incoming and outgoing bone. */
export function jointBend(previous: Vec3, joint: Vec3, next: Vec3): number {
  return angleBetween3(subtract3(joint, previous), subtract3(next, joint));
}

/** Maps a total bend to [0, 1] extension (1 = straight). */
export function extensionFromBend(totalBend: number, finger: FingerName): number {
  const profile = finger === 'thumb' ? EXTENSION_PROFILES.thumb : EXTENSION_PROFILES.finger;
  return clamp(1 - (totalBend - profile.straight) / (profile.curled - profile.straight), 0, 1);
}

function point(points: readonly Vec3[], index: number): Vec3 {
  const value = points[index];
  if (value === undefined) {
    throw new RangeError(`Landmark ${index} is missing`);
  }
  return value;
}

export function analyzeFinger(world: readonly Vec3[], finger: FingerName): FingerState {
  const [baseIndex, secondIndex, thirdIndex, tipIndex] = FINGER_LANDMARKS[finger];
  const wrist = point(world, LANDMARK.wrist);
  const base = point(world, baseIndex);
  const second = point(world, secondIndex);
  const third = point(world, thirdIndex);
  const tip = point(world, tipIndex);
  const bends = [
    jointBend(wrist, base, second),
    jointBend(base, second, third),
    jointBend(second, third, tip),
  ] as const;
  const totalBend = finger === 'thumb' ? bends[1] + bends[2] : bends[0] + bends[1] + bends[2];
  const extension = extensionFromBend(totalBend, finger);
  return { finger, bends, extension, extended: extension >= 0.5 };
}

/**
 * Unit normal pointing out of the palm.
 *
 * (indexMCP − wrist) × (pinkyMCP − wrist) is perpendicular to the palm. Its direction depends on
 * chirality: for a right hand in the unmirrored image (x right, y down, z away) it points out of
 * the palm; for a left hand, which is a mirror image, it points out of the back, so it is
 * negated.
 */
export function palmNormal(world: readonly Vec3[], handedness: Handedness): Vec3 {
  const wrist = point(world, LANDMARK.wrist);
  const normal = normalize3(
    cross3(
      subtract3(point(world, LANDMARK.indexMcp), wrist),
      subtract3(point(world, LANDMARK.pinkyMcp), wrist),
    ),
  );
  return handedness === 'right' ? normal : { x: -normal.x, y: -normal.y, z: -normal.z };
}

/**
 * Computes all derived measurements for one hand.
 * `imageWidth`/`imageHeight` convert normalised image distances to pixels.
 */
export function analyzeHand(
  hand: HandObservation,
  imageWidth: number,
  imageHeight: number,
): HandAnalysis {
  const world = hand.worldLandmarks;
  const image = hand.landmarks;

  const fingers = Object.fromEntries(
    FINGER_NAMES.map((finger) => [finger, analyzeFinger(world, finger)]),
  ) as Record<FingerName, FingerState>;
  const fingertips = Object.fromEntries(
    FINGER_NAMES.map((finger) => [finger, point(image, FINGER_LANDMARKS[finger][3])]),
  ) as Record<FingerName, Vec3>;

  const normal = palmNormal(world, hand.handedness);
  const palmSize = distance3(point(world, LANDMARK.wrist), point(world, LANDMARK.middleMcp));
  const pinchDistance = distance3(point(world, LANDMARK.thumbTip), point(world, LANDMARK.indexTip));

  const wristImage = point(image, LANDMARK.wrist);
  const middleImage = point(image, LANDMARK.middleMcp);

  return {
    fingers,
    fingertips,
    palmCenter: centroid3(PALM_LANDMARKS.map((index) => point(image, index))),
    palmCenterWorld: centroid3(PALM_LANDMARKS.map((index) => point(world, index))),
    palmNormal: normal,
    palmFacing:
      normal.x * TOWARDS_CAMERA.x + normal.y * TOWARDS_CAMERA.y + normal.z * TOWARDS_CAMERA.z,
    palmSize,
    pinchDistance,
    pinchRatio: palmSize > 0 ? pinchDistance / palmSize : 0,
    imagePalmSize: Math.hypot(
      (middleImage.x - wristImage.x) * imageWidth,
      (middleImage.y - wristImage.y) * imageHeight,
    ),
  };
}
