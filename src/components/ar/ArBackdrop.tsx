import { useEffect, useRef } from 'react';
import { arScreenRect, type ScreenRect } from '../../ar/arFrame';
import { registerArVideo, useArStore } from '../../ar/arStore';
import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { drawHandOverlay } from '../../render/handOverlay';
import { useEditorStore } from '../../state/editorStore';
import { useViewStore } from '../../state/viewStore';
import { cx } from '../../utils/cx';
import { previewAspect } from '../tracking/previewGeometry';

/** Positions an element over the camera image's rectangle on screen. */
function rectStyle(rect: ScreenRect) {
  return { left: rect.x, top: rect.y, width: rect.width, height: rect.height };
}

function LiveVideo({
  stream,
  mirror,
  hidden,
}: {
  stream: MediaStream;
  mirror: boolean;
  hidden: boolean;
}) {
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
    const unregister = registerArVideo(video);
    return () => {
      unregister();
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
      data-testid="ar-video"
      className={cx(
        'absolute inset-0 size-full object-contain',
        mirror && '-scale-x-100',
        hidden && 'invisible',
      )}
    />
  );
}

function FrozenImage({ still, mirror }: { still: HTMLCanvasElement; mirror: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (canvas === null || context === null || context === undefined) {
      return;
    }
    canvas.width = still.width;
    canvas.height = still.height;
    context.drawImage(still, 0, 0);
  }, [still]);
  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="Frozen camera image"
      className={cx('absolute inset-0 size-full object-contain', mirror && '-scale-x-100')}
    />
  );
}

/** The tracked hand skeleton over the camera image (drawn on each analysed frame). */
function Skeleton({ rect, mirror }: { rect: ScreenRect; mirror: boolean }) {
  const session = useTrackingSession();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { width, height } = rect;
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (canvas === null || context === null || context === undefined) {
      return;
    }
    const pixelRatio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(width * pixelRatio));
    canvas.height = Math.max(1, Math.round(height * pixelRatio));
    let handle: number | null = null;
    const draw = (): void => {
      handle = null;
      drawHandOverlay(context, session.frame.get(), {
        width,
        height,
        pixelRatio,
        mirror,
        showLandmarkIds: false,
        showCursorTrails: false,
        region: null,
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
  }, [session, width, height, mirror]);
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="ar-skeleton"
      className="absolute"
      style={rectStyle(rect)}
    />
  );
}

/**
 * AR mode's backdrop, behind the transparent drawing canvas: the camera image shown whole,
 * mirrored like the preview, at the chosen opacity over black; or the frozen still; and
 * optionally the hand skeleton. The ink above is anchored to this rectangle on screen.
 */
export function ArBackdrop() {
  const mode = useEditorStore((state) => state.mode);
  return mode === 'ar' ? <ArBackdropContent /> : null;
}

function ArBackdropContent() {
  const stream = useTrackingState((state) => state.stream);
  const mirror = useTrackingState((state) => state.preferences.mirror);
  const aspect = useTrackingState(previewAspect);
  const viewport = useViewStore((state) => state.viewport);
  const opacity = useEditorStore((state) => state.arVideoOpacity);
  const showSkeleton = useEditorStore((state) => state.arShowSkeleton);
  const frozen = useArStore((state) => state.frozen);
  const rect = arScreenRect(viewport, aspect);

  return (
    <div
      data-testid="ar-backdrop"
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-black"
    >
      <div className="absolute" style={{ ...rectStyle(rect), opacity }}>
        {stream !== null && <LiveVideo stream={stream} mirror={mirror} hidden={frozen !== null} />}
        {frozen !== null && <FrozenImage still={frozen} mirror={mirror} />}
      </div>
      {showSkeleton && <Skeleton rect={rect} mirror={mirror} />}
    </div>
  );
}
