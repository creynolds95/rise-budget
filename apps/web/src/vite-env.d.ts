/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** Build identity; a new build discards the persisted query cache (main.tsx). */
declare const __APP_VERSION__: string;
/** Short commit the build came from (`local` off CI). */
declare const __APP_COMMIT__: string;

/** Release number from /VERSION, like `1.2`. */
declare const __APP_RELEASE__: string;

interface Window {
  /** Set by an inline script in index.html, ahead of main.tsx, for the splash's min-visible time. */
  __splashStart?: number;
}
/** Install identity from build-time config (scripts/brand.mjs); empty for a neutral build. */
declare const __APP_NAME__: string;
declare const __APP_INITIAL__: string;
declare const __APP_INITIAL_PATH__: string;
declare const __APP_EST__: string;
