import { ChevronDown, ChevronUp, GripHorizontal, MoveDiagonal, X } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useSampled, useTrackingSession, useTrackingState } from '../../app/trackingContext';
import {
  regionRect,
  type NormalizedRect,
  type RegionSettings,
} from '../../gestures/interactionRegion';
import { drawHandOverlay } from '../../render/handOverlay';
import { viewStore } from '../../state/viewStore';
import type { AnalyzedFrame } from '../../tracking/handTrackingSession';
import { cx } from '../../utils/cx';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { formatFps } from './format';
import {
  clampGeometry,
  HEADER_HEIGHT,
  KEY_STEP,
  MARGIN,
  previewAspect,
  type Geometry,
  type Size,
} from './previewGeometry';

function useElementSize(): [RefObject<HTMLDivElement | null>, Size] {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect !== undefined) {
        setSize({ width: rect.width, height: rect.height });
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [ref, size];
}

/** The interaction region for the current canvas size, while hand control is on. */
function interactionRegionOf(frame: AnalyzedFrame, region: RegionSettings): NormalizedRect | null {
  if (frame.control === null || frame.imageHeight <= 0) {
    return null;
  }
  const { viewport } = viewStore.getState();
  return regionRect(
    region,
    frame.imageWidth / frame.imageHeight,
    viewport.height > 0 ? viewport.width / viewport.height : 0,
  );
}

/** Draws the skeleton overlay whenever a new analysed frame arrives (coalesced to rAF). */
function HandOverlayCanvas({ size, mirror }: { size: Size; mirror: boolean }) {
  const session = useTrackingSession();
  const showLandmarks = useTrackingState((state) => state.preferences.showLandmarks);
  const showLandmarkIds = useTrackingState((state) => state.preferences.showLandmarkIds);
  const showCursorTrails = useTrackingState((state) => state.preferences.showCursorTrails);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (canvas === null || context === null || context === undefined) {
      return;
    }
    const pixelRatio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(size.width * pixelRatio));
    canvas.height = Math.max(1, Math.round(size.height * pixelRatio));
    let handle: number | null = null;
    const draw = () => {
      handle = null;
      const frame = session.frame.get();
      drawHandOverlay(context, frame, {
        width: size.width,
        height: size.height,
        pixelRatio,
        mirror,
        showLandmarks,
        showLandmarkIds,
        showCursorTrails,
        region:
          frame === null
            ? null
            : interactionRegionOf(frame, session.store.getState().preferences.gestures.region),
      });
    };
    draw();
    const unsubscribe = session.frame.subscribe(() => {
      handle ??= requestAnimationFrame(draw);
    });
    return () => {
      unsubscribe();
      if (handle !== null) {
        cancelAnimationFrame(handle);
      }
    };
  }, [session, size.width, size.height, mirror, showLandmarks, showLandmarkIds, showCursorTrails]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full"
    />
  );
}

export function CameraVideo({ stream, mirror }: { stream: MediaStream; mirror: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (video === null) {
      return;
    }
    video.srcObject = stream;
    void video.play().catch(() => {
      // Muted autoplay is permitted; failures mean the stream ended (reported elsewhere).
    });
    return () => {
      video.srcObject = null;
    };
  }, [stream]);
  return (
    <video
      ref={videoRef}
      muted
      playsInline
      autoPlay
      aria-label="Live camera image"
      className={cx('absolute inset-0 size-full object-cover', mirror && '-scale-x-100')}
    />
  );
}

function StatusMessage({
  title,
  message,
  action,
  onAction,
  tone = 'neutral',
}: {
  title: string;
  message?: string;
  action?: string;
  onAction?: () => void;
  tone?: 'neutral' | 'error';
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-app/85 p-4 text-center"
    >
      <p
        className={cx(
          'text-[13px] font-medium',
          tone === 'error' ? 'text-danger-strong' : 'text-ink',
        )}
      >
        {title}
      </p>
      {message !== undefined && <p className="max-w-[300px] text-xs text-ink-2">{message}</p>}
      {action !== undefined && onAction !== undefined && (
        <Button variant="secondary" className="mt-1.5 h-7 px-3 text-xs" onClick={onAction}>
          {action}
        </Button>
      )}
    </div>
  );
}

