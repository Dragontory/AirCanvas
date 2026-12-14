import { useEffect, useRef, useState } from 'react';
import { useEngine, useEngineSnapshot } from '../../app/engineContext';
import { isApplePlatform } from '../../app/platform';
import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { attachCanvasInput, type PointerHover } from '../../input/canvasInput';
import { HandInputController } from '../../input/handInput';
import { InputLock } from '../../input/inputLock';
import type { ToolSessionContext, ViewController } from '../../input/toolSessions';
import { CanvasRenderer, type ViewSource } from '../../render/canvasRenderer';
import { drawHandCursor } from '../../render/handCursorOverlay';
import { observeCanvasSize, type ElementSize } from '../../render/observeCanvasSize';
import {
  selectCanvasBackground,
  selectEffectiveTool,
  selectStrokeStyle,
  selectToolStyle,
  useEditorStore,
} from '../../state/editorStore';
import { pointerReadout } from '../../state/pointerReadout';
import { isBrushTool, isStyledTool, toolUsesColor, type ToolId } from '../../state/tools';
import { useViewStore, viewStore } from '../../state/viewStore';
import { cx } from '../../utils/cx';

const apple = isApplePlatform();

function isCanvas2DSupported(): boolean {
  return document.createElement('canvas').getContext('2d') !== null;
}

/** Moves the brush outline without a React render; called for every pointer move. */
function positionCursor(cursor: HTMLElement | null, hover: PointerHover | null): void {
  if (cursor === null) {
    return;
  }
  // Touch input has no hover, and a finger hides the cursor anyway.
  const visible = hover !== null && hover.pointerType !== 'touch';
  cursor.dataset.visible = String(visible);
  if (hover !== null) {
    cursor.style.transform = `translate3d(${hover.local.x}px, ${hover.local.y}px, 0) translate(-50%, -50%)`;
  }
}

/** The renderer reads the view straight from the store and redraws only when it changes. */
const viewSource: ViewSource = {
  getView: () => viewStore.getState().transform,
  subscribe: (listener) =>
    viewStore.subscribe((state, previous) => {
      if (state.transform !== previous.transform) {
        listener();
      }
    }),
};

/** Size of the acting tool's brush on screen, and its ink, for the hand cursor. */
function handCursorInk(tool: ToolId) {
  const editor = useEditorStore.getState();
  if (!isStyledTool(tool)) {
    return { diameter: 0, color: editor.color, opacity: 1 };
  }
  const style = selectToolStyle(editor, tool);
  const scale = viewStore.getState().transform.scale;
  return { diameter: style.width * scale, color: style.color, opacity: style.opacity };
}

