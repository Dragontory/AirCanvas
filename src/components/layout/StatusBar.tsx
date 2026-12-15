import { Minus, Plus, RotateCcw, Scan } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useEngine, useEngineSnapshot } from '../../app/engineContext';
import { useSpatialEngine, useSpatialSnapshot } from '../../app/spatialContext';
import { formatDepth } from '../../spatial/drawingPlane';
import { clampSpatialWidth, SPATIAL_UNITS_PER_SIZE } from '../../spatial/types';
import { viewLabel } from '../../spatial/orbitView';
import { spatialStore, useSpatialStore } from '../../spatial/spatialStore';
import { isApplePlatform } from '../../app/platform';
import { shortcutLabel } from '../../app/shortcuts';
import { useSampled, useTrackingSession, useTrackingState } from '../../app/trackingContext';
import {
  GESTURE_LABELS,
  INTERACTION_STATE_LABELS,
  type InteractionState,
} from '../../gestures/gestures';
import type { Vec2 } from '../../math/vec2';
import { useEditorStore } from '../../state/editorStore';
import { pointerReadout } from '../../state/pointerReadout';
import { isStyledTool, TOOL_LABELS, toolUsesColor } from '../../state/tools';
import { useViewStore, viewStore, ZOOM_STEP } from '../../state/viewStore';
import { rotationInDegrees } from '../../view/viewTransform';
import { TOOL_ICONS } from '../toolIcons';
import { formatFps } from '../tracking/format';
import { IconButton } from '../ui/IconButton';
import { Tooltip } from '../ui/Tooltip';

const apple = isApplePlatform();

function formatPointer(position: Vec2 | null): string {
  return position === null
    ? 'x —  y —'
    : `x ${Math.round(position.x)}  y ${Math.round(position.y)}`;
}

/** Live pointer coordinates, written straight to the DOM to avoid a React render per move. */
function PointerReadout() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    const write = (position: Vec2 | null): void => {
      element.textContent = formatPointer(position);
    };
    write(pointerReadout.get());
    return pointerReadout.subscribe(write);
  }, []);
  return <span ref={ref} className="min-w-[96px] text-right whitespace-pre" />;
}

