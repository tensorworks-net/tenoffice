// Values as VML writes them in attributes and in `style`, which is CSS. What makes no sense is undefined.
import { PRESET_COLORS, SYSTEM_COLORS } from '../../color-names.ts';
import { entryOf } from '../../entries.ts';
import { emu, parseLength } from '../../units.ts';

export type Style = ReadonlyMap<string, string>;

export function readStyle(text: string | undefined): Style {
  const style = new Map<string, string>();
  for (const [, name, value] of (text ?? '').matchAll(/(?<![\w-])([\w-]+)\s*:\s*((?:"[^"]*"|'[^']*'|[^;"']+)*)/g)) style.set(name!.toLowerCase(), value!.trim());
  return style;
}

export const truth = (text: string | undefined): boolean | undefined =>
  (text === undefined ? undefined : /^(t|true|1|on|)$/i.test(text.trim()) ? true : /^(f|false|0|off)$/i.test(text.trim()) ? false : undefined);

// A number, or '32768f': 65536ths.
export function fraction(text: string | undefined): number | undefined {
  const match = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(f|%|(?!\s))\s*$/i.exec(text ?? '');
  return match ? Number(match[1]) / (match[2] === '%' ? 100 : match[2] ? 65_536 : 1) : undefined;
}

// Degrees, or '-5898240fd'.
export function degrees(text: string | undefined): number | undefined {
  const match = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(fd|(?!\s))\s*$/i.exec(text ?? '');
  return match ? Number(match[1]) / (match[2] ? 65_536 : 1) : undefined;
}

// Points. Numbers without a unit are pixels in places and sizes, and EMU elsewhere.
export function length(text: string | undefined, plain: 'px' | 'emu' = 'emu'): number | undefined {
  const match = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(emu|(?!\s))\s*$/i.exec(text ?? '');
  return match && (match[2] || plain === 'emu') ? emu(Number(match[1])) : parseLength(text, plain === 'px' ? 'px' : 'pt');
}

// 'a,,c': each value, undefined where there is none.
export const list = (text: string | undefined): (string | undefined)[] => (text === undefined ? [] : text.split(',').map((value) => value.trim() || undefined));
export const pair = <T>(text: string | undefined, read: (value: string | undefined) => T | undefined): readonly [T | undefined, T | undefined] => {
  const [x, y] = text?.includes(',') ? list(text) : (text ?? '').trim().split(/\s+/);
  return [read(x), read(y)];
};

export const number = (text: string | undefined): number | undefined => {
  const value = text === undefined ? NaN : Number.parseFloat(text);
  return Number.isNaN(value) ? undefined : value;
};

// ---- colors ----

// Other colors of the shape and what may be done to them, by the numbers that they have in the binary drawings.
const OF_SHAPE: Readonly<Record<string, number>> = { fill: 0xf0, lineorfill: 0xf1, line: 0xf2, shadow: 0xf3, this: 0xf4, fillback: 0xf5, lineback: 0xf6, fillthenline: 0xf7 };
const CHANGES: Readonly<Record<string, number>> = { darken: 1, lighten: 2, add: 3, subtract: 4, reversesubtract: 5 };
const OTHER = 0x10000000;

// '#ff0000', 'red', 'red [10]' with its number in a palette, which is of no use as the color is there as well, or 'fill
// darken(118)'. In the form that ../art/color.ts reads.
export function readColor(text: string | undefined): number | undefined {
  const [, name = '', change = '', amount] = /^\s*(#?\w+)(?:\s+(\w+)\((\d+)\))?/.exec(text?.toLowerCase() ?? '') ?? [];
  const other = entryOf(OF_SHAPE, name);
  if (other !== undefined) return (OTHER | (Number(amount ?? 0) << 16) | ((entryOf(CHANGES, change) ?? 0) << 8) | other) >>> 0;
  const hex = name.startsWith('#') ? name.slice(1) : entryOf(PRESET_COLORS, name) ?? entryOf(SYSTEM_COLORS, name);
  const full = hex?.length === 3 ? hex.replace(/./g, '$&$&') : hex;
  if (!full || !/^[\da-f]{6}$/i.test(full)) return undefined;
  const value = parseInt(full, 16);
  return ((value & 255) << 16) | (value & 0xff00) | (value >> 16);
}
