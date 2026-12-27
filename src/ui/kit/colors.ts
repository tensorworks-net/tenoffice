// The colors to choose from: those of the theme, lighter and darker, as Office offers them, and some that are always the same. A
// document keeps the name of a color of its theme, so that it changes with it; how the lighter ones are written each kind has its own way.
import { type Color, type ColorChange, type ColorContext, type ThemeColorName, resolveColor, toHex, toHsl } from '../../core/color.ts';

export interface Swatch {
  readonly label: string;
  readonly css: string;
  readonly color: Color;
}
export interface Palette {
  readonly theme: readonly (readonly Swatch[])[]; // rows of ten
  readonly standard: readonly Swatch[];
  css(color: Color): string;
}

// `by` is from -1, black, to 1, white.
export type Shade = (by: number) => readonly ColorChange[];
export const SHADES: Readonly<Record<'word' | 'sheets' | 'slides', Shade>> = {
  word: (by) => [by > 0 ? ['themeTint', byte(1 - by)] : ['themeShade', byte(1 + by)]],
  sheets: (by) => [['tintShade', by]],
  slides: (by) => (by > 0 ? [['lumMod', 1 - by], ['lumOff', by]] : [['lumMod', 1 + by]]),
};
const byte = (value: number): number => Math.round(value * 255) / 255;

const NAMES: readonly (readonly [ThemeColorName, string])[] = [
  ['bg1', 'Background 1'], ['tx1', 'Text 1'], ['bg2', 'Background 2'], ['tx2', 'Text 2'],
  ['accent1', 'Accent 1'], ['accent2', 'Accent 2'], ['accent3', 'Accent 3'], ['accent4', 'Accent 4'], ['accent5', 'Accent 5'], ['accent6', 'Accent 6'],
];
const STEPS: readonly (readonly [upTo: number, steps: readonly number[]])[] = [
  [0, [0.5, 0.35, 0.25, 0.15, 0.05]], [0.2, [0.9, 0.75, 0.5, 0.25, 0.1]], [0.8, [0.8, 0.6, 0.4, -0.25, -0.5]], [0.999, [-0.1, -0.25, -0.5, -0.75, -0.9]], [1, [-0.05, -0.15, -0.25, -0.35, -0.5]],
];
const STANDARD: readonly (readonly [string, string])[] = [
  ['C00000', 'Dark red'], ['FF0000', 'Red'], ['FFC000', 'Orange'], ['FFFF00', 'Yellow'], ['92D050', 'Light green'], ['00B050', 'Green'], ['00B0F0', 'Light blue'], ['0070C0', 'Blue'], ['002060', 'Dark blue'], ['7030A0', 'Purple'],
];

export function paletteOf(context: ColorContext, shade: Shade): Palette {
  const css = (color: Color): string => {
    const [red, green, blue, alpha] = resolveColor(color, context);
    return alpha < 1 ? `rgb(${red} ${green} ${blue} / ${alpha})` : `#${toHex([red, green, blue, 1]).slice(0, 6)}`;
  };
  const swatch = (color: Color, label: string): Swatch => ({ color, label, css: css(color) });
  const columns = NAMES.map(([theme, name]) => {
    const [red, green, blue] = resolveColor({ theme }, context), [, , light] = toHsl([red / 255, green / 255, blue / 255]);
    const [, steps] = STEPS.find(([upTo]) => light <= upTo) ?? STEPS.at(-1)!;
    return [swatch({ theme }, name), ...steps.map((by) => swatch({ theme, changes: shade(by) }, `${name}, ${by > 0 ? 'lighter' : 'darker'} ${Math.round(Math.abs(by) * 100)}%`))];
  });
  return {
    theme: columns[0]!.map((_, row) => columns.map((column) => column[row]!)),
    standard: STANDARD.map(([rgb, name]) => swatch({ rgb }, name)),
    css,
  };
}

// What somebody types: 1f2a3d, #abc.
export function colorFrom(text: string): Color | undefined {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1];
  return digits === undefined ? undefined : { rgb: (digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits).toUpperCase() };
}
