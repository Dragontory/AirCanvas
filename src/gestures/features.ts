import type { HandAnalysis } from '../hands/handModel';
import { FINGER_NAMES, LANDMARK, type FingerName, type HandObservation } from '../hands/landmarks';
import type { Vec2 } from '../math/vec2';
import { distance3 } from '../math/vec3';

/**
 * The measurements gestures are classified from. Distances are divided by the palm size, so
 * they do not change as the hand moves towards or away from the camera.
 */
export interface GestureFeatures {
  /** Per finger: 0 = fully curled, 1 = straight (from joint angles, see `analyzeFinger`). */
  readonly extension: Readonly<Record<FingerName, number>>;
  /** Thumb tip to index tip, in palm sizes. */
  readonly pinchRatio: number;
  /**
   * Index tip to palm centre, in palm sizes. About 1.1 with the index extended, about 0.4 when
   * it is tucked into a fist (real MediaPipe fixtures). Separates a pinch from a fist, whose
   * thumb tip can also be close to the index tip.
   */
  readonly indexReach: number;
  /**
   * Angle between the thumb's direction (MCP joint → tip) and "up" in the camera image,
   * radians in [0, π]. Measured in aspect-corrected image coordinates.
   */
  readonly thumbUpAngle: number;
  /** 1 = palm faces the camera, −1 = back of the hand does. */
  readonly palmFacing: number;
  /**
   * Palm centre in the image, in image-height units (x scaled by the aspect ratio), for
   * "held still" checks.
   */
  readonly palm: Vec2;
  /** Palm size in the image (wrist to middle knuckle), in image-height units. */
  readonly palmScale: number;
  /**
   * The tracker's confidence for this hand, in [0, 1]. MediaPipe's Tasks API reports no
   * per-hand presence score, so the handedness score is used as a proxy (see the docs).
   */
  readonly confidence: number;
}

export function gestureFeatures(
  observation: HandObservation,
  analysis: HandAnalysis,
  imageWidth: number,
  imageHeight: number,
): GestureFeatures {
  const extension = Object.fromEntries(
    FINGER_NAMES.map((finger) => [finger, analysis.fingers[finger].extension]),
  ) as Record<FingerName, number>;

  const indexTip = observation.worldLandmarks[LANDMARK.indexTip];
  const indexReach =
    indexTip !== undefined && analysis.palmSize > 0
      ? distance3(indexTip, analysis.palmCenterWorld) / analysis.palmSize
      : 0;

  const aspect = imageHeight > 0 ? imageWidth / imageHeight : 1;
  const mcp = observation.landmarks[LANDMARK.thumbMcp];
  const tip = observation.landmarks[LANDMARK.thumbTip];
  let thumbUpAngle = Math.PI;
  if (mcp !== undefined && tip !== undefined) {
    const dx = (tip.x - mcp.x) * aspect;
    const dy = tip.y - mcp.y;
    // Image y points down, so "up" is (0, −1): the angle is atan2(|dx|, −dy).
    thumbUpAngle = dx === 0 && dy === 0 ? Math.PI : Math.atan2(Math.abs(dx), -dy);
  }

  return {
    extension,
    pinchRatio: analysis.pinchRatio,
    indexReach,
    thumbUpAngle,
    palmFacing: analysis.palmFacing,
    palm: { x: analysis.palmCenter.x * aspect, y: analysis.palmCenter.y },
    palmScale: imageHeight > 0 ? analysis.imagePalmSize / imageHeight : 0,
    confidence: observation.handednessScore,
  };
}
