import { describe, expect, it } from 'vitest';
import { isSoftwareRenderer, webglRendererName } from './webglRenderer';

describe('isSoftwareRenderer', () => {
  it('recognises software WebGL implementations', () => {
    for (const name of [
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
      'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'llvmpipe (LLVM 15.0.7, 256 bits)',
      'Google SwiftShader',
    ]) {
      expect(isSoftwareRenderer(name), name).toBe(true);
    }
  });

  it('accepts hardware renderers', () => {
    for (const name of [
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ]) {
      expect(isSoftwareRenderer(name), name).toBe(false);
    }
  });
});

describe('webglRendererName', () => {
  const canvasWith = (context: unknown) => () =>
    ({ getContext: () => context }) as unknown as OffscreenCanvas;

  it('prefers the unmasked renderer name', () => {
    const context = {
      RENDERER: 1,
      getExtension: (name: string) =>
        name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 2 } : null,
      getParameter: (parameter: number) => (parameter === 2 ? 'Unmasked GPU' : 'WebKit WebGL'),
    };
    expect(webglRendererName(canvasWith(context))).toBe('Unmasked GPU');
  });

  it('returns null without WebGL2 or when probing throws', () => {
    expect(webglRendererName(canvasWith(null))).toBeNull();
    expect(
      webglRendererName(() => {
        throw new Error('no OffscreenCanvas');
      }),
    ).toBeNull();
  });
});
