export type InputSource = 'pointer' | 'hand';

/**
 * Lets one input device at a time act on the canvas. The engine has a single active stroke, so
 * a pinch must not start while the mouse is drawing (it would commit the mouse's stroke and take
 * over its samples), and vice versa.
 */
export class InputLock {
  private holder: InputSource | null = null;

  get owner(): InputSource | null {
    return this.holder;
  }

  /** Takes the lock unless another source holds it. */
  acquire(source: InputSource): boolean {
    if (this.holder !== null && this.holder !== source) {
      return false;
    }
    this.holder = source;
    return true;
  }

  release(source: InputSource): void {
    if (this.holder === source) {
      this.holder = null;
    }
  }
}
