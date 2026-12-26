// The values of CSS that a document can use: lengths, colors, fonts, and the short forms that set several properties.
import { fromHsl, toHex, type Color, type Rgba } from '../color.ts';
import { PRESET_COLORS, SYSTEM_COLORS } from '../color-names.ts';
import { entryOf } from '../entries.ts';
import { calculated, isCalculated } from './calc.ts';
import { colorIn } from './color-spaces.ts';
import { split, wordsOf } from './css.ts';

// ---- lengths ----

const UNITS: Readonly<Record<string, number>> = {
  pt: 1, px: 0.75, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, q: 72 / 101.6, pc: 12, rem: 12, vw: 9.6, vh: 7.2, vmin: 7.2, vmax: 9.6,
};
const NUMBER = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)([a-z]*|%)$/i;

// In points. Without a unit it is pixels, which only attributes may leave out. `em` is the size of the font, `whole` what
// percentages are of: without it they are nothing.
export function cssLength(text: string | undefined, { em = 12, whole }: { readonly em?: number; readonly whole?: number } = {}): number | undefined {
  const given = text?.trim() ?? '', match = NUMBER.exec(given);
  if (isCalculated(given)) return calculated(given, (part) => cssLength(part, whole === undefined ? { em } : { em, whole }));
  if (!match) return undefined;
  const value = Number(match[1]), unit = match[2]!.toLowerCase();
  if (unit === '%') return whole === undefined ? undefined : (value / 100) * whole;
  if (unit === 'em') return value * em;
  if (unit === 'ex' || unit === 'ch') return (value * em) / 2;
  const factor = entryOf(UNITS, unit || 'px');
  return factor === undefined ? undefined : round(value * factor);
}
const round = (value: number): number => Math.round(value * 1e4) / 1e4;

// '50%' as 0.5
export function cssPercent(text: string | undefined): number | undefined {
  const match = text === undefined ? null : /^\s*([+-]?[\d.]+)%\s*$/.exec(text);
  return match && Number.isFinite(Number(match[1])) ? Number(match[1]) / 100 : undefined;
}

const SIZES: Readonly<Record<string, number>> = {
  'xx-small': 7, 'x-small': 7.5, small: 10, medium: 12, large: 13.5, 'x-large': 18, 'xx-large': 24, 'xxx-large': 36,
};

export function cssFontSize(text: string, parent: number): number | undefined {
  const name = text.trim().toLowerCase();
  if (name === 'larger') return round(parent * 1.2);
  if (name === 'smaller') return round(parent / 1.2);
  const size = entryOf(SIZES, name) ?? cssLength(name, { em: parent, whole: parent });
  return size !== undefined && size >= 0 ? round(size) : undefined;
}

// ---- colors ----

// Nothing for what is fully transparent, or no color of its own. What is partly transparent has an `alpha`.
export function cssColor(text: string | undefined): Color | undefined {
  if (!text) return undefined;
  const name = text.trim().toLowerCase();
  if (name === 'windowtext' || name === 'auto' || name === 'canvastext') return { auto: true };
  const hex = /^#([0-9a-f]{3,8})$/.exec(name)?.[1] ?? (/^[0-9a-f]{6}$/.test(name) ? name : undefined);
  if (hex) {
    const long = hex.length < 6 ? [...hex].map((digit) => digit + digit).join('') : hex;
    if (hex.length === 5 || hex.length === 7) return undefined;
    return withAlpha(long.slice(0, 6).toUpperCase(), long.length === 8 ? Number.parseInt(long.slice(6), 16) / 255 : 1);
  }
  const [, kind, inside = ''] = /^(rgb|hsl|hwb|oklab|oklch|lab|lch|color)a?\(([^)]*)\)$/.exec(name) ?? [];
  if (kind) {
    const parts = inside.split(/[\s,/]+/).filter(Boolean).map((part) => (part === 'none' ? '0' : part)), alpha = parts[kind === 'color' ? 4 : 3];
    const share = (part = '', whole = 1): number => (part.endsWith('%') ? (Number.parseFloat(part) / 100) * whole : Number.parseFloat(part));
    const channels = kind === 'rgb' ? parts.slice(0, 3).map((part) => share(part, 255)) : (kind === 'hsl' ? fromHsl([share(parts[0], 360), share(parts[1]), share(parts[2])]) : colorIn(kind, parts))?.map((channel) => channel * 255);
    if (channels?.length !== 3 || !channels.every(Number.isFinite)) return undefined;
    return withAlpha(toHex([...channels, 1] as unknown as Rgba), alpha === undefined ? 1 : share(alpha));
  }
  const rgb = entryOf(PRESET_COLORS, name) ?? entryOf(SYSTEM_COLORS, name);
  return rgb ? { rgb } : undefined;
}

