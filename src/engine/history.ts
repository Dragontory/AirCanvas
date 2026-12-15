import type { DrawingDocument } from './document';

/**
 * An undoable edit (the Command pattern). `apply` and `revert` must be exact inverses when run
 * against the document state the command was created for; `CommandHistory` guarantees commands
 * are only ever reverted in reverse order of application, so that precondition always holds.
 */
export interface Command<D = DrawingDocument> {
  /** Short human-readable description, e.g. for "Undo Add stroke" tooltips. */
  readonly label: string;
  apply(document: D): void;
  revert(document: D): void;
  /**
   * Absorbs `next`, which has just been applied after this command, so both undo as one step
   * (for example a layer-opacity slider dragged through many values). Returns false to keep
   * them separate. After merging, `revert` must undo both and `apply` must redo both.
   */
  merge?(next: Command<D>): boolean;
}

export const DEFAULT_HISTORY_LIMIT = 500;

/** How a command is being run. */
export type HistoryStepKind = 'do' | 'undo' | 'redo';

/**
 * Told around every command the history runs, so document changes can be attributed to it (the
 * edit timeline records "Undo Draw stroke" rather than a bare removal).
 */
export interface HistoryRunObserver {
  begin(kind: HistoryStepKind, label: string): void;
  end(): void;
}

/**
 * Linear undo/redo history.
 *
 * Executing a new command discards the redo stack (the classic linear-history model). Commands
 * hold references to immutable strokes rather than copies, so a deep history is cheap: memory is
 * dominated by strokes that exist in the document anyway. Generic over the document, so the 3D
 * scene (`src/spatial/`) uses the same history with its own document and commands.
 */
export class CommandHistory<D = DrawingDocument> {
  private readonly undoStack: Command<D>[] = [];
  private readonly redoStack: Command<D>[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly document: D;
  private readonly limit: number;
  private observer: HistoryRunObserver | null = null;

  constructor(document: D, limit: number = DEFAULT_HISTORY_LIMIT) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError('History limit must be a positive integer');
    }
    this.document = document;
    this.limit = limit;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoLabel(): string | null {
    return this.undoStack.at(-1)?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.redoStack.at(-1)?.label ?? null;
  }

  get undoDepth(): number {
    return this.undoStack.length;
  }

  /** Installs (or removes, with null) the observer told about every command run. */
  setRunObserver(observer: HistoryRunObserver | null): void {
    this.observer = observer;
  }

  execute(command: Command<D>): void {
    this.run('do', command, () => {
      command.apply(this.document);
    });
    const top = this.undoStack.at(-1);
    if (this.redoStack.length === 0 && top?.merge?.(command) === true) {
      this.notify();
      return;
    }
    this.undoStack.push(command);
    if (this.undoStack.length > this.limit) {
      // The oldest edit becomes permanent; its effect remains in the document.
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
    this.notify();
  }

  undo(): Command<D> | null {
    const command = this.undoStack.pop();
    if (command === undefined) {
      return null;
    }
    this.run('undo', command, () => {
      command.revert(this.document);
    });
    this.redoStack.push(command);
    this.notify();
    return command;
  }

  redo(): Command<D> | null {
    const command = this.redoStack.pop();
    if (command === undefined) {
      return null;
    }
    this.run('redo', command, () => {
      command.apply(this.document);
    });
    this.undoStack.push(command);
    this.notify();
    return command;
  }

  /** Forgets all history without touching the document (e.g. after loading a project). */
  reset(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.notify();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private run(kind: HistoryStepKind, command: Command<D>, action: () => void): void {
    const observer = this.observer;
    if (observer === null) {
      action();
      return;
    }
    observer.begin(kind, command.label);
    try {
      action();
    } finally {
      observer.end();
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
