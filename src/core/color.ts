// Colors as documents say them: outright, by a name from the theme, or left to the application. `resolveColor` turns
// one into what is painted.
import type { ColorMap, ThemeSlot } from './drawing/theme.ts';
import { INDEXED_COLORS, PRESET_COLORS, SYSTEM_COLORS } from './color-names.ts';
import { excelTint, wordShade, wordTint } from './color-shades.ts';
import { entryOf } from './entries.ts';

export type Rgba = readonly [red: number, green: number, blue: number, alpha: number]; // 0–255, alpha 0–1

export type ColorBase =
  | { readonly rgb: string }      // 'RRGGBB'
  | { readonly theme: ThemeColorName }
  | { readonly system: string; readonly rgb: string }  // 'windowText' and what it was when the file was saved
  | { readonly preset: string }   // 'cornflowerBlue': the CSS names, as DrawingML spells them
  | { readonly indexed: number }  // a place in the workbook's palette
  | { readonly auto: true };      // the application's choice: text that contrasts with what is behind it

// Changes made to the base, in order: DrawingML's names (lumMod, lumOff, tint, shade, alpha…), values as fractions of
// 1, or degrees for hue. `tintShade` is SpreadsheetML's tint, -1 (black) to 1 (white). `themeTint` and `themeShade` are
// Word's, 1 for no change: w:themeTint="99" is 0x99 / 255.
export type ColorChange = readonly [name: string, value: number];

export type Color = ColorBase & { readonly changes?: readonly ColorChange[] };

export type ThemeColorName =
  | 'dk1' | 'lt1' | 'dk2' | 'lt2' | 'accent1' | 'accent2' | 'accent3' | 'accent4' | 'accent5' | 'accent6' | 'hlink' | 'folHlink'
  | 'tx1' | 'bg1' | 'tx2' | 'bg2'  // through the color map of the master (slides) or the document
  | 'phClr';                       // the color of the style that is being applied

export const BLACK: Rgba = [0, 0, 0, 1];
export const WHITE: Rgba = [255, 255, 255, 1];

// What the names in colors mean where they are used. All of it may be missing: then Office's own theme and palette hold.
export interface ColorContext {
  readonly theme?: Readonly<Record<ThemeSlot, Color>>;
  readonly map?: ColorMap;
  readonly placeholder?: Rgba;             // what phClr stands for
  readonly palette?: readonly string[];    // 'RRGGBB' by index
  readonly auto?: Rgba;                    // default black
  readonly clipChanges?: boolean;         // Visio clips channels between successive transforms
}

const DEFAULT_MAP: ColorMap = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };
const DEFAULT_THEME: Readonly<Record<ThemeSlot, string>> = {
  dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5', accent4: 'FFC000',
  accent5: '5B9BD5', accent6: '70AD47', hlink: '0563C1', folHlink: '954F72',
};

export function resolveColor(color: Color, context: ColorContext = {}): Rgba {
  const base = resolveBase(color, context);
  return color.changes?.length ? changeColor(base, color.changes, context.clipChanges) : base;
}

function resolveBase(color: ColorBase, context: ColorContext): Rgba {
  if ('rgb' in color) return parseRgb(color.rgb);
  if ('preset' in color) return parseRgb(entryOf(PRESET_COLORS, color.preset.toLowerCase()) ?? '000000');
  if ('indexed' in color) return parseRgb(context.palette?.[color.indexed] ?? INDEXED_COLORS[color.indexed] ?? (color.indexed === 65 ? 'FFFFFF' : '000000'));
  if ('auto' in color) return context.auto ?? BLACK;
  if ('system' in color) return parseRgb(entryOf(SYSTEM_COLORS, (color as { system: string }).system.toLowerCase()) ?? '000000');
  if (color.theme === 'phClr') return context.placeholder ?? BLACK;
  const slot = context.map?.[color.theme] ?? DEFAULT_MAP[color.theme] ?? (color.theme as ThemeSlot);
  const themed = context.theme?.[slot];
  // A theme whose colors point into the theme again would go round forever.
  if (!themed || 'theme' in themed) return parseRgb(DEFAULT_THEME[slot] ?? '000000');
  return resolveColor(themed, { ...(context.palette && { palette: context.palette }), ...(context.clipChanges && { clipChanges: true }) });
}

export function parseRgb(hex: string): Rgba {
  const value = parseInt(hex, 16);
  return Number.isNaN(value) ? BLACK : [(value >> 16) & 255, (value >> 8) & 255, value & 255, 1];
}

export const toHex = (rgba: Rgba): string =>
  ((1 << 24) | (byte(rgba[0]) << 16) | (byte(rgba[1]) << 8) | byte(rgba[2])).toString(16).slice(1).toUpperCase();

const byte = (value: number): number => Math.min(255, Math.max(0, Math.round(value)));
const unit = (value: number): number => Math.min(1, Math.max(0, value));

// How light a color looks, 0–1: for choosing text that can be read on it.
export const luminance = ([red, green, blue]: Rgba): number => 0.2126 * linear(red / 255) + 0.7152 * linear(green / 255) + 0.0722 * linear(blue / 255);

// ---- changes ----

type Triple = readonly [number, number, number];

// sRGB's curve. Tint, shade and the changes of single primaries work on amounts of light (scRGB), as the examples of the
// standard show (§20.1.2.3.31: shade 50% of 00FF00 is 00BC00); hue, saturation and luminance on the values as written.
const linear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gamma = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

