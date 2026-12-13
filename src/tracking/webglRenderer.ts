/**
 * Software WebGL implementations. MediaPipe's GPU delegate runs on them, but far slower than its
 * WebAssembly CPU path (measured ~530 ms vs ~70 ms per frame on SwiftShader; see
 * docs/computer-vision.md), so `auto` avoids them.
 */
const SOFTWARE_RENDERERS = /swiftshader|llvmpipe|softpipe|lavapipe|basic render driver|software/i;

export function isSoftwareRenderer(renderer: string): boolean {
  return SOFTWARE_RENDERERS.test(renderer);
}

interface RendererInfoExtension {
  readonly UNMASKED_RENDERER_WEBGL: number;
}

/**
 * Name of the WebGL2 renderer available to this context (window or worker), or null when WebGL2
 * is unavailable. Uses the unmasked name where the browser exposes it.
 */
export function webglRendererName(
  createCanvas: () => OffscreenCanvas = () => new OffscreenCanvas(1, 1),
): string | null {
  try {
    const gl = createCanvas().getContext('webgl2');
    if (gl === null) {
      return null;
    }
    const info = gl.getExtension('WEBGL_debug_renderer_info') as RendererInfoExtension | null;
    const name: unknown = gl.getParameter(
      info === null ? gl.RENDERER : info.UNMASKED_RENDERER_WEBGL,
    );
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
}
