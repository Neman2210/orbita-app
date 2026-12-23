import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { configDefaults, defineConfig } from 'vitest/config';
import { contentSecurityPolicy } from './electron/shared/csp.ts';
import pkg from './package.json' with { type: 'json' };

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
  build: { target: ['chrome120', 'safari17'], sourcemap: false },
  plugins: [
    react(),
    cspMeta,
    VitePWA({
      // Регистрируем сами в src/app/offline.ts: в Electron и Capacitor воркер не нужен.
      injectRegister: null,
      registerType: 'prompt',
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,svg,png}'],
        navigateFallback: '/index.html',
        clientsClaim: true,
        cleanupOutdatedCaches: true,
      },
      manifest: {
        name: 'Орбита',
        short_name: 'Орбита',
        lang: 'ru',
        description: 'Личный пульт: заметки, план дня, проекты и кампус',
        display: 'standalone',
        start_url: '/',
        background_color: '#070a08',
        theme_color: '#070a08',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'electron/**/*.test.ts'],
    exclude: [...configDefaults.exclude, '**/.worktrees/**', 'e2e/**'],
    css: false,
  },
});
