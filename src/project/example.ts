/**
 * The bundled example drawing, served from `public/` (see `src/replay/exampleDrawing.ts` for how
 * it is made). Opening it imports a copy, like any project file.
 */
export const EXAMPLE_PATH = 'examples/harbour-at-dusk.aircanvas.json';

/** Where the app fetches the example from (relative to the app's base URL). */
export function exampleUrl(base: string = import.meta.env.BASE_URL): string {
  return `${base.endsWith('/') ? base : `${base}/`}${EXAMPLE_PATH}`;
}
