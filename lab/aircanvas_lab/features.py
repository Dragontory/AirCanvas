"""Hand measurements, ported from ``src/hands/handModel.ts``.

The pinch is measured in world coordinates (metres), divided by the palm size, so it does not
depend on the hand's size or its distance from the camera:

    pinch ratio = |thumb tip − index tip| / |wrist − middle-finger base|
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .recording import FloatArray, RecordedHand

WRIST = 0
THUMB_TIP = 4
INDEX_TIP = 8
MIDDLE_MCP = 9
#: Wrist and the four finger bases: the palm's centre is their centroid.
PALM_LANDMARKS = (0, 5, 9, 13, 17)


@dataclass(frozen=True)
class HandFeatures:
    #: Wrist to middle-finger base, in metres.
    palm_size: float
    #: Thumb tip to index tip, in metres.
    pinch_distance: float
    #: ``pinch_distance / palm_size`` (0 if the palm size is 0).
    pinch_ratio: float
    #: Wrist to middle-finger base in the image, in pixels.
    image_palm_size: float
    #: Centroid of :data:`PALM_LANDMARKS` in normalised image coordinates (x, y).
    palm_center: FloatArray


def hand_features(hand: RecordedHand, image_width: float, image_height: float) -> HandFeatures:
    world = hand.world
    image = hand.landmarks
    palm_size = float(np.linalg.norm(world[WRIST] - world[MIDDLE_MCP]))
    pinch_distance = float(np.linalg.norm(world[THUMB_TIP] - world[INDEX_TIP]))
    offset = image[MIDDLE_MCP, :2] - image[WRIST, :2]
    return HandFeatures(
        palm_size=palm_size,
        pinch_distance=pinch_distance,
        pinch_ratio=pinch_distance / palm_size if palm_size > 0 else 0.0,
        image_palm_size=float(np.hypot(offset[0] * image_width, offset[1] * image_height)),
        palm_center=image[list(PALM_LANDMARKS), :2].mean(axis=0),
    )
