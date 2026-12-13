export interface ElementSize {
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly devicePixelRatio: number;
}

/**
 * Reports an element's content size and the device pixel ratio whenever either changes.
 *
 * `ResizeObserver` covers layout changes, but not moving the window to a monitor with a different
 * scale factor. For that we watch a `(resolution: Ndppx)` media query that matches only the current
 * ratio; it flips to non-matching when the ratio changes, at which point we re-arm it.
 */
export function observeCanvasSize(
  element: HTMLElement,
  onResize: (size: ElementSize) => void,
): () => void {
  let cssWidth = element.clientWidth;
  let cssHeight = element.clientHeight;
  const emit = (): void => {
    onResize({ cssWidth, cssHeight, devicePixelRatio: window.devicePixelRatio || 1 });
  };

  const resizeObserver = new ResizeObserver((entries) => {
    const entry = entries.at(-1);
    if (entry === undefined) {
      return;
    }
    cssWidth = entry.contentRect.width;
    cssHeight = entry.contentRect.height;
    emit();
  });
  resizeObserver.observe(element);

  let ratioQuery: MediaQueryList | null = null;
  const handleRatioChange = (): void => {
    armRatioQuery();
    emit();
  };
  const armRatioQuery = (): void => {
    ratioQuery?.removeEventListener('change', handleRatioChange);
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    ratioQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    ratioQuery.addEventListener('change', handleRatioChange);
  };
  armRatioQuery();

  return () => {
    resizeObserver.disconnect();
    ratioQuery?.removeEventListener('change', handleRatioChange);
  };
}
