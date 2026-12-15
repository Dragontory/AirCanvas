import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { resetSettingsStore } from '../settings/settingsStore';
import { installCanvasStub } from './canvasStub';

installCanvasStub();

/** jsdom has no layout engine; report a fixed content size once observation starts. */
class ResizeObserverStub implements ResizeObserver {
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }

  observe(target: Element): void {
    const entry = {
      target,
      contentRect: {
        width: 800,
        height: 600,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 800,
        bottom: 600,
      },
    } as unknown as ResizeObserverEntry;
    this.callback([entry], this);
  }

  unobserve(): void {}

  disconnect(): void {}
}

globalThis.ResizeObserver ??= ResizeObserverStub;

// jsdom does not implement media playback.
Object.defineProperty(HTMLMediaElement.prototype, 'play', {
  configurable: true,
  value: () => Promise.resolve(),
});
Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
  configurable: true,
  value: () => {},
});

afterEach(() => {
  // Unmounting saves settings; clear them afterwards so no test sees another's settings.
  cleanup();
  if (typeof localStorage !== 'undefined') {
    localStorage.clear();
  }
  resetSettingsStore();
  if (typeof document !== 'undefined') {
    delete document.documentElement.dataset.theme;
  }
});