/** Live readout in the title bar (so it never covers the image): hands and tracking rate. */
function PreviewHud() {
  const session = useTrackingSession();
  const source = useTrackingState((state) => state.source);
  const trackerReady = useTrackingState((state) => state.tracker.status === 'ready');
  const summary = useSampled(() => {
    const hands = session.frame.get()?.hands.length ?? 0;
    const rate = source === 'camera' ? ` · ${formatFps(session.metrics().trackingFps)}` : '';
    return `${hands === 0 ? 'No hands' : `${hands} hand${hands === 1 ? '' : 's'}`}${rate}`;
  }, 250);
  if (source === null || (source === 'camera' && !trackerReady)) {
    return null;
  }
  return <span className="shrink-0 text-[11px] text-ink-3 tabular-nums">{summary}</span>;
}

function PreviewBody({ size }: { size: Size }) {
  const session = useTrackingSession();
  const camera = useTrackingState((state) => state.camera);
  const stream = useTrackingState((state) => state.stream);
  const tracker = useTrackingState((state) => state.tracker);
  const source = useTrackingState((state) => state.source);
  const mirror = useTrackingState((state) => state.preferences.mirror);

  const live = source === 'camera' && stream !== null;
  let message: ReactNode = null;
  if (source === 'playback') {
    message = null;
  } else if (camera.status === 'starting') {
    message = (
      <StatusMessage title="Waiting for the camera…" message="Allow access if the browser asks." />
    );
  } else if (camera.status === 'error' && camera.error !== null) {
    message = (
      <StatusMessage
        tone="error"
        title={camera.error.title}
        message={camera.error.message}
        action="Try again"
        onAction={() => void session.startCamera()}
      />
    );
  } else if (camera.status === 'off') {
    message = (
      <StatusMessage
        title="Camera is off"
        message="Frames are processed on this device and never uploaded."
        action="Start camera"
        onAction={() => void session.startCamera()}
      />
    );
  } else if (tracker.status === 'error') {
    message = (
      <StatusMessage
        tone="error"
        title="Hand tracking is unavailable"
        message={tracker.error ?? undefined}
        action="Retry"
        onAction={() => {
          session.retryTracker();
        }}
      />
    );
  }

  return (
    <div className="relative overflow-hidden bg-black" style={{ height: size.height }}>
      {live && <CameraVideo stream={stream} mirror={mirror} />}
      {(live || source === 'playback') && <HandOverlayCanvas size={size} mirror={mirror} />}
      {live && tracker.status === 'loading' && (
        <span
          role="status"
          className="absolute top-1.5 left-1/2 -translate-x-1/2 rounded bg-app/80 px-2 py-0.5 text-[11px] whitespace-nowrap text-ink-2"
        >
          {tracker.loadingStage === 'runtime'
            ? 'Starting the tracker…'
            : 'Loading hand-tracking model…'}
        </span>
      )}
      {message}
    </div>
  );
}

/**
 * Floating camera preview over the canvas. Drag it by its title bar (or focus the grip and use
 * the arrow keys), resize it from its lower-left corner, minimise it to its title bar, or hide it.
 * Hiding the preview does not stop tracking: the tracker reads frames from its own hidden video.
 */
