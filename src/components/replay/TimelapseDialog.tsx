import { useEffect, useRef, useState } from 'react';
import { downloadBlob } from '../../project/download';
import { projectFileName } from '../../project/projectFormat';
import type { CanvasBackground } from '../../render/background';
import { formatReplayTime, type ReplayScript } from '../../replay/replayScript';
import {
  recordTimelapse,
  TimelapseCancelled,
  timelapseFormat,
  timelapseSpeed,
  type TimelapseSize,
} from '../../replay/timelapse';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';

const LENGTHS = [
  { value: '15', label: '15 s' },
  { value: '30', label: '30 s' },
  { value: '60', label: '1 min' },
] as const;
type LengthOption = (typeof LENGTHS)[number]['value'];

const SIZES: readonly { value: TimelapseSize; label: string }[] = [
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
];

interface TimelapseDialogProps {
  readonly script: ReplayScript;
  readonly background: CanvasBackground;
  readonly showCursor: boolean;
  readonly name: string;
  readonly onClose: () => void;
}

/**
 * Records the replay as a video with the browser's `MediaRecorder` and downloads it. Recording
 * runs in real time (a 30 s video takes 30 s), with progress and Cancel.
 */
export function TimelapseDialog({
  script,
  background,
  showCursor,
  name,
  onClose,
}: TimelapseDialogProps) {
  const [format] = useState(timelapseFormat);
  const [lengthOption, setLengthOption] = useState<LengthOption>('30');
  const [size, setSize] = useState<TimelapseSize>('720p');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Closing the dialog (or the replay) stops a recording in progress.
  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  // Never longer than the replay at 1×: short drawings make short videos.
  const length = Math.min(Number(lengthOption) * 1000, script.duration);
  const speed = timelapseSpeed(script.duration, length);
  const fileName = projectFileName(`${name} (timelapse)`, format?.extension ?? '.webm');
  const recording = progress !== null;

  const record = async () => {
    if (format === null) {
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setProgress(0);
    try {
      const blob = await recordTimelapse({
        script,
        background,
        size,
        length,
        showCursor,
        format,
        signal: controller.signal,
        onProgress: setProgress,
      });
      downloadBlob(blob, fileName);
      onClose();
    } catch (recordError) {
      if (!(recordError instanceof TimelapseCancelled)) {
        setError(recordError instanceof Error ? recordError.message : String(recordError));
      }
      setProgress(null);
    } finally {
      abortRef.current = null;
    }
  };

  const close = () => {
    abortRef.current?.abort();
    onClose();
  };

  return (
    <Modal titleId="timelapse-title" onClose={close} className="w-[420px] p-5">
      <h2 id="timelapse-title" className="text-[15px] font-semibold text-ink">
        Export timelapse video
      </h2>
      {format === null ? (
        <p className="mt-3 text-[13px] leading-relaxed text-ink-2">
          This browser cannot record video from a canvas (it lacks <code>MediaRecorder</code> or
          canvas capture). Try a current version of Chrome, Edge or Firefox.
        </p>
      ) : (
        <>
          <p className="mt-1 text-[12px] leading-snug text-ink-3">
            Recorded in this browser as {format.label}. Recording takes as long as the video.
          </p>
          <div className="mt-4 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3">
            <span className="text-xs text-ink-2">Length</span>
            <SegmentedControl
              label="Video length"
              options={LENGTHS}
              value={lengthOption}
              onChange={setLengthOption}
            />
            <span className="text-xs text-ink-2">Size</span>
            <SegmentedControl label="Video size" options={SIZES} value={size} onChange={setSize} />
          </div>
          <p className="mt-3 text-[12px] text-ink-3">
            {formatReplayTime(length)} video of a {formatReplayTime(script.duration)} replay
            {speed > 1 ? ` (${speed.toFixed(speed < 10 ? 1 : 0)}× speed)` : ''}. Saved as{' '}
            <span className="text-ink-2">{fileName}</span>.
          </p>
          {recording && (
            <div className="mt-4">
              <div
                role="progressbar"
                aria-label="Recording"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress * 100)}
                className="h-1.5 overflow-hidden rounded-full bg-raised"
              >
                <div
                  className="h-full bg-accent transition-[width] duration-200"
                  style={{ width: `${progress * 100}%` }}
                />
              </div>
              <p className="mt-1.5 text-[12px] text-ink-3">
                Recording… {Math.round(progress * 100)}%
              </p>
            </div>
          )}
        </>
      )}
      {error !== null && (
        <p role="alert" className="mt-3 text-[12px] text-danger">
          Recording failed: {error}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={close}>{recording ? 'Cancel' : 'Close'}</Button>
        {format !== null && (
          <Button variant="primary" disabled={recording} onClick={() => void record()}>
            Record video
          </Button>
        )}
      </div>
    </Modal>
  );
}