function plural(count: number, noun: string): string {
  return `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;
}

function Separator() {
  return <span className="h-3 w-px bg-line" aria-hidden="true" />;
}

function ToolSummary() {
  const tool = useEditorStore((state) => state.tool);
  const color = useEditorStore((state) => state.color);
  const settings = useEditorStore((state) =>
    isStyledTool(state.tool) ? state.toolSettings[state.tool] : null,
  );
  const spatial = useEditorStore((state) => state.mode === '3d');
  const ToolIcon = TOOL_ICONS[tool];
  return (
    <>
      <span className="flex items-center gap-1.5 text-ink-2">
        <ToolIcon size={12} strokeWidth={2} aria-hidden="true" />
        {TOOL_LABELS[tool]}
      </span>
      {/* The 3D eraser removes whole strokes: it has no size or strength. */}
      {settings !== null && !(spatial && tool === 'eraser') && (
        <>
          <span>
            {spatial
              ? `⌀ ${clampSpatialWidth(settings.size * SPATIAL_UNITS_PER_SIZE).toFixed(3)} units`
              : `${settings.size} px`}
          </span>
          <span>{Math.round(settings.opacity * 100)}%</span>
        </>
      )}
      {toolUsesColor(tool) && (
        <span className="flex items-center gap-1.5">
          <span
            className="size-2.5 rounded-full ring-1 ring-white/20"
            style={{ backgroundColor: color }}
            aria-hidden="true"
          />
          {color.toUpperCase()}
        </span>
      )}
    </>
  );
}

/** Camera and tracking state; opens the hand-tracking panel. */
/** The hand-control state and the gesture behind it, while hand control is running. */
/** What the gesture states mean in 3D, where they differ from the 2D canvas. */
const SPATIAL_STATE_LABELS: Partial<Record<InteractionState, string>> = {
  panning: 'Orbiting',
  adjusting: 'Drawing depth',
};

function GestureStatus() {
  const session = useTrackingSession();
  const spatial = useEditorStore((state) => state.mode === '3d');
  const text = useSampled(() => {
    const control = session.frame.get()?.control ?? null;
    if (control === null) {
      return null;
    }
    const state =
      (spatial ? SPATIAL_STATE_LABELS[control.state] : undefined) ??
      INTERACTION_STATE_LABELS[control.state];
    return control.gesture === null || control.gesture === 'none'
      ? state
      : `${state} · ${GESTURE_LABELS[control.gesture]}`;
  }, 100);
  if (text === null) {
    return null;
  }
  return (
    <>
      <span aria-label={`Gesture: ${text}`} className="text-ink-2">
        {text}
      </span>
      <Separator />
    </>
  );
}

function TrackingStatus() {
  const session = useTrackingSession();
  const showTab = useEditorStore((state) => state.showSidePanelTab);
  const camera = useTrackingState((state) => state.camera.status);
  const tracker = useTrackingState((state) => state.tracker.status);
  const source = useTrackingState((state) => state.source);
  const live = useSampled(() => {
    const hands = session.frame.get()?.hands.length ?? 0;
    return `${hands} hand${hands === 1 ? '' : 's'}`;
  }, 250);
  const rate = useSampled(() => formatFps(session.metrics().trackingFps), 500);

  let text: string;
  let tone: 'off' | 'busy' | 'live' | 'error' = 'off';
  if (source === 'playback') {
    text = `Playback · ${live}`;
    tone = 'live';
  } else if (camera === 'live') {
    if (tracker === 'ready') {
      text = `Tracking · ${live} · ${rate}`;
      tone = 'live';
    } else if (tracker === 'error') {
      text = 'Tracker unavailable';
      tone = 'error';
    } else {
      text = 'Loading tracker…';
      tone = 'busy';
    }
  } else if (camera === 'starting') {
    text = 'Camera starting…';
    tone = 'busy';
  } else if (camera === 'error') {
    text = 'Camera error';
    tone = 'error';
  } else {
    text = 'Camera off';
  }

  return (
    <button
      type="button"
      aria-label={`Hand tracking: ${text}. Open the hand tracking panel`}
      onClick={() => {
        showTab('tracking');
      }}
      className="flex h-6 items-center gap-1.5 rounded-md px-1.5 text-ink-3 transition-colors hover:bg-hover hover:text-ink-2"
    >
      <span
        aria-hidden="true"
        className={
          tone === 'live'
            ? 'size-1.5 rounded-full bg-emerald-400'
            : tone === 'error'
              ? 'size-1.5 rounded-full bg-danger'
              : tone === 'busy'
                ? 'size-1.5 animate-pulse rounded-full bg-accent'
                : 'size-1.5 rounded-full bg-ink-3'
        }
      />
      {text}
    </button>
  );
}

/** Zoom and rotation readouts with their controls; AR mode fixes the view instead. */
function ViewControls() {
  const locked = useViewStore((state) => state.lock !== null);
  return locked ? (
    <span className="px-1 text-ink-3">View fixed to the camera image</span>
  ) : (
    <CanvasViewControls />
  );
}

function CanvasViewControls() {
  const engine = useEngine();
  const scale = useViewStore((state) => state.transform.scale);
  const degrees = useViewStore((state) => rotationInDegrees(state.transform));
  const percent = Math.round(scale * 100);
  const view = viewStore.getState();

  return (
    <div className="flex items-center gap-0.5">
      {degrees !== 0 && (
        <Tooltip label="Reset rotation" side="top">
          <button
            type="button"
            aria-label={`Rotation ${degrees}°, reset rotation`}
            onClick={view.resetRotation}
            className="mr-1 flex h-6 items-center gap-1 rounded-md px-1.5 text-ink-2 transition-colors hover:bg-hover hover:text-ink"
          >
            <RotateCcw size={12} strokeWidth={2} aria-hidden="true" />
            {degrees}°
          </button>
        </Tooltip>
      )}
      <IconButton
        icon={Minus}
        size="xs"
        label="Zoom out"
        shortcut={shortcutLabel('zoom-out', apple)}
        tooltipSide="top"
        onClick={() => {
          view.zoomBy(1 / ZOOM_STEP);
        }}
      />
      <Tooltip label="Reset zoom to 100%" side="top">
        <button
          type="button"
          aria-label={`Zoom ${percent}%, reset zoom to 100%`}
          onClick={() => {
            view.zoomTo(1);
          }}
          className="h-6 min-w-[46px] rounded-md px-1 text-center text-ink-2 transition-colors hover:bg-hover hover:text-ink"
        >
          {percent}%
        </button>
      </Tooltip>
      <IconButton
        icon={Plus}
        size="xs"
        label="Zoom in"
        shortcut={shortcutLabel('zoom-in', apple)}
        tooltipSide="top"
        onClick={() => {
          view.zoomBy(ZOOM_STEP);
        }}
      />
      <IconButton
        icon={Scan}
        size="xs"
        label="Zoom to fit"
        shortcut={shortcutLabel('fit-view', apple)}
        tooltipSide="top-end"
        onClick={() => {
          view.fitTo(engine.visibleBounds());
        }}
      />
    </div>
  );
}

/** Depth, the named view and the camera buttons of 3D mode. */
function SpatialViewControls() {
  const spatial = useSpatialEngine();
  const depth = useSpatialStore((state) => state.depth);
  const label = useSpatialStore((state) => viewLabel(state.view));
  const view = spatialStore.getState();
  return (
    <div className="flex items-center gap-0.5">
      <IconButton
        icon={Minus}
        size="xs"
        label="Bring the drawing plane nearer"
        shortcut={shortcutLabel('depth-nearer', apple)}
        tooltipSide="top"
        onClick={() => {
          view.stepDepth(-1);
        }}
      />
      <Tooltip label="Reset depth to 0" side="top">
        <button
          type="button"
          aria-label={`Depth ${formatDepth(depth)}, reset depth`}
          onClick={() => {
            view.setDepth(0);
          }}
          className="h-6 min-w-[78px] rounded-md px-1 text-center text-ink-2 transition-colors hover:bg-hover hover:text-ink"
        >
          Depth {formatDepth(depth)}
        </button>
      </Tooltip>
      <IconButton
        icon={Plus}
        size="xs"
        label="Move the drawing plane farther away"
        shortcut={shortcutLabel('depth-farther', apple)}
        tooltipSide="top"
        onClick={() => {
          view.stepDepth(1);
        }}
      />
      <span className="mx-1.5 h-3 w-px bg-line" aria-hidden="true" />
      <span className="min-w-[78px] px-1 text-center text-ink-2">{label}</span>
      <IconButton
        icon={RotateCcw}
        size="xs"
        label="Reset view"
        shortcut={shortcutLabel('reset-view', apple)}
        tooltipSide="top"
        onClick={() => {
          view.resetView();
        }}
      />
      <IconButton
        icon={Scan}
        size="xs"
        label="Zoom to fit"
        shortcut={shortcutLabel('fit-view', apple)}
        tooltipSide="top-end"
        onClick={() => {
          view.fitTo(spatial.bounds());
        }}
      />
    </div>
  );
}

export function StatusBar() {
  const spatialMode = useEditorStore((state) => state.mode === '3d');
  // One landmark in every mode; only its contents change.
  return (
    <footer
      aria-label="Status"
      className="flex h-7 shrink-0 items-center gap-4 border-t border-line bg-panel px-3 text-[11px] text-ink-3 tabular-nums"
    >
      <ToolSummary />
      <Separator />
      {spatialMode ? <SpatialCounts /> : <CanvasCounts />}
      <div className="flex-1" />
      <GestureStatus />
      <TrackingStatus />
      <Separator />
      {spatialMode ? (
        <SpatialViewControls />
      ) : (
        <>
          <PointerReadout />
          <Separator />
          <ViewControls />
        </>
      )}
    </footer>
  );
}

function SpatialCounts() {
  const { strokeCount, pointCount } = useSpatialSnapshot();
  return (
    <>
      <span>{plural(strokeCount, '3D stroke')}</span>
      <span>{plural(pointCount, 'point')}</span>
    </>
  );
}

function CanvasCounts() {
  const { strokeCount, pointCount, selectionCount } = useEngineSnapshot();
  return (
    <>
      <span>{plural(strokeCount, 'stroke')}</span>
      <span>{plural(pointCount, 'point')}</span>
      {selectionCount > 0 && <span className="text-accent-strong">{selectionCount} selected</span>}
    </>
  );
}
