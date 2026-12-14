import { Circle, FileUp, Square } from 'lucide-react';
import { useRef, useState } from 'react';
import { useSampled, useTrackingSession, useTrackingState } from '../../app/trackingContext';
import {
  parseLandmarkRecording,
  recordingFileName,
  RecordingFormatError,
  serializeRecording,
} from '../../hands/recording';
import { downloadText } from '../../utils/download';
import { InspectorSection } from '../inspector/InspectorSection';
import { Button } from '../ui/Button';
import { formatSeconds } from './format';

/** A full-length (18,000-frame) two-hand recording is about 40 MB of JSON (measured ~2.2 KB per
 * frame); files far beyond that are refused before reading. */
const MAX_FILE_BYTES = 50 * 1024 * 1024;

function RecordingProgress() {
  const session = useTrackingSession();
  const progress = useSampled(() => {
    const metrics = session.metrics();
    return `${metrics.recordedFrames.toLocaleString()} frames · ${formatSeconds(metrics.recordingMs)}${metrics.recordingFull ? ' · limit reached' : ''}`;
  }, 250);
  return (
    <p role="status" className="mt-2 flex items-center gap-1.5 text-xs text-ink-2 tabular-nums">
      <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-danger" />
      Recording · {progress}
    </p>
  );
}

export function RecordingSection() {
  const session = useTrackingSession();
  const source = useTrackingState((state) => state.source);
  const recording = useTrackingState((state) => state.recording);
  const playback = useTrackingState((state) => state.playback);
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const stopAndSave = () => {
    const result = session.stopRecording();
    if (result !== null && result.frames.length > 0) {
      downloadText(recordingFileName(new Date(result.createdAt)), serializeRecording(result));
    }
  };

  const openFile = async (file: File) => {
    setError(null);
    if (file.size > MAX_FILE_BYTES) {
      setError('That file is too large to be a landmark recording.');
      return;
    }
    try {
      const parsed = parseLandmarkRecording(await file.text());
      if (parsed.frames.length === 0) {
        setError('That recording has no frames.');
        return;
      }
      session.playRecording(parsed, file.name);
    } catch (caught) {
      setError(
        caught instanceof RecordingFormatError
          ? `Could not open the recording: ${caught.message}.`
          : 'Could not read the file.',
      );
    }
  };

  return (
    <InspectorSection title="Recording">
      <p className="mb-2.5 text-[11px] leading-snug text-ink-3">
        Saves landmark coordinates as JSON, never images. Recordings replay here and serve as test
        fixtures.
      </p>
      {recording ? (
        <Button variant="danger" className="w-full" onClick={stopAndSave}>
          <Square size={13} aria-hidden="true" />
          Stop and save
        </Button>
      ) : (
        <Button
          className="w-full"
          disabled={source !== 'camera'}
          onClick={() => {
            session.startRecording();
          }}
        >
          <Circle size={13} aria-hidden="true" className="text-danger" />
          Record landmarks
        </Button>
      )}
      {recording && <RecordingProgress />}
      {!recording && source !== 'camera' && source !== 'playback' && (
        <p className="mt-1.5 text-[11px] text-ink-3">Start the camera to record.</p>
      )}

      <div className="mt-3 border-t border-line pt-3">
        {playback === null ? (
          <Button
            className="w-full"
            disabled={recording}
            onClick={() => {
              fileInput.current?.click();
            }}
          >
            <FileUp size={14} aria-hidden="true" />
            Play a recording…
          </Button>
        ) : (
          <div className="text-xs">
            <p className="truncate text-ink-2" title={playback.name}>
              Playing {playback.name}
            </p>
            <p className="text-[11px] text-ink-3 tabular-nums">
              {playback.frames.toLocaleString()} frames · {formatSeconds(playback.durationMs)} ·
              looping
            </p>
            <Button
              className="mt-2 w-full"
              onClick={() => {
                session.stopPlayback();
              }}
            >
              <Square size={13} aria-hidden="true" />
              Stop playback
            </Button>
          </div>
        )}
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          aria-label="Recording file"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file !== undefined) {
              void openFile(file);
            }
          }}
        />
        {error !== null && (
          <p role="alert" className="mt-2 text-[11px] text-danger-strong">
            {error}
          </p>
        )}
      </div>
    </InspectorSection>
  );
}
