/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { mediapipeAssets } from './vite/mediapipeAssets.ts';

/**
 * Network policy for the page and its workers: they may only connect to their own origin.
 * Camera frames are processed in the browser and never sent anywhere; this header makes the
 * browser enforce "nothing leaves the machine" for fetch/XHR/WebSocket as well. (The tracking
 * worker additionally guards `fetch` itself, for static hosts that do not send this header.)
 */
const SECURITY_HEADERS = {
  'Content-Security-Policy': "connect-src 'self'",
};

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), mediapipeAssets()],
  server: {
    port: 5173,
    strictPort: false,
    headers: SECURITY_HEADERS,
  },
  preview: {
    headers: SECURITY_HEADERS,
  },
  build: {
    rolldownOptions: {
      output: {
        // Libraries change less often than the app: a separate chunk stays cached across
        // releases, and keeps each chunk under the size warning.
        codeSplitting: {
          groups: [{ name: 'vendor', test: /[\\/]node_modules[\\/]/ }],
        },
      },
    },
  },
  worker: {
    format: 'es',
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'vite/**/*.test.ts'],
    restoreMocks: true,
  },
});
