import type { StoreApi } from 'zustand';
import type { SettingsState, ThemePreference } from './settingsStore';

export type ResolvedTheme = 'dark' | 'light';

export function resolveTheme(theme: ThemePreference, systemPrefersLight: boolean): ResolvedTheme {
  if (theme === 'system') {
    return systemPrefersLight ? 'light' : 'dark';
  }
  return theme;
}

/**
 * Keeps `<html data-theme>` in step with the theme setting (and, for "System", with the
 * operating system's light or dark preference as it changes). The CSS in `index.css` does the rest.
 */
export function attachTheme(
  settings: Pick<StoreApi<SettingsState>, 'getState' | 'subscribe'>,
  root: HTMLElement = document.documentElement,
  media: MediaQueryList | null = typeof matchMedia === 'function'
    ? matchMedia('(prefers-color-scheme: light)')
    : null,
): () => void {
  const apply = () => {
    root.dataset.theme = resolveTheme(settings.getState().theme, media?.matches ?? false);
  };
  apply();
  const unsubscribe = settings.subscribe((state, previous) => {
    if (state.theme !== previous.theme) {
      apply();
    }
  });
  media?.addEventListener('change', apply);
  return () => {
    unsubscribe();
    media?.removeEventListener('change', apply);
  };
}
