// The eight colors of a slide before there were themes (SlideSchemeColorSchemeAtom, MS-PPT 2.4.17): background, text,
// shadows, titles, fills and three accents, of which the last two became those of links. A theme is made of them, and
// the map that says which of its colors mean which.
import { luminance, parseRgb, resolveColor, toHex, type Color } from '../../core/color.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import type { ColorMap, Theme, ThemeFont, ThemeSlot } from '../../core/drawing/theme.ts';
import { colorOf, PATTERN, PICTURE, type ArtProps } from '../../core/ole/art/index.ts';
import type { OleRecord } from '../../core/ole/records.ts';
import type { FontNames } from '../../core/text/properties.ts';
import { SCHEME, T } from './names.ts';

export type Scheme = readonly string[];    // RRGGBB, in the order of SCHEME

const COLORS = 8;
const OF_SLIDE = 1;

export function readScheme(list: readonly OleRecord[]): Scheme | undefined {
  const record = list.find(({ type, instance }) => type === T.ColorScheme && instance === OF_SLIDE);
  if (!record || record.data.length < COLORS * 4) return undefined;
  return Array.from({ length: COLORS }, (_, i) => Array.from(record.data.subarray(i * 4, i * 4 + 3), (value) => value.toString(16).toUpperCase().padStart(2, '0')).join(''));
}

export const schemeColor = (index: number): Color | undefined => (SCHEME[index] ? { theme: SCHEME[index] } : undefined);

// The scheme with the color that the background really has, which may be none of its own: that of the fill, or what a gradient begins with.
// PowerPoint 2021 takes the back color of a pattern, and for a picture that of the scheme, whatever color the fill says besides; not so
// for a texture (measured by the shadows that it gives to text).
export function schemeOn(background: ArtProps | undefined, scheme: Scheme): Scheme {
  if (!background || background.fillType === PICTURE) return scheme;
  const color = colorOf(background.fillType === PATTERN ? 'fillBackColor' : 'fillColor', background, schemeColor);
  return [toHex(resolveColor(color, { theme: colorsOf(scheme), map: mapOf(scheme) })), ...scheme.slice(1)];
}

export const sameScheme = (a: Scheme, b: Scheme | undefined): boolean => a.join() === b?.join();

// The colors that text and backgrounds are named by, in the theme's words: the darker of the background and the text is
// a dark one there, so on a dark background the map swaps them.
const LIGHT = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' } as const, DARK = { bg1: 'dk2', tx1: 'lt1', bg2: 'dk1', tx2: 'lt2' } as const;
const REST = { accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6', hlink: 'hlink', folHlink: 'folHlink' } as const;

export function mapOf(scheme: Scheme): ColorMap {
  const [background, text] = scheme.map((color) => luminance(parseRgb(color)));
  return { ...(background! < text! ? DARK : LIGHT), ...REST };
}

const channels = (color: string, change: (value: number) => number): string =>
  color.replace(/../g, (value) => Math.round(Math.min(255, Math.max(0, change(parseInt(value, 16))))).toString(16).toUpperCase().padStart(2, '0'));
// How PowerPoint makes the accents that a scheme has not got.
const lighter = (color: string): string => channels(color, (value) => 170 + 85 * (value / 255) ** 1.87);
const darker = (color: string): string => channels(color, (value) => value * 0.9);

export function colorsOf(scheme: Scheme): Theme['colors'] {
  const map = mapOf(scheme), colors: Partial<Record<ThemeSlot, string>> = {};
  for (const [i, name] of SCHEME.entries()) colors[map[name] ?? 'dk1'] = scheme[i]!;
  Object.assign(colors, { accent3: lighter(scheme[0]!), accent4: darker(scheme[1]!), accent5: lighter(scheme[4]!), accent6: darker(scheme[5]!) });
  return Object.fromEntries(Object.entries(colors).map(([slot, rgb]) => [slot, { rgb }])) as unknown as Theme['colors'];
}

// Shapes say all of their looks themselves, so the theme's own are Office's.
export function themeOf(scheme: Scheme, name: string, title: FontNames = {}, body = title): Theme {
  const font = ({ latin = 'Arial', looks }: FontNames): ThemeFont => ({ latin, eastAsian: '', complex: '', ...(looks?.latin && { looks: { latin: looks.latin } }) });
  return { ...OFFICE_THEME, name, colors: colorsOf(scheme), major: font(title), minor: font(body) };
}

export const DEFAULT_SCHEME: Scheme = ['FFFFFF', '000000', '808080', '000000', '00CC99', '3333CC', 'CCCCFF', 'B2B2B2'];
