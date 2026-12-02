import root from '../../package.json';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { buildBrandedPublic, glyphPath, readBrand, startupLinks } from './scripts/brand.mjs';

// Node's env without pulling in @types/node for one variable.
const env =
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

// The owner-facing release (major.minor) comes from the root package.json "version"; bump it
// with each merge. The patch digit stays 0, npm just wants three parts.
const release = root.version.split('.').slice(0, 2).join('.');

const build = {
  release,
  version: new Date().toISOString(),
  commit: env['GITHUB_SHA']?.slice(0, 7) ?? 'local',
};

// The owner's name and initial come from APP_NAME / APP_INITIAL at build time, never the repo.
const brand = readBrand(env);
// Always built: the iOS launch images are generated here even for a neutral install.
const brandedPublic = buildBrandedPublic(brand);

export default defineConfig({
  publicDir: brandedPublic,
  define: {
    __APP_NAME__: JSON.stringify(brand.active ? brand.name : ''),
    __APP_INITIAL__: JSON.stringify(brand.initial),
    __APP_EST__: JSON.stringify(brand.est),
    // The crest letter as an outline, so it never swaps from a fallback font to the real one.
    __APP_INITIAL_PATH__: JSON.stringify(brand.initial ? glyphPath(brand.initial) : ''),
    // Each build busts the persisted cache, so old data shapes never meet new code.
    __APP_VERSION__: JSON.stringify(build.version),
    __APP_COMMIT__: JSON.stringify(build.commit),
    __APP_RELEASE__: JSON.stringify(build.release),
  },
  plugins: [
    // The deployed build's identity, outside the service worker's precache, so Settings can
    // tell a stale installed app from the latest deploy.
    {
      name: 'rise-version-file',
      apply: 'build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(build) });
      },
    },
    // Page title, home-screen title and the boot screen's name.
    {
      name: 'rise-brand-html',
      transformIndexHtml(html) {
        const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
        const name = esc(brand.name);
        return html
          .replace('<!--startup-images-->', startupLinks())
          .replace(/(apple-mobile-web-app-title" content=")[^"]*/, `$1${name}`)
          .replace(/<title>[^<]*<\/title>/, `<title>${name}</title>`)
          .replace(
            '<!--splash-name-->',
            brand.active
              ? `<p id="splash-name">${name}</p>` +
                  (brand.est
                    ? `<span id="splash-rule"></span><p id="splash-est">Est. ${esc(brand.est)}</p>`
                    : '')
              : '',
          );
      },
    },
    react(),
    tailwindcss(),
    // ARCHITECTURE §7. The service worker precaches the app shell only. API reads are
    // cached by the persisted query cache instead: a service-worker cache of authorised
    // responses would outlive sign-out and bypass the "data from {time}" bar.
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: brand.name,
        short_name: brand.name,
        description: 'Your budget, one month at a time.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#203B2D',
        theme_color: '#203B2D',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Launch images are read by iOS at install time, not by the app.
        globIgnores: ['splash/**'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        // Push and notification taps (SPEC §8.2); a plain file in public/.
        importScripts: ['push-sw.js'],
        // Fonts come from Google; keep a copy so the app looks right offline.
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'fonts',
              expiration: { maxEntries: 20, maxAgeSeconds: 31_536_000 },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    // `wrangler dev` serves the API; same origin keeps the refresh cookie SameSite=Strict.
    proxy: { '/api': 'http://localhost:8787' },
  },
  // `vite preview` serves the built app with its service worker, for offline testing.
  preview: { port: 4173, proxy: { '/api': 'http://localhost:8787' } },
  test: {
    environment: 'jsdom',
    // `?raw` imports of CSS must return the source, not an empty module.
    css: true,
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
