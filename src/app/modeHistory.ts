import { useEditorStore } from '../state/editorStore';
import { useEngine, useEngineSnapshot } from './engineContext';
import { useSpatialEngine, useSpatialSnapshot } from './spatialContext';

/** Undo, redo and clear for what the current mode edits: the 3D scene or the 2D drawing. */
export interface ModeHistory {
  readonly spatial: boolean;
  readonly strokeCount: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
  readonly undo: () => void;
  readonly redo: () => void;
}

export function useModeHistory(): ModeHistory {
  const spatial = useEditorStore((state) => state.mode === '3d');
  const engine = useEngine();
  const spatialEngine = useSpatialEngine();
  const flat = useEngineSnapshot();
  const space = useSpatialSnapshot();
  const snapshot = spatial ? space : flat;
  return {
    spatial,
    strokeCount: snapshot.strokeCount,
    canUndo: snapshot.canUndo,
    canRedo: snapshot.canRedo,
    undoLabel: snapshot.undoLabel,
    redoLabel: snapshot.redoLabel,
    undo: spatial ? () => spatialEngine.undo() : () => engine.undo(),
    redo: spatial ? () => spatialEngine.redo() : () => engine.redo(),
  };
}
