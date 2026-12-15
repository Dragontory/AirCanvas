import { ArrowLeft, Film, Pause, Play, SkipBack } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useEngine } from '../../app/engineContext';
import { useLiveValue } from '../../hooks/useLiveValue';
import { isEditableTarget } from '../../hooks/useKeyboardShortcuts';
import { observeCanvasSize } from '../../render/observeCanvasSize';
import { ReplayPlayer } from '../../replay/replayPlayer';
import { buildReplayScript, formatReplayTime, REPLAY_SPEEDS } from '../../replay/replayScript';
import { ReplaySurface } from '../../replay/replaySurface';
import { selectCanvasBackground, useEditorStore } from '../../state/editorStore';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';
import { TimelapseDialog } from './TimelapseDialog';

type SpeedLabel = `${(typeof REPLAY_SPEEDS)[number]}`;
/** Arrow keys move this far (ms of replay time). */
const SEEK_STEP_MS = 5000;
/** Scrubber resolution (ms). Its maximum is rounded up to a whole step so the end is reachable. */
const SCRUB_STEP_MS = 100;

/**
 * Replay of the open drawing, shown in place of the workspace. It plays the drawing's edit
 * timeline on a separate engine (see `src/replay/`), so nothing it does can change the drawing.
 */
export function ReplayView() {
  const engine = useEngine();
  const closeDialog = useEditorStore((state) => state.closeDialog);
  const drawingName = useEditorStore((state) => state.drawingName);
  // The drawing's background as on the canvas (AR's camera backdrop is not part of a replay).
  const backgroundPreset = useEditorStore((state) => state.backgroundPreset);
  const customBackground = useEditorStore((state) => state.customBackground);
  const background = useMemo(
    () =>
      selectCanvasBackground({ backgroundPreset, customBackground, grid: 'none', mode: 'canvas' }),
    [backgroundPreset, customBackground],
  );
  // The timeline as it is when the replay opens; later edits are not possible meanwhile.
  const [timeline] = useState(() => engine.timeline.timeline);
  const [skipIdle, setSkipIdle] = useState(true);
  const [showCursor, setShowCursor] = useState(true);
  const [speed, setSpeed] = useState<number>(1);
  const [playing, setPlaying] = useState(true);
  const [exporting, setExporting] = useState(false);

  const script = useMemo(() => buildReplayScript(timeline, { skipIdle }), [timeline, skipIdle]);
  const [player, setPlayer] = useState(() => new ReplayPlayer(script));
  const frame = useLiveValue(player.frame);
  const empty = script.steps.length === 0;

  // A new script (skip idle toggled) keeps the position as a fraction of the replay.
  const previousScript = useRef(script);
  useEffect(() => {
    if (previousScript.current === script) {
      return;
    }
    const fraction = player.time / Math.max(1, player.duration);
    previousScript.current = script;
    const next = new ReplayPlayer(script);
    next.seek(fraction * next.duration);
    setPlayer(next);
  }, [script, player]);

  // Playback clock.
  useEffect(() => {
    if (!playing || empty || exporting) {
      return;
    }
    if (player.time >= player.duration) {
      player.seek(0);
    }
    let last = performance.now();
    let frameId = requestAnimationFrame(function tick(now) {
      const next = player.time + (now - last) * speed;
      last = now;
      player.seek(next);
      if (next >= player.duration) {
        setPlaying(false);
        return;
      }
      frameId = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(frameId);
    };
  }, [playing, player, speed, empty, exporting]);

  const togglePlaying = () => {
    setPlaying((value) => !value);
  };
  const restart = () => {
    player.seek(0);
    setPlaying(true);
  };

  // Keyboard: the editor's shortcuts are off while a dialog (this view) is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || exporting || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDialog();
        return;
      }
      if (isEditableTarget(event.target)) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const onControl = (target?.closest('button, input, [role="switch"]') ?? null) !== null;
      switch (event.key) {
        case ' ':
          if (onControl) {
            return; // Space activates the focused control
          }
          event.preventDefault();
          setPlaying((value) => !value);
          break;
        case 'ArrowLeft':
        case 'ArrowRight':
          if (target instanceof HTMLInputElement) {
            return; // the scrubber handles its own arrows
          }
          event.preventDefault();
          player.seek(player.time + (event.key === 'ArrowLeft' ? -SEEK_STEP_MS : SEEK_STEP_MS));
          break;
        case 'Home':
          event.preventDefault();
          player.seek(0);
          break;
        case 'End':
          event.preventDefault();
          player.seek(player.duration);
          setPlaying(false);
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [closeDialog, exporting, player]);

  const percent = Math.round((frame.time / Math.max(1, player.duration)) * 100);
  const timeText = `${formatReplayTime(frame.time)} / ${formatReplayTime(player.duration)}`;

  return (
    <section aria-label="Replay" className="flex h-full flex-col bg-app">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
        <IconButton icon={ArrowLeft} label="Close replay" shortcut="Esc" onClick={closeDialog} />
        <h1 className="text-[13px] font-semibold text-ink">Replay</h1>
        <span className="truncate text-[13px] text-ink-2">{drawingName}</span>
        {script.reconstructedStrokes > 0 && (
          <span className="truncate text-[11px] text-ink-3">
            {script.reconstructedStrokes === script.steps.length
              ? 'Saved before edit history was kept: strokes appear in the order they were drawn, without erasing, undo or layer changes.'
              : `The first ${script.reconstructedStrokes} strokes were saved before edit history was kept and appear in drawing order.`}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            disabled={empty}
            onClick={() => {
              setPlaying(false);
              setExporting(true);
            }}
          >
            <Film className="size-4" aria-hidden="true" />
            Export video…
          </Button>
        </div>
      </header>

      <ReplayStage
        player={player}
        background={background}
        showCursor={showCursor}
        caption={frame.caption}
        empty={empty}
      />

      <footer
        role="toolbar"
        aria-label="Playback"
        className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-panel px-3 py-2"
      >
        <div className="flex items-center gap-1">
          <IconButton icon={SkipBack} label="Restart" shortcut="Home" onClick={restart} />
          <IconButton
            icon={playing ? Pause : Play}
            label={playing ? 'Pause' : 'Play'}
            shortcut="Space"
            disabled={empty}
            onClick={togglePlaying}
          />
        </div>
        <span className="w-24 text-xs tabular-nums text-ink-2">{timeText}</span>
        <input
          type="range"
          className="slider min-w-40 flex-1"
          aria-label="Replay position"
          aria-valuetext={`${formatReplayTime(frame.time)} of ${formatReplayTime(player.duration)} (${percent}%)`}
          min={0}
          max={Math.ceil(player.duration / SCRUB_STEP_MS) * SCRUB_STEP_MS}
          step={SCRUB_STEP_MS}
          value={Math.round(frame.time)}
          disabled={empty}
          style={{ ['--fill' as string]: `${percent}%` }}
          onChange={(event) => {
            player.seek(Number(event.target.value));
          }}
        />
        <span className="w-10 text-right text-xs tabular-nums text-ink-3" aria-hidden="true">
          {percent}%
        </span>
        <div className="w-64 shrink-0">
          <SegmentedControl<SpeedLabel>
            label="Playback speed"
            options={REPLAY_SPEEDS.map((value) => ({ value: `${value}`, label: `${value}×` }))}
            value={`${speed}` as SpeedLabel}
            onChange={(value) => {
              setSpeed(Number(value));
            }}
          />
        </div>
        <div className="flex items-center gap-4">
          <div className="w-36">
            <Switch label="Skip idle time" checked={skipIdle} onChange={setSkipIdle} />
          </div>
          <div className="w-32">
            <Switch label="Show cursor" checked={showCursor} onChange={setShowCursor} />
          </div>
        </div>
      </footer>

      {exporting && (
        <TimelapseDialog
          script={script}
          background={background}
          showCursor={showCursor}
          name={drawingName}
          onClose={() => {
            setExporting(false);
          }}
        />
      )}
    </section>
  );
}

interface ReplayStageProps {
  readonly player: ReplayPlayer;
  readonly background: ReturnType<typeof selectCanvasBackground>;
  readonly showCursor: boolean;
  readonly caption: string | null;
  readonly empty: boolean;
}

function ReplayStage({ player, background, showCursor, caption, empty }: ReplayStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<ReplaySurface | null>(null);
  const captionId = useId();
  const options = useMemo(
    () => ({ background: { color: background.color, grid: 'none' as const }, showCursor }),
    [background.color, showCursor],
  );
  const optionsRef = useRef(options);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) {
      return;
    }
    // A fresh canvas per player: the renderer owns its backing store and caches.
    const canvas = document.createElement('canvas');
    canvas.className = 'absolute inset-0 block h-full w-full';
    canvas.setAttribute('aria-hidden', 'true');
    container.prepend(canvas);
    const surface = new ReplaySurface(canvas, player, optionsRef.current);
    surfaceRef.current = surface;
    const stopObserving = observeCanvasSize(container, (size) => {
      surface.resize(size);
    });
    player.seek(player.time);
    return () => {
      stopObserving();
      surface.dispose();
      surfaceRef.current = null;
      canvas.remove();
    };
  }, [player]);

  useEffect(() => {
    optionsRef.current = options;
    surfaceRef.current?.setOptions(options);
  }, [options]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label="Replay of the drawing"
      aria-describedby={captionId}
      className={`relative min-h-0 flex-1 overflow-hidden ${background.color === null ? 'checkerboard' : ''}`}
    >
      {empty && (
        <p className="absolute inset-0 grid place-items-center text-sm text-ink-3">
          Nothing to replay yet. Draw something, then come back.
        </p>
      )}
      <p
        id={captionId}
        aria-live="polite"
        className={`pointer-events-none absolute bottom-4 left-4 rounded-full bg-black/70 px-3 py-1.5 text-xs text-white transition-opacity ${caption === null ? 'opacity-0' : 'opacity-100'}`}
      >
        {caption ?? ''}
      </p>
    </div>
  );
}
