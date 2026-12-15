import type { ProjectFile } from './projectFormat';

/** What the recent-projects list shows, stored separately so listing never loads drawings. */
export interface ProjectSummary {
  readonly id: string;
  readonly name: string;
  /** ISO 8601 timestamps. */
  readonly createdAt: string;
  readonly modifiedAt: string;
  /** 2D and 3D strokes together. */
  readonly strokeCount: number;
  readonly layerCount: number;
  /** Small preview image (data URL), or `null` for an empty drawing. */
  readonly thumbnail: string | null;
}

/**
 * Where projects are kept. The browser implementation uses IndexedDB; tests use memory.
 * `load` returns unvalidated data: callers must run it through `parseProject`, so a damaged
 * record is reported instead of crashing the editor.
 */
export interface ProjectStorage {
  /** Summaries, most recently modified first. */
  list(): Promise<ProjectSummary[]>;
  load(id: string): Promise<unknown>;
  /** Writes the summary and the file atomically. */
  save(summary: ProjectSummary, file: ProjectFile): Promise<void>;
  remove(id: string): Promise<void>;
  /** The project to reopen after a reload (`null`: start with an empty drawing). */
  getLastOpened(): string | null;
  setLastOpened(id: string | null): void;
}

function newestFirst(a: ProjectSummary, b: ProjectSummary): number {
  return b.modifiedAt.localeCompare(a.modifiedAt);
}

/** In-memory storage: for tests, and the fallback when IndexedDB is unavailable. */
export class MemoryProjectStorage implements ProjectStorage {
  readonly summaries = new Map<string, ProjectSummary>();
  readonly files = new Map<string, unknown>();
  lastOpened: string | null = null;
  /** Set to make the next writes fail (simulating a full disk). */
  failWith: Error | null = null;
  saves = 0;

  list(): Promise<ProjectSummary[]> {
    return Promise.resolve([...this.summaries.values()].sort(newestFirst));
  }

  load(id: string): Promise<unknown> {
    // A structured clone, like IndexedDB returns: callers can never alias stored data.
    return Promise.resolve(this.files.has(id) ? structuredClone(this.files.get(id)) : null);
  }

  save(summary: ProjectSummary, file: ProjectFile): Promise<void> {
    if (this.failWith !== null) {
      return Promise.reject(this.failWith);
    }
    this.saves += 1;
    this.summaries.set(summary.id, summary);
    this.files.set(summary.id, structuredClone(file));
    return Promise.resolve();
  }

  remove(id: string): Promise<void> {
    this.summaries.delete(id);
    this.files.delete(id);
    return Promise.resolve();
  }

  getLastOpened(): string | null {
    return this.lastOpened;
  }

  setLastOpened(id: string | null): void {
    this.lastOpened = id;
  }
}

export const DATABASE_NAME = 'aircanvas';
export const DATABASE_VERSION = 1;
const SUMMARIES = 'summaries';
const FILES = 'files';
const LAST_OPENED_KEY = 'aircanvas.lastProject';

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB request failed'));
    };
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve();
    };
    // A quota error surfaces as an abort with the transaction's error set.
    const fail = () => {
      reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    };
    transaction.onerror = fail;
    transaction.onabort = fail;
  });
}

/**
 * Projects in IndexedDB, in two object stores: `summaries` (small, listed often) and `files`
 * (the full project files, loaded one at a time). Both are written in a single transaction.
 * Everything stays in this browser profile on this machine.
 */
export class IndexedDbProjectStorage implements ProjectStorage {
  private database: Promise<IDBDatabase> | null = null;
  private readonly factory: IDBFactory;

  constructor(factory: IDBFactory = indexedDB) {
    this.factory = factory;
  }

  async list(): Promise<ProjectSummary[]> {
    const database = await this.open();
    const transaction = database.transaction(SUMMARIES, 'readonly');
    const summaries = await requestResult(
      transaction.objectStore(SUMMARIES).getAll() as IDBRequest<ProjectSummary[]>,
    );
    return summaries.sort(newestFirst);
  }

  async load(id: string): Promise<unknown> {
    const database = await this.open();
    const transaction = database.transaction(FILES, 'readonly');
    const file: unknown = await requestResult(transaction.objectStore(FILES).get(id));
    return file ?? null;
  }

  async save(summary: ProjectSummary, file: ProjectFile): Promise<void> {
    const database = await this.open();
    const transaction = database.transaction([SUMMARIES, FILES], 'readwrite');
    const done = transactionDone(transaction);
    transaction.objectStore(SUMMARIES).put(summary);
    transaction.objectStore(FILES).put(file, summary.id);
    await done;
  }

  async remove(id: string): Promise<void> {
    const database = await this.open();
    const transaction = database.transaction([SUMMARIES, FILES], 'readwrite');
    const done = transactionDone(transaction);
    transaction.objectStore(SUMMARIES).delete(id);
    transaction.objectStore(FILES).delete(id);
    await done;
  }

  getLastOpened(): string | null {
    try {
      return localStorage.getItem(LAST_OPENED_KEY);
    } catch {
      return null;
    }
  }

  setLastOpened(id: string | null): void {
    try {
      if (id === null) {
        localStorage.removeItem(LAST_OPENED_KEY);
      } else {
        localStorage.setItem(LAST_OPENED_KEY, id);
      }
    } catch {
      // Storage disabled: the next visit simply starts with an empty drawing.
    }
  }

  private open(): Promise<IDBDatabase> {
    this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.factory.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(SUMMARIES)) {
          database.createObjectStore(SUMMARIES, { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains(FILES)) {
          database.createObjectStore(FILES);
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        // Another tab upgrading the schema: step aside rather than block it.
        database.onversionchange = () => {
          database.close();
          this.database = null;
        };
        resolve(database);
      };
      request.onerror = () => {
        this.database = null;
        reject(request.error ?? new Error('IndexedDB could not be opened'));
      };
      request.onblocked = () => {
        this.database = null;
        reject(new Error('Close other AirCanvas tabs to finish updating local storage.'));
      };
    });
    return this.database;
  }
}

/** IndexedDB storage, or `null` where the browser does not provide it. */
export function createBrowserProjectStorage(): ProjectStorage | null {
  return typeof indexedDB === 'undefined' ? null : new IndexedDbProjectStorage();
}
