import { centroid3, type Vec3 } from '../math/vec3';
import { PALM_LANDMARKS, type Handedness, type HandFrame, type HandObservation } from './landmarks';

/**
 * Gives each physical hand a stable id across frames.
 *
 * MediaPipe reports the hands of each frame as an unordered list, and its left/right label can
 * flicker. To keep "hand #1" meaning the same hand, each frame's observations are matched to
 * existing tracks by minimising total cost:
 *
 *   cost = |predicted palm position − observed palm position| (in image heights)
 *        + handednessPenalty   if the observation's label disagrees with the track's
 *
 * where the prediction extrapolates the track's last velocity. Matches above `maxMatchDistance`
 * are rejected and start a new track. A track that disappears is kept for `lostTimeoutMs`, so a
 * hand that briefly leaves the frame (or is missed for a few frames) is re-acquired with its
 * old id.
 */
export interface IdentityOptions {
  /** Largest accepted match cost, in image heights. */
  readonly maxMatchDistance: number;
  /** Added to the cost when handedness disagrees. */
  readonly handednessPenalty: number;
  /** How long a vanished hand stays eligible for re-acquisition. */
  readonly lostTimeoutMs: number;
  /** Weight of the previous handedness estimate in the running average (0–1). */
  readonly handednessMemory: number;
}

export const DEFAULT_IDENTITY_OPTIONS: IdentityOptions = {
  maxMatchDistance: 0.35,
  handednessPenalty: 0.2,
  lostTimeoutMs: 600,
  handednessMemory: 0.8,
};

export interface TrackedHand {
  /** Stable id, starting at 1. Never reused within a session. */
  readonly id: number;
  readonly observation: HandObservation;
  /** Smoothed handedness: the label this hand has had most consistently. */
  readonly handedness: Handedness;
  /** Running probability that this is a right hand, in [0, 1]. */
  readonly rightProbability: number;
  /** Palm centre in aspect-corrected image units (x scaled by width/height). */
  readonly position: Vec3;
  /** Number of frames this track has been observed in. */
  readonly frames: number;
  readonly firstSeen: number;
}

export interface IdentityUpdate {
  /** Hands visible in this frame, ordered by id. */
  readonly hands: readonly TrackedHand[];
  /** Ids seen for the first time in this frame. */
  readonly acquired: readonly number[];
  /** Ids that were missing and came back within the timeout. */
  readonly reacquired: readonly number[];
  /** Ids that became invisible in this frame. */
  readonly lost: readonly number[];
  /** Ids whose re-acquisition window expired in this frame. */
  readonly expired: readonly number[];
}

interface Track {
  readonly id: number;
  hand: TrackedHand;
  velocity: Vec3;
  lastSeen: number;
  visible: boolean;
}

/**
 * Minimum-cost assignment of observations (rows) to tracks (columns), solved exactly by search.
 * Leaving an observation unmatched costs `gate`; pairs costing more than `gate` are never
 * matched. With at most two hands per frame this explores only a handful of combinations.
 * Returns, for each row, the column it is matched to or -1.
 */
export function solveAssignment(costs: readonly (readonly number[])[], gate: number): number[] {
  const rows = costs.length;
  const columns = costs[0]?.length ?? 0;
  let bestCost = Infinity;
  let best: number[] = new Array<number>(rows).fill(-1);
  const current: number[] = [];
  const used = new Array<boolean>(columns).fill(false);

  const search = (row: number, total: number): void => {
    if (total >= bestCost) {
      return;
    }
    if (row === rows) {
      bestCost = total;
      best = [...current];
      return;
    }
    const rowCosts = costs[row] ?? [];
    for (let column = 0; column < columns; column += 1) {
      const cost = rowCosts[column] ?? Infinity;
      if (!used[column] && cost <= gate) {
        used[column] = true;
        current.push(column);
        search(row + 1, total + cost);
        current.pop();
        used[column] = false;
      }
    }
    current.push(-1);
    search(row + 1, total + gate);
    current.pop();
  };

  search(0, 0);
  return best;
}

function palmPosition(hand: HandObservation, aspect: number): Vec3 {
  const center = centroid3(
    PALM_LANDMARKS.map((index) => hand.landmarks[index] ?? { x: 0, y: 0, z: 0 }),
  );
  return { x: center.x * aspect, y: center.y, z: 0 };
}

