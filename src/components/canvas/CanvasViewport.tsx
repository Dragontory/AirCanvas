import { canvasFrames } from '../../perf/frameMonitor';
import { useEffect, useRef, useState } from 'react';
import { useEngine, useEngineSnapshot } from '../../app/engineContext';
import { switchDrawingMode } from '../../app/drawingModeActions';
import { createHandMenu } from '../../app/handMenu';
import { isApplePlatform } from '../../app/platform';
import { useTrackingSession, useTrackingState } from '../../app/trackingContext';
import { attachCanvasInput, type PointerHover } from '../../input/canvasInput';
import type { HoldKind } from '../../gestures/coordinator';
import { HandInputController, type HandPrompt } from '../../input/handInput';
import type { MenuState } from '../../input/radialMenu';
import { ShapeSuggestions, type ShapeSuggestion } from '../../recognition/shapeSuggestions';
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
import { createLiveValue, type LiveValue } from '../../state/liveValue';
import { useViewStore, viewStore } from '../../state/viewStore';
import { isKeyForFocusedControl } from '../../hooks/useKeyboardShortcuts';
import { useLiveValue } from '../../hooks/useLiveValue';
import { cx } from '../../utils/cx';
import { arScreenRect } from '../../ar/arFrame';
import { ArBackdrop } from '../ar/ArBackdrop';
import { ArStatus } from '../ar/ArStatus';
import { previewAspect } from '../tracking/previewGeometry';
import { LayerBlockNotice } from './LayerBlockNotice';
import { HandPromptCard } from './HandPromptCard';
import { RadialMenu } from './RadialMenu';
import { ShapeSuggestionChip } from './ShapeSuggestionChip';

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

type Hold = { readonly kind: HoldKind; readonly progress: number } | null;

/** What the hand controller shows as React UI (menu and prompt), bridged out of the effect. */
interface HandUi {
  readonly menu: LiveValue<MenuState | null>;
  readonly prompt: LiveValue<HandPrompt | null>;
  /** A confirm/cancel hold while the prompt is open (quantised, so it renders sparingly). */
  readonly hold: LiveValue<Hold>;
  /** A recognised shape on offer for the stroke just drawn. */
  readonly suggestion: LiveValue<ShapeSuggestion | null>;
}

function createHandUi(): HandUi {
  return {
    menu: createLiveValue<MenuState | null>(null),
    prompt: createLiveValue<HandPrompt | null>(null),
    hold: createLiveValue<Hold>(null),
    suggestion: createLiveValue<ShapeSuggestion | null>(null),
  };
}

/** Whether Enter should go to a dialog or the focused control rather than the canvas. */
function isKeyForControl(event: KeyboardEvent): boolean {
  return useEditorStore.getState().openDialog !== null || isKeyForFocusedControl(event.target);
}

