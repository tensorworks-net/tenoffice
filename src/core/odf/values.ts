// The kinds of value OpenDocument's attributes hold: lengths with their unit, percentages, booleans, colors.
import type { Color, ColorChange, ThemeColorName } from '../color.ts';
import type { ColorMap } from '../drawing/theme.ts';
import { entryOf } from '../entries.ts';
import { child, elements, xml, type XmlElement } from '../package/xml.ts';
import { parseLength } from '../units.ts';

export type Attributes = Readonly<Record<string, string>>;
export type Mutable<T> = { -readonly [K in keyof T]: T[K] };

// To so many decimals. Adding 0 makes 0 of -0.
export const round = (value: number, decimals = 4): number => Math.round(value * 10 ** decimals) / 10 ** decimals + 0;

// In points, to a ten-thousandth, which is less than any unit files use. So what is read is written back as the same number.
export function length(text: string | undefined): number | undefined {
  const points = parseLength(text);
  return points === undefined ? undefined : round(points);
}
export const toLength = (points: number): string => `${round(points)}pt`;

export function number(text: string | undefined): number | undefined {
  const value = text === undefined || text.trim() === '' ? NaN : Number(text);
  return Number.isFinite(value) ? value : undefined;
}
export function integer(text: string | undefined): number | undefined {
  const value = text === undefined ? NaN : Number.parseInt(text, 10);
  return Number.isFinite(value) ? value : undefined;
}

// How many there are of something: none at least, and no more than makes sense.
export const amount = (text: string | undefined, most: number): number | undefined => { const value = integer(text); return value === undefined ? undefined : Math.min(Math.max(value, 0), most); };

// '50%' as 0.5
export function percent(text: string | undefined): number | undefined {
  const value = text?.trim().endsWith('%') ? Number.parseFloat(text) : NaN;
  return Number.isFinite(value) ? round(value / 100, 6) : undefined;
}
export const toPercent = (fraction: number): string => `${round(fraction * 100)}%`;

export const boolean = (text: string | undefined): boolean | undefined => (text === 'true' ? true : text === 'false' ? false : undefined);
export const toBoolean = (value: boolean | undefined): string | undefined => (value === undefined ? undefined : value ? 'true' : 'false');

// Degrees clockwise. Without a unit an angle is in degrees, or in tenths of them, as `tenths` says; counterclockwise.
export function angle(text: string | undefined, tenths = false): number | undefined {
  const match = /^\s*([+-]?[\d.]+(?:e[+-]?\d+)?)\s*(deg|grad|rad|(?!\s))\s*$/i.exec(text ?? '');
  if (!match) return undefined;
  const value = Number(match[1]) * { deg: 1, grad: 0.9, rad: 180 / Math.PI, '': tenths ? 0.1 : 1 }[match[2]!.toLowerCase()]!;
  return Number.isFinite(value) ? round((((-value) % 360) + 360) % 360) : undefined;
}

// ---- durations and dates ----

const DURATION = /^(-)?P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:[.,]\d+)?)S)?)?$/;

// 'PT1H30M' in seconds. Years and months are as long as they are on average.
export function duration(text: string | undefined): number | undefined {
  const match = DURATION.exec(text?.trim() ?? '');
  if (!match) return undefined;
  const [years, months, days, hours, minutes, seconds] = match.slice(2).map((part) => Number(part?.replace(',', '.') ?? 0)) as [number, number, number, number, number, number];
  return (match[1] ? -1 : 1) * ((years * 365.25 + months * 30.4375 + days) * 86400 + hours * 3600 + minutes * 60 + seconds);
}
export function toDuration(seconds: number): string {
  const total = Math.abs(seconds), hours = Math.floor(total / 3600), minutes = Math.floor((total - hours * 3600) / 60);
  const pad = (value: number): string => String(value).padStart(2, '0');
  const rest = round(total - hours * 3600 - minutes * 60, 9);
  return `${seconds < 0 ? '-' : ''}PT${pad(hours)}H${pad(minutes)}M${rest < 10 ? '0' : ''}${rest}S`;
}

// ---- tables of words ----

export interface Words<T extends string | number> {
  read(text: string | undefined): T | undefined;
  write(value: T | undefined): string | undefined;
}
// What the file says ↔ what the model says. Where several words mean the same, the first is written.
export function words<T extends string | number>(table: Readonly<Record<string, T>>): Words<T> {
  const back = new Map<T, string>();
  for (const [theirs, ours] of Object.entries(table)) if (!back.has(ours)) back.set(ours, theirs);
  return {
    read: (text) => (text === undefined ? undefined : entryOf(table, text)),
    write: (value) => (value === undefined ? undefined : back.get(value)),
  };
}