const withAlpha = (rgb: string, alpha: number): Color | undefined =>
  (!(alpha > 0) ? undefined : alpha >= 1 ? { rgb } : { rgb, changes: [['alpha', Math.round(alpha * 1000) / 1000]] });

export const isTransparent = (text: string | undefined): boolean => text !== undefined && /^(?:transparent|none|initial|unset|inherit)$|^(?:(?:rgb|hsl)a\(.*[,/]|[a-z]+\(.*\/)\s*(?:0+(?:\.0*)?|\.0+)%?\s*\)$/i.test(text.trim());

// ---- fonts ----

const GENERIC: Readonly<Record<string, string>> = {
  serif: 'Times New Roman', 'sans-serif': 'Arial', monospace: 'Courier New', cursive: 'Comic Sans MS', fantasy: 'Impact',
  'ui-serif': 'Times New Roman', 'ui-sans-serif': 'Arial', 'ui-monospace': 'Courier New', 'system-ui': 'Arial', '-apple-system': 'Arial', blinkmacsystemfont: 'Arial',
};

// The families in their order; those that are only a kind of font by a font of that kind.
export const cssFonts = (text: string): string[] =>
  split(text, ',').map((part) => unquote(part.trim())).filter(Boolean).map((name) => entryOf(GENERIC, name.toLowerCase()) ?? name);

export function unquote(text: string): string {
  const inner = /^(["'])([^]*)\1$/.exec(text)?.[2] ?? text;
  if (!inner.includes('\\')) return inner;
  return inner.replace(/\\([0-9a-f]{1,6})\s?|\\([^])/gi, (_, code: string | undefined, character: string | undefined) =>
    (code ? String.fromCodePoint(Math.min(Number.parseInt(code, 16), 0x10ffff)) : character === '\n' ? '' : character!));
}

// ---- short forms ----

const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const LINE_STYLE = /^(?:none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset|dot-dash|dot-dot-dash|wave|double-wave|triple|thin-thick\S*|thick-thin\S*|thick-thin-thick\S*|dash-small-gap|hairline|dot-dash-slanted|dash-dot-stroked|three-d-\S+|emboss|engrave)$/i;
const LINE_WIDTH = /^(?:thin|medium|thick|[+-]?[\d.]+[a-z]*)$/i;

function aroundOf(name: string, value: string, part = ''): [string, string][] {
  const [top = '', right = top, bottom = top, left = right] = wordsOf(value);
  return [top, right, bottom, left].map((side, i) => [`${name}-${SIDES[i]}${part}`, side]);
}

function lineOf(name: string, value: string): [string, string][] {
  let width = 'medium', style = 'none', color = 'currentcolor';
  for (const word of wordsOf(value)) {
    if (LINE_STYLE.test(word)) style = word.toLowerCase();
    else if (LINE_WIDTH.test(word)) width = word;
    else color = word;
  }
  return [[`${name}-width`, width], [`${name}-style`, style], [`${name}-color`, color]];
}

// 'italic bold 12pt/1.5 "Times New Roman", serif'. With another word before the size it says nothing.
const BEFORE_SIZE = /^(?:normal|italic|oblique|small-caps|bold|bolder|lighter|\d+|(?:(?:ultra|extra|semi)-)?(?:condensed|expanded))$/i;

function fontOf(value: string): [string, string][] {
  const match = /^((?:[a-z][a-z-]*\s+|[1-9]\d*\s+)*?)([\d.]+(?:[a-z]+|%)|(?:xx?-|xxx-)?(?:small|large)|medium|smaller|larger)(?:\s*\/\s*([\w.%]+))?\s+([^]+)$/i.exec(value.trim());
  if (!match || !wordsOf(match[1]!).every((word) => BEFORE_SIZE.test(word))) return [];
  const [, before = '', size = '', line = 'normal', family = ''] = match;
  const named = (test: RegExp): string => wordsOf(before).find((word) => test.test(word)) ?? 'normal';
  return [
    ['font-style', named(/^(?:italic|oblique)$/i)], ['font-weight', named(/^(?:bold|bolder|lighter|\d+)$/i)], ['font-variant', named(/^small-caps$/i)],
    ['font-size', size], ['line-height', line], ['font-family', family],
  ];
}

function decorationOf(value: string): [string, string][] {
  const lines: string[] = [], result: [string, string][] = [];
  for (const word of wordsOf(value.toLowerCase())) {
    if (/^(?:none|underline|overline|line-through|blink)$/.test(word)) lines.push(word);
    else if (/^(?:solid|double|dotted|dashed|wavy)$/.test(word)) result.push(['text-decoration-style', word]);
    else if (cssColor(word)) result.push(['text-decoration-color', word]);
    else if (LINE_WIDTH.test(word)) result.push(['text-decoration-thickness', word]);
  }
  return [['text-decoration-line', lines.join(' ') || 'none'], ...result];
}

function listOf(value: string): [string, string][] {
  const result: [string, string][] = [];
  for (const word of wordsOf(value)) {
    if (/^(?:inside|outside)$/i.test(word)) result.push(['list-style-position', word]);
    else if (/^url\(/i.test(word)) result.push(['list-style-image', word]);
    else result.push(['list-style-type', word]);
  }
  return result;
}

const backgroundOf = (value: string): [string, string][] => {
  const words = wordsOf(value), image = words.find((word) => /^url\(/i.test(word));
  return [['background-color', words.find((word) => cssColor(word)) ?? 'transparent'], ...(image ? [['background-image', image] as [string, string]] : [])];
};

const SHORT: Readonly<Record<string, (value: string) => [string, string][]>> = {
  margin: (value) => aroundOf('margin', value),
  padding: (value) => aroundOf('padding', value),
  'border-width': (value) => aroundOf('border', value, '-width'),
  'border-style': (value) => aroundOf('border', value, '-style'),
  'border-color': (value) => aroundOf('border', value, '-color'),
  border: (value) => SIDES.flatMap((side) => lineOf(`border-${side}`, value)),
  ...Object.fromEntries(SIDES.map((side) => [`border-${side}`, (value: string) => lineOf(`border-${side}`, value)])),
  font: fontOf,
  'text-decoration': decorationOf,
  'list-style': listOf,
  background: backgroundOf,
  'margin-inline-start': (value) => [['margin-left', value]],
  'margin-inline-end': (value) => [['margin-right', value]],
  'margin-block-start': (value) => [['margin-top', value]],
  'margin-block-end': (value) => [['margin-bottom', value]],
  'padding-inline-start': (value) => [['padding-left', value]],
  'padding-inline-end': (value) => [['padding-right', value]],
};

export function expand(name: string, value: string): readonly (readonly [string, string])[] {
  const short = entryOf(SHORT, name);
  if (!short) return [[name, value]];
  if (/^(?:inherit|initial|unset|revert)$/i.test(value)) return short(name === 'font' ? '1pt x' : 'none').map(([part]) => [part, value]);
  return short(value);
}