export function CameraPreview() {
  const session = useTrackingSession();
  const visible = useTrackingState((state) => state.previewVisible);
  const source = useTrackingState((state) => state.source);
  const cameraStatus = useTrackingState((state) => state.camera.status);
  const playbackName = useTrackingState((state) => state.playback?.name ?? null);
  const aspect = useTrackingState(previewAspect);
  const [containerRef, container] = useElementSize();
  const [geometry, setGeometry] = useState<Geometry>({
    right: MARGIN,
    top: MARGIN,
    width: 320,
    minimized: false,
  });
  const drag = useRef<{ x: number; y: number; start: Geometry; mode: 'move' | 'resize' } | null>(
    null,
  );

  const placed = container.width > 0 ? clampGeometry(geometry, container, aspect) : geometry;
  const bodySize = { width: placed.width, height: placed.width / aspect };

  const update = (next: Geometry) => {
    setGeometry(container.width > 0 ? clampGeometry(next, container, aspect) : next);
  };

  const beginDrag = (event: ReactPointerEvent<HTMLElement>, mode: 'move' | 'resize') => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, start: placed, mode };
  };
  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (current === null) {
      return;
    }
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    update(
      current.mode === 'move'
        ? { ...current.start, right: current.start.right - dx, top: current.start.top + dy }
        : { ...current.start, width: current.start.width - dx },
    );
  };
  const endDrag = () => {
    drag.current = null;
  };

  const moveWithKeys = (event: ReactKeyboardEvent) => {
    const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (move !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      update({ ...placed, right: placed.right + move[0], top: placed.top + move[1] });
    }
  };
  const resizeWithKeys = (event: ReactKeyboardEvent) => {
    const grow = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    const shrink = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    if (grow || shrink) {
      event.preventDefault();
      event.stopPropagation();
      update({ ...placed, width: placed.width + (grow ? KEY_STEP : -KEY_STEP) });
    }
  };

  const title =
    source === 'playback'
      ? `Playback · ${playbackName ?? ''}`
      : cameraStatus === 'live'
        ? 'Camera'
        : 'Camera preview';

  return (
    <div ref={containerRef} className="pointer-events-none absolute inset-0 z-20">
      {visible && (
        <section
          aria-label="Camera preview"
          className="pointer-events-auto absolute flex flex-col overflow-hidden rounded-xl border border-line-strong bg-panel shadow-xl shadow-black/50"
          style={{ right: placed.right, top: placed.top, width: placed.width }}
        >
          <header
            className="flex shrink-0 cursor-grab items-center gap-1 border-b border-line pr-1 pl-1 active:cursor-grabbing"
            style={{ height: HEADER_HEIGHT }}
            onPointerDown={(event) => {
              if ((event.target as HTMLElement).closest('button:not([data-grip])') === null) {
                beginDrag(event, 'move');
              }
            }}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <button
              type="button"
              data-grip
              aria-label="Move camera preview"
              onKeyDown={moveWithKeys}
              className="flex size-6 cursor-grab items-center justify-center rounded-md text-ink-3 hover:text-ink-2"
            >
              <GripHorizontal size={14} aria-hidden="true" />
            </button>
            <span
              aria-hidden="true"
              className={cx(
                'size-1.5 shrink-0 rounded-full',
                source === 'playback'
                  ? 'bg-accent'
                  : cameraStatus === 'live'
                    ? 'bg-emerald-400'
                    : cameraStatus === 'error'
                      ? 'bg-danger'
                      : 'bg-ink-3',
              )}
            />
            <h2 className="min-w-0 flex-1 truncate pl-1 text-xs font-medium text-ink-2">{title}</h2>
            <PreviewHud />
            <IconButton
              icon={placed.minimized ? ChevronDown : ChevronUp}
              size="xs"
              label={placed.minimized ? 'Expand camera preview' : 'Minimize camera preview'}
              tooltipSide="bottom"
              onClick={() => {
                update({ ...placed, minimized: !placed.minimized });
              }}
            />
            <IconButton
              icon={X}
              size="xs"
              label="Hide camera preview"
              tooltipSide="bottom-end"
              onClick={() => {
                session.setPreviewVisible(false);
              }}
            />
          </header>
          {!placed.minimized && (
            <>
              <PreviewBody size={bodySize} />
              <button
                type="button"
                aria-label="Resize camera preview"
                onKeyDown={resizeWithKeys}
                onPointerDown={(event) => {
                  beginDrag(event, 'resize');
                }}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                className="absolute bottom-0 left-0 flex size-5 cursor-nesw-resize items-center justify-center rounded-tr-md bg-app/60 text-ink-3 hover:text-ink"
              >
                <MoveDiagonal size={11} aria-hidden="true" className="-scale-x-100" />
              </button>
            </>
          )}
        </section>
      )}
    </div>
  );
}