// ---- colors ----

// '#1f4e79'. 'transparent' and what is no color at all give nothing.
export function color(text: string | undefined): Color | undefined {
  const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(text?.trim() ?? '')?.[1];
  return hex ? { rgb: (hex.length === 3 ? hex.replace(/./g, '$&$&') : hex).toUpperCase() } : undefined;
}

// LibreOffice adds an element saying which color of the theme it is, and what was done to it. The attribute has what came of it.
const THEME_COLORS = words<ThemeColorName>({
  dark1: 'dk1', light1: 'lt1', dark2: 'dk2', light2: 'lt2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4',
  accent5: 'accent5', accent6: 'accent6', hyperlink: 'hlink', 'followed-hyperlink': 'folHlink',
});
const ALIASES: Readonly<Record<string, ThemeColorName>> = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };
const CHANGES = words<string>({ lummod: 'lumMod', lumoff: 'lumOff' });
const WHOLE = 10_000;

export function complexColor(parent: XmlElement | undefined, name: string): Color | undefined {
  const element = child(parent, name);
  const theme = THEME_COLORS.read(element?.attributes['loext:theme-type']);
  if (!theme) return undefined;
  const changes: ColorChange[] = [];
  for (const { attributes } of elements(element, 'loext:transformation')) {
    const type = attributes['loext:type'], change = CHANGES.read(type), value = number(attributes['loext:value']);
    if (value === undefined) continue;
    // Its tint and shade are how far it goes to white or black, Word's what is left of the color.
    if (type === 'tint' || type === 'shade') changes.push([type === 'tint' ? 'themeTint' : 'themeShade', round(1 - value / WHOLE)]);
    else if (change) changes.push([change, value / WHOLE]);
  }
  return changes.length ? { theme, changes } : { theme };
}

// Nothing for colors that are not the theme's, or changed in ways that cannot be said. `map`: that of the slide's master.
export function writeComplexColor(color: Color | undefined, name: string, map?: ColorMap): XmlElement | undefined {
  if (!color || !('theme' in color)) return undefined;
  const theme = THEME_COLORS.write(map?.[color.theme] ?? ALIASES[color.theme] ?? color.theme);
  const changes = (color.changes ?? []).filter(([change]) => !change.startsWith('alpha')).map(sayable); // how opaque it is is said elsewhere
  if (!theme || changes.includes(undefined)) return undefined;
  return xml(name, { 'loext:theme-type': theme, 'loext:color-type': 'theme' }, changes.map((change) => change && xml('loext:transformation', { 'loext:type': change[0], 'loext:value': Math.round(change[1] * WHOLE) })));
}

function sayable([name, value]: ColorChange): readonly [type: string, value: number] | undefined {
  if (name === 'themeTint') return ['tint', 1 - value];
  if (name === 'themeShade') return ['shade', 1 - value];
  if (name === 'tintShade') return value < 0 ? ['shade', -value] : ['tint', value];
  const type = CHANGES.write(name);
  return type ? [type, value] : undefined;
}

// ---- names ----

// Names of styles are NCNames: what else is in one is written as '_20_'.
export const encodeName = (name: string): string =>
  name.replace(/[^\p{L}\p{N}.-]/gu, (character) => `_${character.codePointAt(0)!.toString(16)}_`).replace(/^(?=[\p{N}.-])/u, '_');
export const decodeName = (name: string): string =>
  name.replace(/_([0-9a-f]{1,6})_/gi, (whole, hex: string) => {
    const code = Number.parseInt(hex, 16);
    return code >= 0x20 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

export const isName = (text: string): boolean => /^[\p{L}_][\p{L}\p{N}_.-]*$/u.test(text);

// An object without the properties that are undefined.
export function defined<T extends object>(object: { [K in keyof T]: T[K] | undefined }): T {
  const result = {} as { [K in keyof T]: unknown };
  for (const key in object) if (object[key] !== undefined) result[key] = object[key];
  return result as T;
}

// A color with an opacity among its changes, unless it is opaque.
export const withOpacity = (color: Color, opacity: number | undefined): Color =>
  (opacity === undefined || opacity >= 1 ? color : { ...color, changes: [...(color.changes ?? []), ['alpha', Math.max(0, opacity)]] });
export const opacityOf = (color: Color): number => color.changes?.reduce((alpha, [name, value]) => (name === 'alpha' ? value : name === 'alphaMod' ? alpha * value : name === 'alphaOff' ? alpha + value : alpha), 1) ?? 1;