export class HandIdentityTracker {
  private readonly options: IdentityOptions;
  private tracks: Track[] = [];
  private nextId = 1;

  constructor(options: Partial<IdentityOptions> = {}) {
    this.options = { ...DEFAULT_IDENTITY_OPTIONS, ...options };
  }

  reset(): void {
    this.tracks = [];
    this.nextId = 1;
  }

  update(frame: HandFrame): IdentityUpdate {
    const { timestamp } = frame;
    const aspect = frame.imageHeight > 0 ? frame.imageWidth / frame.imageHeight : 1;
    const options = this.options;

    // Drop tracks whose re-acquisition window has passed.
    const expired: number[] = [];
    this.tracks = this.tracks.filter((track) => {
      const keep = track.visible || timestamp - track.lastSeen <= options.lostTimeoutMs;
      if (!keep) {
        expired.push(track.id);
      }
      return keep;
    });

    const observations = frame.hands;
    const positions = observations.map((hand) => palmPosition(hand, aspect));
    const costs = observations.map((hand, row) =>
      this.tracks.map((track) => {
        const dt = timestamp - track.lastSeen;
        // Only extrapolate across short gaps; long gaps make velocity meaningless.
        const lead = Math.min(Math.max(dt, 0), 100);
        const predicted = {
          x: track.hand.position.x + track.velocity.x * lead,
          y: track.hand.position.y + track.velocity.y * lead,
        };
        const position = positions[row]!;
        const distance = Math.hypot(position.x - predicted.x, position.y - predicted.y);
        const labelDisagrees = hand.handedness !== track.hand.handedness;
        return distance + (labelDisagrees ? options.handednessPenalty : 0);
      }),
    );
    const assignment = solveAssignment(costs, options.maxMatchDistance);

    const acquired: number[] = [];
    const reacquired: number[] = [];
    const matched = new Set<Track>();

    observations.forEach((observation, row) => {
      const position = positions[row]!;
      const column = assignment[row] ?? -1;
      const track = column >= 0 ? this.tracks[column] : undefined;
      if (track === undefined) {
        const rightProbability = this.observedRightProbability(observation);
        const created: Track = {
          id: this.nextId,
          hand: {
            id: this.nextId,
            observation,
            handedness: rightProbability >= 0.5 ? 'right' : 'left',
            rightProbability,
            position,
            frames: 1,
            firstSeen: timestamp,
          },
          velocity: { x: 0, y: 0, z: 0 },
          lastSeen: timestamp,
          visible: true,
        };
        this.nextId += 1;
        this.tracks.push(created);
        matched.add(created);
        acquired.push(created.id);
        return;
      }
      if (!track.visible) {
        reacquired.push(track.id);
      }
      const dt = timestamp - track.lastSeen;
      // Velocity is only meaningful between consecutive sightings.
      track.velocity =
        track.visible && dt > 0
          ? {
              x: (position.x - track.hand.position.x) / dt,
              y: (position.y - track.hand.position.y) / dt,
              z: 0,
            }
          : { x: 0, y: 0, z: 0 };
      const memory = options.handednessMemory;
      const rightProbability =
        memory * track.hand.rightProbability +
        (1 - memory) * this.observedRightProbability(observation);
      // Keep the current label unless the evidence clearly crosses over (simple hysteresis).
      const handedness =
        rightProbability > 0.6 ? 'right' : rightProbability < 0.4 ? 'left' : track.hand.handedness;
      track.hand = {
        id: track.id,
        observation,
        handedness,
        rightProbability,
        position,
        frames: track.hand.frames + 1,
        firstSeen: track.hand.firstSeen,
      };
      track.lastSeen = timestamp;
      track.visible = true;
      matched.add(track);
    });

    const lost: number[] = [];
    for (const track of this.tracks) {
      if (!matched.has(track) && track.visible) {
        track.visible = false;
        lost.push(track.id);
      }
    }

    const hands = this.tracks
      .filter((track) => track.visible)
      .map((track) => track.hand)
      .sort((a, b) => a.id - b.id);
    return { hands, acquired, reacquired, lost, expired };
  }

  /** The model's handedness converted to a probability of "right". */
  private observedRightProbability(observation: HandObservation): number {
    const score = Math.min(Math.max(observation.handednessScore, 0), 1);
    return observation.handedness === 'right' ? score : 1 - score;
  }
}
