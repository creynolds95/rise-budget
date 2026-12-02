/**
 * The install's identity, as build-time config kept outside the repo. The repository ships a
 * neutral crest (no letter) named "Rise". When APP_NAME and/or APP_INITIAL are set (GitHub
 * Actions repository variables for the deploy, or the shell for a local build) the build
 * generates the shield-with-initial icons and uses the name for the manifest, page title, home
 * screen name and boot screen. Generated files go to a git-ignored folder; nothing personal is
 * ever written to a tracked file.
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

// Static Fraunces instances at the optical size each piece of text is drawn at (see fonts/README.md).
// The fontsource files are a single optical size, which draws a heavier, lower-contrast letter.
const FONT_FILES = { crest: 'crest.ttf', name: 'name.ttf', est: 'est.ttf' };
const fonts = {};
function loadFont(kind) {
  if (!fonts[kind]) {
    const file = readFileSync(join(root, 'scripts', 'fonts', FONT_FILES[kind]));
    fonts[kind] = opentype.parse(
      file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
    );
  }
  return fonts[kind];
}

/** The letter as an outline in the 100-unit crest box, centred on x=50 with its baseline at y=59. */
export function glyphPath(initial) {
  const font = loadFont('crest');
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
export function buildBrandedPublic({ initial, name, est, active }) {
  const out = join(root, '.brand-public');
  rmSync(out, { recursive: true, force: true });
  cpSync(join(root, 'public'), out, { recursive: true });
  mkdirSync(join(out, 'splash'), { recursive: true });
  for (const d of STARTUP_SIZES) {
    for (const dark of [false, true]) {
      writeFileSync(
        join(out, startupFile(d, dark)),
        startupPng(d, dark, { initial, name, est, active }),
      );
    }
  }
  if (!active) return out;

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

// ---- iOS launch images (apple-touch-startup-image) ----------------------------------------------
// iOS shows a blank white window from the tap until the page paints, unless the installed app has a
// launch image for the exact device size. These repeat the boot screen (index.html #splash): the
// header green, the crest, the name, a gold rule and the year, all drawn as outlines so no font
// has to load. They are generated here, at build time, because the name and initial are private.
const GREEN_DARK_MODE = '#2C3A25';
const GOLD_TEXT = '#D6BC8A';

/** Portrait CSS size and pixel ratio of each iPhone class (iPhones only; the app is a phone app). */
export const STARTUP_SIZES = [
  { w: 440, h: 956, r: 3 },
  { w: 402, h: 874, r: 3 },
  { w: 430, h: 932, r: 3 },
  { w: 393, h: 852, r: 3 },
  { w: 428, h: 926, r: 3 },
  { w: 390, h: 844, r: 3 },
  { w: 414, h: 896, r: 3 },
  { w: 375, h: 812, r: 3 },
  { w: 414, h: 896, r: 2 },
  { w: 414, h: 736, r: 3 },
  { w: 375, h: 667, r: 2 },
  { w: 320, h: 568, r: 2 },
];

export const startupFile = (d, dark) => `splash/${d.w}x${d.h}@${d.r}${dark ? '-dark' : ''}.png`;

/** The <link> tags for the launch images, in the order iOS matches them. */
export function startupLinks() {
  const tag = (d, dark) =>
    `<link rel="apple-touch-startup-image" href="/${startupFile(d, dark)}" media="` +
    `(device-width: ${d.w}px) and (device-height: ${d.h}px) and (-webkit-device-pixel-ratio: ${d.r}) ` +
    `and (orientation: portrait)${dark ? ' and (prefers-color-scheme: dark)' : ''}" />`;
  return STARTUP_SIZES.flatMap((d) => [tag(d, false), tag(d, true)]).join('\n    ');
}

/** Text as outlines, uppercased, with letter-spacing `track` (em), centred on x. Returns path data. */
function textPath(text, { kind, size, track, cx, baseline }) {
  const font = loadFont(kind);
  const scale = size / font.unitsPerEm;
  const glyphs = [...text.toUpperCase()].map((c) => font.charToGlyph(c));
  // CSS adds the spacing after every letter, including the last; text-indent balances it.
  const total =
    glyphs.reduce((w, g) => w + g.advanceWidth * scale + track * size, 0) - track * size;
  let x = cx - total / 2;
  let d = '';
  for (const g of glyphs) {
    d += g.getPath(x, baseline, size).toPathData(2);
    x += g.advanceWidth * scale + track * size;
  }
  return d;
}

function startupPng({ w, h, r }, dark, { initial, name, est, active }) {
  const bg = dark ? GREEN_DARK_MODE : GREEN_DARK;
  // Same stack as #splash: 200px crest, 24 gap, 22px name, 20, 1px rule, 20, 12px year.
  const lines = active ? 22 : 0;
  const hasEst = active && est;
  const block = 200 + (active ? 24 + lines : 0) + (hasEst ? 20 + 1 + 20 + 12 : 0);
  const top = (h - block) / 2;
  const mid = w / 2;
  const crestSvg = crest({
    initial: active ? initial : '',
    bg,
    ink: CREAM,
    scale: SCALE,
    radius: 0,
  }).replace('<svg ', `<svg x="${mid - 100}" y="${top}" width="200" height="200" `);
  let extra = '';
  if (active) {
    const nameTop = top + 200 + 24;
    extra += `<path fill="${CREAM}" d="${textPath(name, { kind: 'name', size: 20, track: 0.26, cx: mid, baseline: nameTop + 17 })}"/>`;
    if (hasEst) {
      const ruleTop = nameTop + lines + 20;
      extra += `<rect x="${mid - 32}" y="${ruleTop}" width="64" height="1" fill="${GOLD}"/>`;
      extra += `<path fill="${GOLD_TEXT}" d="${textPath(`Est. ${est}`, { kind: 'est', size: 12, track: 0.32, cx: mid, baseline: ruleTop + 1 + 20 + 10 })}"/>`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${bg}"/>${crestSvg}${extra}</svg>`;
  return png(svg, w * r);
}
