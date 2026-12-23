import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { configDefaults, defineConfig } from 'vitest/config';
import { contentSecurityPolicy } from './electron/shared/csp.ts';
import pkg from './package.json' with { type: 'json' };
import { offlinePlugin } from './scripts/vite-offline.ts';

const port = Number(process.env.PORT ?? 5173);

/** CSP только в сборке: в dev React Refresh вставляет инлайновый скрипт. */
const cspMeta: Plugin = {
  name: 'orbita-csp',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy },
      injectTo: 'head-prepend',
    },
  ],
};

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port, strictPort: true, watch: { ignored: ['**/.worktrees/**'] } },
  preview: { port, strictPort: true },
  build: { target: ['chrome120', 'safari17'], sourcemap: false, manifest: true },
  plugins: [
    react(),
    cspMeta,
    offlinePlugin(),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'electron/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: [...configDefaults.exclude, '**/.worktrees/**', 'e2e/**'],
    css: false,
  },
});
