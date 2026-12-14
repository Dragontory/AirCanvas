import { Camera, Pause, Play, Snowflake } from 'lucide-react';
import { useState } from 'react';
import { arStore, canFreezeArVideo, useArStore } from '../../ar/arStore';
import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { useEditorStore } from '../../state/editorStore';
import { Kbd } from '../ui/Kbd';

/**
 * AR mode's on-canvas status: what the backdrop shows (live camera, frozen still), with
 * Freeze/Resume; or, when there is no camera image, why and how to start the camera.
 */
export function ArStatus() {
  const mode = useEditorStore((state) => state.mode);
  return mode === 'ar' ? <ArStatusContent /> : null;
}

function ArStatusContent() {
  const session = useTrackingSession();
  const source = useTrackingState((state) => state.source);
  const status = useTrackingState((state) => state.camera.status);
  const error = useTrackingState((state) => state.camera.error);
  const frozen = useArStore((state) => state.frozen !== null);
  const [notReady, setNotReady] = useState(false);

  if (source === 'playback' && !frozen) {
    return (
      <div className="pointer-events-none absolute top-3 left-3 z-20">
        <p role="status" className="rounded-full bg-black/70 px-3 py-1.5 text-[12px] text-white/85">
          Playing a recording: there is no camera image to show
        </p>
      </div>
    );
  }

  if (source !== 'camera' && !frozen) {
    const starting = status === 'starting';
    return (
      <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-6">
        <section
          aria-labelledby="ar-camera-title"
          className="pointer-events-auto w-[320px] rounded-xl border border-line-strong bg-panel/95 p-4 text-center shadow-2xl shadow-black/40"
        >
          <Camera size={20} aria-hidden="true" className="mx-auto text-accent-strong" />
          <h2 id="ar-camera-title" className="mt-2 text-[14px] font-semibold text-ink">
            {starting ? 'Starting the camera…' : (error?.title ?? 'The camera is off')}
          </h2>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
            {error?.message ??
              'AR mode draws over your camera image. The image stays on this device.'}
          </p>
          {!starting && (
            <button
              type="button"
              onClick={() => {
                void session.startCamera();
              }}
              className="mt-3 h-8 rounded-lg bg-accent px-3 text-[12px] font-medium text-app hover:bg-accent-strong"
            >
              {error === null ? 'Start camera' : 'Try again'}
            </button>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute top-3 left-3 z-20">
      <div
        role="status"
        aria-label={frozen ? 'Camera image frozen' : 'Live camera image'}
        className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/10 bg-black/70 py-1 pr-1 pl-3 text-[12px] text-white/90 shadow-lg shadow-black/40"
      >
        {frozen ? (
          <Snowflake size={13} aria-hidden="true" className="text-accent-strong" />
        ) : (
          <span aria-hidden="true" className="size-2 rounded-full bg-danger" />
        )}
        <span>{frozen ? 'Frozen' : notReady ? 'Waiting for the camera…' : 'Live'}</span>
        <button
          type="button"
          onClick={() => {
            if (!frozen && !canFreezeArVideo()) {
              setNotReady(true);
              return;
            }
            setNotReady(false);
            arStore.getState().toggleFreeze();
          }}
          className="flex h-6 items-center gap-1.5 rounded-full bg-white/10 px-2.5 font-medium hover:bg-white/20"
        >
          {frozen ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
          {frozen ? 'Resume' : 'Freeze'}
          <Kbd className="h-4 border-white/20 bg-transparent text-white/70">Shift F</Kbd>
        </button>
      </div>
    </div>
  );
}
