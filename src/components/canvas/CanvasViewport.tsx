import { useEffect, useRef, useState } from 'react';
import { useEngine, useEngineSnapshot } from '../../app/engineContext';
import { BRUSH_PRESETS } from '../../engine/brushes';
import { attachPointerDrawing, type PointerHover } from '../../input/pointerDrawing';
import { CanvasRenderer } from '../../render/canvasRenderer';
import { observeCanvasSize } from '../../render/observeCanvasSize';
import { selectStrokeStyle, useEditorStore } from '../../state/editorStore';
import { pointerReadout } from '../../state/pointerReadout';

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

export function CanvasViewport() {
  const engine = useEngine();
  const { strokeCount, isDrawing } = useEngineSnapshot();
  const tool = useEditorStore((state) => state.tool);
  const brushSize = useEditorStore((state) => state.brushSettings[state.tool].size);
  const [supported] = useState(isCanvas2DSupported);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!supported || container === null || canvas === null) {
      return;
    }
    const renderer = new CanvasRenderer(canvas, engine);
    const stopObserving = observeCanvasSize(container, (size) => {
      renderer.resize(size);
    });
    const detachPointer = attachPointerDrawing(canvas, {
      engine,
      // Read imperatively at stroke start so tool changes never re-attach listeners.
      getStyle: () => selectStrokeStyle(useEditorStore.getState()),
      onStrokeCommitted: (stroke) => {
        if (BRUSH_PRESETS[stroke.brush].paintsColor) {
          useEditorStore.getState().recordColorUse(stroke.color);
        }
      },
      onHover: (hover) => {
        positionCursor(cursorRef.current, hover);
        pointerReadout.set(hover === null ? null : hover.world);
      },
    });
    return () => {
      detachPointer();
      stopObserving();
      renderer.dispose();
      pointerReadout.set(null);
    };
  }, [engine, supported]);

  if (!supported) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center text-sm text-ink-2">
        This browser does not support the Canvas 2D API, which AirCanvas needs to draw.
      </div>
    );
  }

  return (
    <div ref={containerRef} className="canvas-surface relative h-full w-full overflow-hidden">
      <canvas
        ref={canvasRef}
        aria-label="Drawing canvas"
        className="absolute inset-0 block h-full w-full cursor-none touch-none"
      />
      <div
        ref={cursorRef}
        className="brush-cursor"
        data-tool={tool}
        data-visible="false"
        style={{ width: brushSize, height: brushSize }}
        aria-hidden="true"
      />
      {strokeCount === 0 && !isDrawing && (
        <div className="pointer-events-none absolute inset-0 flex animate-fade-in items-center justify-center">
          <p className="text-[13px] text-ink-3">Draw with your mouse, pen, or touch</p>
        </div>
      )}
    </div>
  );
}
