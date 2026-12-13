import type { HandAnalysis } from '../../hands/handModel';
import type { Percentiles } from '../../tracking/handTrackingSession';

export function formatMs(value: number): string {
  return value >= 100 ? `${Math.round(value)} ms` : `${value.toFixed(1)} ms`;
}

export function formatPercentiles(value: Percentiles | null): string {
  return value === null ? '—' : `${formatMs(value.p50)} · p95 ${formatMs(value.p95)}`;
}

export function formatFps(value: number): string {
  return value > 0 ? `${value.toFixed(value >= 10 ? 0 : 1)} fps` : '—';
}

export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Palm orientation in words: |cos| above 0.35 is roughly within 70° of facing/away. */
export function palmOrientation(analysis: HandAnalysis): string {
  if (analysis.palmFacing > 0.35) {
    return 'Palm to camera';
  }
  if (analysis.palmFacing < -0.35) {
    return 'Back to camera';
  }
  return 'Side-on';
}

export function handednessLabel(handedness: 'left' | 'right'): string {
  return handedness === 'left' ? 'Left' : 'Right';
}