const inLight = (change: (channel: number, value: number, index: number) => number) => (rgb: Triple, value: number): Triple =>
  rgb.map((channel, i) => gamma(unit(change(linear(channel), value, i)))) as unknown as Triple;
// Saturation goes on beyond the full, as in Office, up to where numbers are still exact.
const onHsl = (change: (hsl: Triple, value: number) => Triple) => (rgb: Triple, value: number): Triple => {
  const [h, s, l] = change(toHsl(rgb), value);
  return fromHsl([h, Math.min(100, Math.max(0, s)), unit(l)]);
};
// Changes that Office makes to whole numbers. `none` is the value that changes nothing.
const inBytes = (change: (rgb: Triple, value: number) => Triple, none: number) => (rgb: Triple, value: number): Triple =>
  value === none ? rgb : change(rgb.map((channel) => byte(channel * 255)) as unknown as Triple, value).map((channel) => channel / 255) as unknown as Triple;
const primary = (index: number, change: (channel: number, value: number) => number) =>
  inLight((channel, value, i) => (i === index ? change(channel, value) : channel));

const set = (_: number, value: number): number => value;
const scale = (old: number, value: number): number => old * value;
const add = (old: number, value: number): number => old + value;

const CHANGES: Readonly<Record<string, (rgb: Triple, value: number) => Triple>> = {
  tint: inLight((channel, value) => channel * value + 1 - value),
  shade: inLight(scale),
  comp: onHsl(([h, s, l]) => [h + 180, s, l]),
  inv: inLight((channel) => 1 - channel),
  gray: ([r, g, b]) => { const light = 0.2126 * r + 0.7152 * g + 0.0722 * b; return [light, light, light]; },
  gamma: (rgb) => rgb.map(gamma) as unknown as Triple,
  invGamma: (rgb) => rgb.map(linear) as unknown as Triple,
  hue: onHsl(([, s, l], value) => [value, s, l]),
  hueMod: onHsl(([h, s, l], value) => [h * value, s, l]),
  hueOff: onHsl(([h, s, l], value) => [h + value, s, l]),
  sat: onHsl(([h, , l], value) => [h, value, l]),
  satMod: onHsl(([h, s, l], value) => [h, s * value, l]),
  satOff: onHsl(([h, s, l], value) => [h, s + value, l]),
  lum: onHsl(([h, s], value) => [h, s, value]),
  lumMod: onHsl(([h, s, l], value) => [h, s, l * value]),
  lumOff: onHsl(([h, s, l], value) => [h, s, l + value]),
  red: primary(0, set), redMod: primary(0, scale), redOff: primary(0, add),
  green: primary(1, set), greenMod: primary(1, scale), greenOff: primary(1, add),
  blue: primary(2, set), blueMod: primary(2, scale), blueOff: primary(2, add),
  tintShade: inBytes(excelTint, 0),
  themeTint: inBytes(wordTint, 1),
  themeShade: inBytes(wordShade, 1),
};

const ALPHA: Readonly<Record<string, (old: number, value: number) => number>> = { alpha: set, alphaMod: scale, alphaOff: add };

function changeColor([red, green, blue, opacity]: Rgba, changes: readonly ColorChange[], clip?: boolean): Rgba {
  let rgb: Triple = [red / 255, green / 255, blue / 255];
  let alpha = opacity;
  for (const [name, value] of changes) {
    if (Object.hasOwn(ALPHA, name)) alpha = unit(entryOf(ALPHA, name)!(alpha, value));
    else {
      rgb = entryOf(CHANGES, name)?.(rgb, value) ?? rgb;
      if (clip && changes.length > 1) rgb = [unit(rgb[0]), unit(rgb[1]), unit(rgb[2])];
    }
  }
  return [byte(rgb[0] * 255), byte(rgb[1] * 255), byte(rgb[2] * 255), alpha];
}

// Hue in degrees, the others 0–1.
export function toHsl([r, g, b]: Triple): Triple {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), range = max - min, l = (max + min) / 2;
  if (!range) return [0, 0, l];
  const s = l > 0.5 ? range / (2 - max - min) : range / (max + min);
  const h = max === r ? (g - b) / range : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return [(h * 60 + 360) % 360, s, l];
}

export function fromHsl([hue, s, l]: Triple): Triple {
  const h = ((hue % 360) + 360) % 360, reach = s * Math.min(l, 1 - l);
  const channel = (n: number): number => {
    const k = (n + h / 30) % 12;
    return l - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}

// The color a part of the way from one to another.
export const mix = (from: Rgba, to: Rgba, part: number): Rgba => from.map((value, i) => value + (to[i]! - value) * part) as unknown as Rgba;

// The same when lights are mixed rather than numbers.
export const mixLight = (from: Rgba, to: Rgba, part: number): Rgba => {
  const mix = (i: 0 | 1 | 2): number => byte(gamma(linear(from[i] / 255) * (1 - part) + linear(to[i] / 255) * part) * 255);
  return [mix(0), mix(1), mix(2), from[3] + (to[3] - from[3]) * part];
};

// scRGB, amounts of light from 0 to 1, as DrawingML's a:scrgbClr has them.
export const fromLight = (light: Triple): Rgba => {
  const [r, g, b] = light.map((channel) => byte(gamma(unit(channel)) * 255));
  return [r!, g!, b!, 1];
};
