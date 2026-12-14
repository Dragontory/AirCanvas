import type { DrawingDocument } from './document';

/**
 * An undoable edit (the Command pattern). `apply` and `revert` must be exact inverses when run
 * against the document state the command was created for; `CommandHistory` guarantees commands
 * are only ever reverted in reverse order of application, so that precondition always holds.
 */
export interface Command {
  /** Short human-readable description, e.g. for "Undo Add stroke" tooltips. */
  readonly label: string;
  apply(document: DrawingDocument): void;
  revert(document: DrawingDocument): void;
  /**
   * Absorbs `next`, which has just been applied after this command, so both undo as one step
   * (for example a layer-opacity slider dragged through many values). Returns false to keep
   * them separate. After merging, `revert` must undo both and `apply` must redo both.
   */
  merge?(next: Command): boolean;
}

export const DEFAULT_HISTORY_LIMIT = 500;

/**
 * Linear undo/redo history.
 *
 * Executing a new command discards the redo stack (the classic linear-history model). Commands
 * hold references to immutable strokes rather than copies, so a deep history is cheap: memory is
 * dominated by strokes that exist in the document anyway.
 */
export class CommandHistory {
  private readonly undoStack: Command[] = [];
  private readonly redoStack: Command[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly document: DrawingDocument;
  private readonly limit: number;

  constructor(document: DrawingDocument, limit: number = DEFAULT_HISTORY_LIMIT) {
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

  execute(command: Command): void {
    command.apply(this.document);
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

  undo(): Command | null {
    const command = this.undoStack.pop();
    if (command === undefined) {
      return null;
    }
    command.revert(this.document);
    this.redoStack.push(command);
    this.notify();
    return command;
  }

  redo(): Command | null {
    const command = this.redoStack.pop();
    if (command === undefined) {
      return null;
    }
    command.apply(this.document);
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

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
