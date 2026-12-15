import { canvasFrames } from '../../perf/frameMonitor';
import { useEffect, useRef, useState } from 'react';
import { switchDrawingMode } from '../../app/drawingModeActions';
import {
  useSpatialEngine,
  useSpatialRendererFactory,
  useSpatialSnapshot,
} from '../../app/spatialContext';
import { createSpatialHandMenu } from '../../app/spatialHandMenu';
import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { HandInputController, type HandPrompt } from '../../input/handInput';
import { InputLock } from '../../input/inputLock';
import type { MenuState } from '../../input/radialMenu';
import type { Vec2 } from '../../math/vec2';
import { drawHandCursor } from '../../render/handCursorOverlay';
import { observeCanvasSize, type ElementSize } from '../../render/observeCanvasSize';
import {
  spatialHandOptions,
  spatialViewController,
  stopTurntable,
} from '../../spatial/spatialHands';
import { attachSpatialInput } from '../../spatial/spatialInput';
import {
  activeSpatialRenderer,
  screenDiameter,
  spatialCursorAt,
  type SpatialRenderer,
} from '../../spatial/spatialRendering';
import {
  spatialActionFor,
  spatialToolFor,
  toSpatialStyle,
  type SpatialSessionContext,
} from '../../spatial/spatialSessions';
import { spatialStore } from '../../spatial/spatialStore';
import type { SpatialStyle } from '../../spatial/types';
import { selectEffectiveTool, selectToolStyle, useEditorStore } from '../../state/editorStore';
import { createLiveValue, type LiveValue } from '../../state/liveValue';
import { useLiveValue } from '../../hooks/useLiveValue';
import type { HoldKind } from '../../gestures/coordinator';
import type { StrokeStyle } from '../../engine/types';
import { Button } from '../ui/Button';
import { HandPromptCard } from '../canvas/HandPromptCard';
import { RadialMenu } from '../canvas/RadialMenu';

type Hold = { readonly kind: HoldKind; readonly progress: number } | null;

interface HandUi {
  readonly menu: LiveValue<MenuState | null>;
  readonly prompt: LiveValue<HandPrompt | null>;
  readonly hold: LiveValue<Hold>;
}

function createHandUi(): HandUi {
  return {
    menu: createLiveValue<MenuState | null>(null),
    prompt: createLiveValue<HandPrompt | null>(null),
    hold: createLiveValue<Hold>(null),
  };
}

/** The 2D style of the tool acting in 3D (pen or marker), or null for the eraser and hand. */
function drawingStyleNow(): StrokeStyle | null {
  const state = useEditorStore.getState();
  const tool = spatialToolFor(selectEffectiveTool(state));
  return tool === 'pen' || tool === 'marker' ? selectToolStyle(state, tool) : null;
}

function spatialStyleNow(): SpatialStyle | null {
  const style = drawingStyleNow();
  return style === null ? null : toSpatialStyle(style);
}

const actionNow = () => spatialActionFor(selectEffectiveTool(useEditorStore.getState()));

const viewController = spatialViewController(spatialStore);

type Status =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly renderer: SpatialRenderer }
  | { readonly kind: 'failed'; readonly detail: string };

/**
 * The 3D drawing viewport: a Three.js scene (loaded on demand) with an orbiting camera.
 * Strokes are drawn on a plane facing the camera at an adjustable depth; the mouse, a pen and
 * hand gestures all draw, erase and move the camera through the same 3D sessions.
 */