export function CanvasViewport() {
  const engine = useEngine();
  const tracking = useTrackingSession();
  const handControl = useTrackingState(
    (state) => state.source !== null && state.preferences.gestures.enabled,
  );
  const { strokeCount, isDrawing } = useEngineSnapshot();
  const tool = useEditorStore(selectEffectiveTool);
  const brushSize = useEditorStore((state) =>
    isBrushTool(state.tool) ? state.toolSettings[state.tool].size : 0,
  );
  const transparent = useEditorStore((state) => state.backgroundPreset === 'transparent');
  const scale = useViewStore((state) => state.transform.scale);
  const [supported] = useState(isCanvas2DSupported);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const handCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!supported || container === null || canvas === null) {
      return;
    }
    const handCanvas = handCanvasRef.current;
    const renderer = new CanvasRenderer(canvas, engine, viewSource);
    renderer.setBackground(selectCanvasBackground(useEditorStore.getState()));
    const stopBackgroundSync = useEditorStore.subscribe((state) => {
      renderer.setBackground(selectCanvasBackground(state));
    });
    let handCanvasSize: ElementSize | null = null;
    const view: ViewController = {
      getView: () => viewStore.getState().transform,
      panBy: (dx, dy) => {
        viewStore.getState().panBy(dx, dy);
      },
      zoomBy: (factor, anchor) => {
        viewStore.getState().zoomBy(factor, anchor);
      },
      rotateBy: (delta, anchor) => {
        viewStore.getState().rotateBy(delta, anchor);
      },
    };
    const sessionContext: ToolSessionContext = {
      engine,
      view,
      onStrokeCommitted: (stroke) => {
        if (stroke.brush !== 'eraser') {
          useEditorStore.getState().recordColorUse(stroke.color);
        }
      },
      onMarqueeChange: (rect) => {
        renderer.setMarquee(rect);
      },
    };
    // One device at a time: a pinch never takes over a mouse stroke, nor the reverse.
    const lock = new InputLock();
    const hands = new HandInputController({
      context: sessionContext,
      getTool: () => selectEffectiveTool(useEditorStore.getState()),
      getStyle: () => selectStrokeStyle(useEditorStore.getState()),
      getEraserStyle: () => selectToolStyle(useEditorStore.getState(), 'eraser'),
      getEraserMode: () => useEditorStore.getState().eraserMode,
      getViewport: () => viewStore.getState().viewport,
      lock,
    });

    const drawCursor = (): void => {
      const context = handCanvas?.getContext('2d');
      if (context === null || context === undefined || handCanvasSize === null) {
        return;
      }
      const cursor = hands.cursor.get();
      drawHandCursor(context, cursor, {
        width: handCanvasSize.cssWidth,
        height: handCanvasSize.cssHeight,
        pixelRatio: handCanvasSize.devicePixelRatio,
        ...handCursorInk(cursor?.tool ?? 'pen'),
      });
    };
    const stopCursor = hands.cursor.subscribe(drawCursor);
    const stopViewCursor = viewStore.subscribe((state, previous) => {
      if (state.transform.scale !== previous.transform.scale) {
        drawCursor();
      }
    });
    const stopFrames = tracking.frame.subscribe((frame) => {
      const { mirror, gestures } = tracking.store.getState().preferences;
      hands.update(frame, { mirror, region: gestures.region });
    });

    const stopObserving = observeCanvasSize(container, (size) => {
      viewStore.getState().setViewport({ width: size.cssWidth, height: size.cssHeight });
      renderer.resize(size);
      if (handCanvas !== null) {
        handCanvasSize = size;
        handCanvas.width = Math.round(size.cssWidth * size.devicePixelRatio);
        handCanvas.height = Math.round(size.cssHeight * size.devicePixelRatio);
        drawCursor();
      }
    });
    const detachInput = attachCanvasInput(canvas, {
      engine,
      view,
      // Read imperatively at the start of each interaction so tool changes never re-attach.
      getTool: () => selectEffectiveTool(useEditorStore.getState()),
      getStyle: () => selectStrokeStyle(useEditorStore.getState()),
      getEraserMode: () => useEditorStore.getState().eraserMode,
      ...(sessionContext.onStrokeCommitted === undefined
        ? {}
        : { onStrokeCommitted: sessionContext.onStrokeCommitted }),
      lock,
      onHover: (hover) => {
        positionCursor(cursorRef.current, hover);
        pointerReadout.set(hover === null ? null : hover.world);
      },
      onMarqueeChange: (rect) => {
        renderer.setMarquee(rect);
      },
      onHoverStrokeChange: (id) => {
        renderer.setHoverStroke(id);
      },
    });
    return () => {
      stopFrames();
      hands.dispose();
      stopCursor();
      stopViewCursor();
      detachInput();
      stopObserving();
      stopBackgroundSync();
      renderer.dispose();
      pointerReadout.set(null);
    };
  }, [engine, supported, tracking]);

  if (!supported) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center text-sm text-ink-2">
        This browser does not support the Canvas 2D API, which AirCanvas needs to draw.
      </div>
    );
  }

  // The brush outline shows the stroke's true on-screen size: world width × zoom.
  const cursorDiameter = Math.max(brushSize * scale, 2);

  return (
    <div
      ref={containerRef}
      data-tool={tool}
      className={cx(
        'canvas-viewport relative h-full w-full overflow-hidden',
        transparent ? 'checkerboard' : 'bg-surface',
      )}
    >
      <canvas
        ref={canvasRef}
        aria-label="Drawing canvas"
        className="absolute inset-0 block h-full w-full touch-none"
      />
      <canvas
        ref={handCanvasRef}
        aria-hidden="true"
        data-testid="hand-cursor-layer"
        className="pointer-events-none absolute inset-0 block h-full w-full"
      />
      {isBrushTool(tool) && (
        <div
          ref={cursorRef}
          className="brush-cursor"
          data-tool={tool}
          data-visible="false"
          style={{ width: cursorDiameter, height: cursorDiameter }}
          aria-hidden="true"
        />
      )}
      {strokeCount === 0 && !isDrawing && toolUsesColor(tool) && (
        <div className="pointer-events-none absolute inset-0 flex animate-fade-in flex-col items-center justify-center gap-1.5">
          <p className="text-[13px] text-ink-3">
            {handControl
              ? 'Pinch in the air to draw, or use your mouse, pen, or touch'
              : 'Draw with your mouse, pen, or touch'}
          </p>
          <p className="text-[11px] text-ink-3/70">
            Scroll to pan · {apple ? '⌘' : 'Ctrl'} + scroll to zoom · {apple ? '⌥' : 'Alt'} + scroll
            to rotate
          </p>
        </div>
      )}
    </div>
  );
}
