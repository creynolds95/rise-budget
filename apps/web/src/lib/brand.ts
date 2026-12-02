/**
 * The install's identity from build-time config (APP_NAME / APP_INITIAL, see scripts/brand.mjs).
 * Empty for a neutral build, which keeps "Rise" in the chrome and "Reserve" on the welcome screen.
 */
export const BRAND_NAME: string = typeof __APP_NAME__ === 'string' ? __APP_NAME__ : '';
export const BRAND_INITIAL: string = typeof __APP_INITIAL__ === 'string' ? __APP_INITIAL__ : '';
/** The initial as SVG path data (build time), so the crest letter never changes font. */
export const BRAND_INITIAL_PATH: string =
  typeof __APP_INITIAL_PATH__ === 'string' ? __APP_INITIAL_PATH__ : '';
export const BRAND_EST: string = typeof __APP_EST__ === 'string' ? __APP_EST__ : '';

/** The app's name in the chrome (sidebar, login, title bar fallback). */
export const APP_TITLE = BRAND_NAME || 'Rise';