function brushSizeNow(): number | null {
  const { tool, toolSettings } = useEditorStore.getState();
  return isStyledTool(tool) ? toolSettings[tool].size : null;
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
  const ar = useEditorStore((state) => state.mode === 'ar');
  const scale = useViewStore((state) => state.transform.scale);
  const [supported] = useState(isCanvas2DSupported);
  const [handUi] = useState(createHandUi);
  const handsRef = useRef<HandInputController | null>(null);
  const suggestionsRef = useRef<ShapeSuggestions | null>(null);
  const menu = useLiveValue(handUi.menu);
  const prompt = useLiveValue(handUi.prompt);
  const promptHold = useLiveValue(handUi.hold);
  const suggestion = useLiveValue(handUi.suggestion);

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
    const renderer = new CanvasRenderer(canvas, engine, viewSource, {
      onFrame: canvasFrames.record,
    });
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
    const suggestions = new ShapeSuggestions({
      engine,
      getSettings: () => {
        const { smartShapes, shapeSensitivity } = useEditorStore.getState();
        return { enabled: smartShapes, sensitivity: shapeSensitivity };
      },
      getView: () => viewStore.getState().transform,
    });
    suggestionsRef.current = suggestions;
    const detachSuggestions = suggestions.attach();
    const stopSmartShapes = useEditorStore.subscribe((state, previous) => {
      if (state.smartShapes !== previous.smartShapes && !state.smartShapes) {
        suggestions.dismiss();
      }
    });
    const stopSuggestion = suggestions.current.subscribe((value) => {
      handUi.suggestion.set(value);
      tracking.setAcceptGesture(value !== null);
      renderer.setShapePreview(
        value === null
          ? null
          : {
              shape: value.recognition.shape,
              color: value.stroke.color,
              width: value.stroke.width,
            },
      );
    });
    const sessionContext: ToolSessionContext = {
      engine,
      view,
      onStrokeCommitted: (stroke) => {
        if (stroke.brush !== 'eraser') {
          useEditorStore.getState().recordColorUse(stroke.color);
        }
        suggestions.offer(stroke);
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
      setView: (transform) => {
        // AR mode fixes the view: two-handed pan and zoom do nothing there.
        if (viewStore.getState().lock === null) {
          viewStore.getState().setTransform(transform);
        }
      },
      getBrushSize: brushSizeNow,
      setBrushSize: (size) => {
        useEditorStore.getState().setToolSize(size);
      },
      menu: createHandMenu(engine, {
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
      onAccept: () => {
        suggestions.accept();
      },
      lock,
    });
    handsRef.current = hands;
    const stopMenu = hands.menu.state.subscribe((state) => {
      handUi.menu.set(state);
    });
    const stopPrompt = hands.prompt.subscribe((value) => {
      handUi.prompt.set(value);
    });
    const stopHold = hands.cursor.subscribe((cursor) => {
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
    // Escape closes the menu, the prompt or a shape suggestion before it reaches the editor's
    // shortcuts; Enter accepts the suggestion.
    const onKeyDown = (event: KeyboardEvent): void => {
      const modified = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
      if (event.key === 'Enter') {
        if (modified || suggestions.current.get() === null || isKeyForControl(event)) {
          return;
        }
        suggestions.accept();
      } else if (event.key !== 'Escape') {
        return;
      } else if (hands.menu.isOpen) {
        hands.menu.close('cancelled');
      } else if (hands.prompt.get() !== null) {
        hands.cancelPrompt();
      } else if (
        suggestions.current.get() !== null &&
        useEditorStore.getState().openDialog === null
      ) {
        suggestions.dismiss();
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });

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
      const trackingState = tracking.store.getState();
      const { mirror, gestures } = trackingState.preferences;
      // Calibration uses the hands for itself: they do not draw meanwhile.
      const calibrating = useEditorStore.getState().openDialog === 'calibration';
      hands.update(calibrating ? null : frame, {
        mirror,
        region: gestures.region,
        twoHandRotation: gestures.twoHandRotation,
        ...(useEditorStore.getState().mode === 'ar'
          ? { imageRect: arScreenRect(viewStore.getState().viewport, previewAspect(trackingState)) }
          : {}),
      });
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
      stopSuggestion();
      stopSmartShapes();
      detachSuggestions();
      suggestionsRef.current = null;
      handUi.suggestion.set(null);
      tracking.setAcceptGesture(false);
      stopFrames();
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      hands.dispose();
      stopMenu();
      stopPrompt();
      stopHold();
      handsRef.current = null;
      handUi.menu.set(null);
      handUi.prompt.set(null);
      handUi.hold.set(null);
      stopCursor();
      stopViewCursor();
      detachInput();
      stopObserving();
      stopBackgroundSync();
      renderer.dispose();
      pointerReadout.set(null);
    };
  }, [engine, supported, tracking, handUi]);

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
        'canvas-viewport relative isolate h-full w-full overflow-hidden',
        ar ? 'bg-black' : transparent ? 'checkerboard' : 'bg-surface',
      )}
    >
      <ArBackdrop />
      <canvas
        ref={canvasRef}
        aria-label="Drawing canvas"
        className="absolute inset-0 block h-full w-full touch-none"
      />
      <LayerBlockNotice />
      <ArStatus />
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
          onConfirm={() => {
            handsRef.current?.confirmPrompt();
          }}
          onCancel={() => {
            handsRef.current?.cancelPrompt();
          }}
        />
      )}
      {suggestion !== null && menu === null && prompt === null && (
        <ShapeSuggestionChip
          suggestion={suggestion}
          handControl={handControl}
          onAccept={() => {
            suggestionsRef.current?.accept();
          }}
          onDismiss={() => {
            suggestionsRef.current?.dismiss();
          }}
        />
      )}
      <canvas
        ref={handCanvasRef}
        aria-hidden="true"
        data-testid="hand-cursor-layer"
        className="pointer-events-none absolute inset-0 z-30 block h-full w-full"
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
      {strokeCount === 0 &&
        !ar &&
        !isDrawing &&
        toolUsesColor(tool) &&
        menu === null &&
        prompt === null && (
          <div className="pointer-events-none absolute inset-0 flex animate-fade-in flex-col items-center justify-center gap-1.5">
            <p className="text-[13px] text-ink-3">
              {handControl
                ? 'Pinch in the air to draw, or use your mouse, pen, or touch'
                : 'Draw with your mouse, pen, or touch'}
            </p>
            <p className="text-[11px] text-ink-3/70">
              Scroll to pan · {apple ? '⌘' : 'Ctrl'} + scroll to zoom · {apple ? '⌥' : 'Alt'} +
              scroll to rotate
            </p>
          </div>
        )}
    </div>
  );
}
