/**
 * The install's identity, as build-time config kept outside the repo. The repository ships a
 * neutral crest (no letter) named "Rise". When APP_NAME and/or APP_INITIAL are set (GitHub
 * Actions repository variables for the deploy, or the shell for a local build) the build
 * generates the shield-with-initial icons and uses the name for the manifest, page title, home
 * screen name and boot screen. Generated files go to a git-ignored folder; nothing personal is
 * ever written to a tracked file.
 */
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import opentype from 'opentype.js';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_NAME = 'Rise';
const GREEN_DARK = '#203B2D';
const GOLD = '#B5945B';
const CREAM = '#F4EFE4';
const CANVAS_LIGHT = '#F6F3EA';
// How big the crest is drawn: the scale maps the 100-unit crest box onto the 1024px tile. The shield
// (with stroke) is ~87.5 units tall and ~69.5 wide, so 9.2 fills ~79% of the tile's height, close
// to a typical iOS icon's artwork. The maskable icon keeps the whole shield inside the 80% safe
// circle (radius 410px): the shield's farthest corner is ~47 units from centre, so 8.6 -> 405px.
const SCALE = 9.2;
const SCALE_MASKABLE = 8.6;
const SHIELD = 'M50 8L83 19V50C83 71 69 83 50 92C31 83 17 71 17 50V19Z';

/** Reads the identity from the environment (est: the optional "Est. 2022" line); `active` is false for a plain neutral build. */
export function readBrand(env) {
  const name = (env.APP_NAME ?? '').trim().slice(0, 40);
  const raw = (env.APP_INITIAL ?? '').trim() || name;
  const initial = [...raw][0]?.toLocaleUpperCase() ?? '';
  const est = (env.APP_EST ?? '').trim().slice(0, 12);
  return { active: Boolean(name || initial), name: name || DEFAULT_NAME, initial, est };
}

let font;
/** The letter as an outline in the 100-unit crest box, centred on x=50 with its baseline at y=59. */
function glyphPath(initial) {
  if (!font) {
    const file = readFileSync(
      require.resolve('@fontsource/fraunces/files/fraunces-latin-600-normal.woff'),
    );
    font = opentype.parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
  }
  const size = 42;
  const glyph = font.charToGlyph(initial);
  if (!glyph || glyph.index === 0) return '';
  const width = (glyph.advanceWidth / font.unitsPerEm) * size;
  return glyph.getPath(50 - width / 2, 59, size).toPathData(2);
}

/** The crest on a tile. `bg` is the tile colour, `ink` the letter; the shield stays gold. */
function crest({ initial, bg, ink, scale, radius }) {
  const letter = initial ? glyphPath(initial) : '';
  const mark = `<g transform="translate(512 512) scale(${scale}) translate(-50 -50)">
<path d="${SHIELD}" fill="none" stroke="${GOLD}" stroke-width="3.5" stroke-linejoin="round"/>
${letter ? `<path d="${letter}" fill="${ink}"/>` : ''}
<rect x="33" y="67" width="34" height="3" rx="1.5" fill="${GOLD}"/>
</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" rx="${radius}" fill="${bg}"/>${mark}</svg>`;
}

function png(svg, size) {
  return new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
}

/**
 * Writes a copy of public/ with the branded icons over the neutral ones and returns its path.
 * The favicon follows the browser's light/dark setting; the installed icons are the dark tile.
 */
export function buildBrandedPublic({ initial }) {
  const out = join(root, '.brand-public');
  rmSync(out, { recursive: true, force: true });
  cpSync(join(root, 'public'), out, { recursive: true });

  const dark = crest({ initial, bg: GREEN_DARK, ink: CREAM, scale: SCALE, radius: 220 });
  const maskable = crest({ initial, bg: GREEN_DARK, ink: CREAM, scale: SCALE_MASKABLE, radius: 0 });
  const light = crest({ initial, bg: CANVAS_LIGHT, ink: GREEN_DARK, scale: SCALE, radius: 220 });
  const lightBody = (s) => s.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<style>.l{display:none}@media (prefers-color-scheme:light){.d{display:none}.l{display:inline}}</style>
<g class="d">${lightBody(dark)}</g><g class="l">${lightBody(light)}</g></svg>`;

  writeFileSync(join(out, 'favicon.svg'), favicon);
  writeFileSync(join(out, 'icon-192.png'), png(dark, 192));
  writeFileSync(join(out, 'icon-512.png'), png(dark, 512));
  writeFileSync(join(out, 'icon-maskable-512.png'), png(maskable, 512));
  // iOS rounds the corners itself, so the touch icon is a full square.
  writeFileSync(
    join(out, 'apple-touch-icon.png'),
    png(crest({ initial, bg: GREEN_DARK, ink: CREAM, scale: SCALE, radius: 0 }), 180),
  );
  return out;
}