export function SpatialViewport() {
  const engine = useSpatialEngine();
  const factory = useSpatialRendererFactory();
  const tracking = useTrackingSession();
  const handControl = useTrackingState(
    (state) => state.source !== null && state.preferences.gestures.enabled,
  );
  const { strokeCount, isDrawing } = useSpatialSnapshot();
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [handUi] = useState(createHandUi);
  const handsRef = useRef<HandInputController | null>(null);
  const menu = useLiveValue(handUi.menu);
  const prompt = useLiveValue(handUi.prompt);
  const promptHold = useLiveValue(handUi.hold);

  const containerRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const handCanvasRef = useRef<HTMLCanvasElement>(null);

  // The renderer: Three.js is downloaded the first time 3D mode opens.
  useEffect(() => {
    const surface = surfaceRef.current;
    if (surface === null) {
      return;
    }
    // Every renderer gets a canvas of its own: disposing one forces its WebGL context lost, and
    // a lost context stays with the canvas, so a reused canvas would leave the next one blank.
    const canvas = document.createElement('canvas');
    canvas.className = 'absolute inset-0 block h-full w-full';
    surface.append(canvas);
    let disposed = false;
    let renderer: SpatialRenderer | null = null;
    const onContextLost = (event: Event): void => {
      event.preventDefault();
      if (!disposed) {
        setStatus({
          kind: 'failed',
          detail: 'The graphics driver stopped the 3D view (WebGL context lost).',
        });
      }
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    factory({ canvas, engine, store: spatialStore, onFrame: canvasFrames.record }).then(
      (created) => {
        if (disposed) {
          created.dispose();
          return;
        }
        renderer = created;
        activeSpatialRenderer.set(created);
        setStatus({ kind: 'ready', renderer: created });
      },
      (error: unknown) => {
        if (!disposed) {
          setStatus({
            kind: 'failed',
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );
    return () => {
      disposed = true;
      canvas.removeEventListener('webglcontextlost', onContextLost);
      if (renderer !== null) {
        if (activeSpatialRenderer.get() === renderer) {
          activeSpatialRenderer.set(null);
        }
        renderer.dispose();
      }
      canvas.remove();
    };
  }, [engine, factory]);

  const renderer = status.kind === 'ready' ? status.renderer : null;

  // Input, hands, cursor and the turntable, once the renderer is ready.
  useEffect(() => {
    const container = containerRef.current;
    const surface = surfaceRef.current;
    const handCanvas = handCanvasRef.current;
    if (renderer === null || container === null || surface === null) {
      return;
    }
    const sessionContext: SpatialSessionContext = {
      engine,
      view: viewController,
      onStrokeCommitted: (stroke) => {
        useEditorStore.getState().recordColorUse(stroke.color);
      },
    };
    // One device at a time: a pinch never takes over a mouse stroke, nor the reverse.
    const lock = new InputLock();

    let mouse: Vec2 | null = null;
    let handCanvasSize: ElementSize | null = null;
    const hands = new HandInputController({
      ...spatialHandOptions(sessionContext, spatialStore),
      getTool: () => spatialToolFor(selectEffectiveTool(useEditorStore.getState())),
      getStyle: drawingStyleNow,
      getEraserStyle: () => selectToolStyle(useEditorStore.getState(), 'eraser'),
      // The 3D eraser always removes whole strokes.
      getEraserMode: () => 'stroke',
      getViewport: () => spatialStore.getState().viewport,
      getBrushSize: () => drawingStyleNow()?.width ?? null,
      setBrushSize: (size) => {
        useEditorStore.getState().setToolSize(size);
      },
      menu: createSpatialHandMenu(engine, {
        view: spatialStore,
        switchMode: (mode) => {
          switchDrawingMode(mode, tracking);
        },
      }),
      canClear: () => engine.canClear(),
      clear: () => {
        engine.clear();
      },
      setMode: (mode) => {
        tracking.setControlMode(mode);
      },
      lock,
    });
    handsRef.current = hands;

    /** The 3D cursor follows the mouse, or else the hand, on the drawing plane. */
    const updateCursor = (): void => {
      const handCursor = hands.cursor.get();
      const local = mouse ?? (handCursor !== null && !hands.menu.isOpen ? handCursor.local : null);
      const { view, viewport, depth } = spatialStore.getState();
      renderer.setCursor(
        local === null
          ? null
          : spatialCursorAt(view, viewport, depth, local, actionNow(), spatialStyleNow()),
      );
    };

    const drawCursor = (): void => {
      const context = handCanvas?.getContext('2d');
      if (context === null || context === undefined || handCanvasSize === null) {
        return;
      }
      const cursor = hands.cursor.get();
      const style = spatialStyleNow();
      const { view, viewport, depth } = spatialStore.getState();
      const at =
        cursor === null || style === null
          ? null
          : spatialCursorAt(view, viewport, depth, cursor.local, 'draw', style);
      drawHandCursor(context, cursor, {
        width: handCanvasSize.cssWidth,
        height: handCanvasSize.cssHeight,
        pixelRatio: handCanvasSize.devicePixelRatio,
        diameter:
          at === null || style === null ? 0 : screenDiameter(view, viewport, at.point, style.width),
        color: style?.color ?? useEditorStore.getState().color,
        opacity: style?.opacity ?? 1,
      });
    };

    const stopMenu = hands.menu.state.subscribe((state) => {
      handUi.menu.set(state);
      updateCursor();
    });
    const stopPrompt = hands.prompt.subscribe((value) => {
      handUi.prompt.set(value);
    });
    const stopHandCursor = hands.cursor.subscribe(() => {
      drawCursor();
      if (mouse === null) {
        updateCursor();
      }
      const cursor = hands.cursor.get();
      const hold = cursor?.hold;
      const next: Hold =
        hands.prompt.get()?.kind === 'clear' &&
        (hold?.kind === 'confirm' || hold?.kind === 'cancel')
          ? { kind: hold.kind, progress: Math.round(hold.progress * 20) / 20 }
          : null;
      const current = handUi.hold.get();
      if (next?.kind !== current?.kind || next?.progress !== current?.progress) {
        handUi.hold.set(next);
      }
    });
    const stopViewSync = spatialStore.subscribe((state, previous) => {
      if (
        state.view !== previous.view ||
        state.depth !== previous.depth ||
        state.viewport !== previous.viewport ||
        state.showPlane !== previous.showPlane
      ) {
        updateCursor();
        drawCursor();
      }
    });
    const stopEditorSync = useEditorStore.subscribe((state, previous) => {
      if (
        state.tool !== previous.tool ||
        state.panOverride !== previous.panOverride ||
        state.color !== previous.color ||
        state.toolSettings !== previous.toolSettings
      ) {
        updateCursor();
        drawCursor();
      }
    });

    // Escape closes the hand menu or the clear prompt before it reaches the shortcuts.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      if (hands.menu.isOpen) {
        hands.menu.close('cancelled');
      } else if (hands.prompt.get() !== null) {
        hands.cancelPrompt();
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });

    const stopFrames = tracking.frame.subscribe((frame) => {
      const { mirror, gestures } = tracking.store.getState().preferences;
      // Calibration uses the hands for itself: they do not draw meanwhile.
      const calibrating = useEditorStore.getState().openDialog === 'calibration';
      hands.update(calibrating ? null : frame, {
        mirror,
        region: gestures.region,
        twoHandRotation: gestures.twoHandRotation,
      });
    });

    const stopObserving = observeCanvasSize(container, (size) => {
      spatialStore.getState().setViewport({ width: size.cssWidth, height: size.cssHeight });
      renderer.resize(size);
      if (handCanvas !== null) {
        handCanvasSize = size;
        handCanvas.width = Math.round(size.cssWidth * size.devicePixelRatio);
        handCanvas.height = Math.round(size.cssHeight * size.devicePixelRatio);
        drawCursor();
      }
    });

    const detachInput = attachSpatialInput(surface, {
      context: sessionContext,
      getAction: actionNow,
      getStyle: spatialStyleNow,
      onHover: (local) => {
        mouse = local;
        updateCursor();
      },
      onDepthChange: (delta) => {
        const state = spatialStore.getState();
        state.setDepth(state.depth + delta);
      },
      onZoom: (factor) => {
        spatialStore.getState().dollyBy(factor);
      },
      onOrbit: (deltaAzimuth) => {
        spatialStore.getState().orbitBy(deltaAzimuth, 0);
      },
      subscribeDepth: (listener) =>
        spatialStore.subscribe((state, previous) => {
          if (state.depth !== previous.depth) {
            listener();
          }
        }),
      onSessionStart: (action) => {
        if (action === 'draw' || action === 'erase') {
          stopTurntable(spatialStore);
        }
      },
      lock,
    });

    // The turntable advances once per animation frame while it is on.
    let frame = 0;
    let last = 0;
    const tick = (time: number): void => {
      if (last !== 0) {
        spatialStore.getState().advanceTurntable(time - last);
      }
      last = time;
      frame = requestAnimationFrame(tick);
    };
    const syncTurntable = (on: boolean): void => {
      if (on && frame === 0) {
        last = 0;
        frame = requestAnimationFrame(tick);
      } else if (!on && frame !== 0) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    };
    syncTurntable(spatialStore.getState().turntable);
    const stopTurntableSync = spatialStore.subscribe((state, previous) => {
      if (state.turntable !== previous.turntable) {
        syncTurntable(state.turntable);
      }
    });

    return () => {
      syncTurntable(false);
      stopTurntableSync();
      detachInput();
      stopObserving();
      stopFrames();
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      hands.dispose();
      stopMenu();
      stopPrompt();
      stopHandCursor();
      stopViewSync();
      stopEditorSync();
      handsRef.current = null;
      handUi.menu.set(null);
      handUi.prompt.set(null);
      handUi.hold.set(null);
      renderer.setCursor(null);
    };
  }, [engine, renderer, tracking, handUi]);

  return (
    <div
      ref={containerRef}
      data-testid="spatial-viewport"
      className="relative isolate h-full w-full overflow-hidden bg-surface"
    >
      {/* The renderer adds its WebGL canvas here; pointer input is taken on this surface. */}
      <div
        ref={surfaceRef}
        role="img"
        aria-label="3D drawing"
        className="absolute inset-0 touch-none"
      />
      {status.kind === 'loading' && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <p role="status" className="text-[12px] text-ink-3">
            Loading 3D…
          </p>
        </div>
      )}
      {status.kind === 'failed' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-8 text-center">
          <p role="alert" className="max-w-md text-[13px] leading-relaxed text-ink-2">
            3D mode needs WebGL, which this browser or graphics driver does not provide. Your 2D
            drawing and 3D strokes are unaffected.
          </p>
          <p className="max-w-md text-[11px] text-ink-3">{status.detail}</p>
          <Button
            onClick={() => {
              switchDrawingMode('canvas', tracking);
            }}
          >
            Back to Canvas
          </Button>
        </div>
      )}
      {menu !== null && (
        <RadialMenu
          state={menu}
          onChoose={(index) => {
            handsRef.current?.menu.chooseIndex(index);
          }}
          onBack={() => {
            handsRef.current?.menu.back();
          }}
          onDismiss={() => {
            handsRef.current?.menu.close('cancelled');
          }}
        />
      )}
      {prompt !== null && (
        <HandPromptCard
          prompt={prompt}
          hold={promptHold}
          title="Clear the 3D scene?"
          onConfirm={() => {
            handsRef.current?.confirmPrompt();
          }}
          onCancel={() => {
            handsRef.current?.cancelPrompt();
          }}
        />
      )}
      <canvas
        ref={handCanvasRef}
        aria-hidden="true"
        data-testid="hand-cursor-layer"
        className="pointer-events-none absolute inset-0 z-30 block h-full w-full"
      />
      {status.kind === 'ready' &&
        strokeCount === 0 &&
        !isDrawing &&
        menu === null &&
        prompt === null && (
          <div className="pointer-events-none absolute inset-x-0 bottom-6 flex animate-fade-in flex-col items-center gap-1.5">
            <p className="text-[13px] text-ink-3">
              {handControl
                ? 'Pinch in the air to draw on the plane, or drag with the mouse'
                : 'Drag to draw on the plane under the cursor'}
            </p>
            <p className="text-[11px] text-ink-3/70">
              Right-drag to orbit · Middle-drag to pan · Scroll to zoom · Shift + scroll or PgUp /
              PgDn to change depth
            </p>
          </div>
        )}
    </div>
  );
}
