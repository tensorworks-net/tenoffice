// How cells look, in the numbers that the binary formats have for it, from Excel 2 to xlsb.
import type { Color, ThemeColorName } from '../../core/color.ts';
import type { UnderlineStyle } from '../../core/text/properties.ts';
import type { CellAlign, CellBorder, CellFont } from '../model.ts';
import type { Reader, Writer } from '../../core/ole/biff/bytes.ts';

export const PATTERNS = [
  'none', 'solid', 'mediumGray', 'darkGray', 'lightGray', 'darkHorizontal', 'darkVertical', 'darkDown', 'darkUp', 'darkGrid',
  'darkTrellis',
  'lightHorizontal', 'lightVertical', 'lightDown', 'lightUp', 'lightGrid', 'lightTrellis', 'gray125', 'gray0625',
] as const;
export const LINES = [
  'none', 'thin', 'medium', 'dashed', 'dotted', 'thick', 'double', 'hair', 'mediumDashed', 'dashDot', 'mediumDashDot',
  'dashDotDot', 'mediumDashDotDot', 'slantDashDot',
] as const satisfies readonly CellBorder['style'][];
export const HORIZONTAL = ['general', 'left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'] as const;
export const VERTICAL = ['top', 'center', 'bottom', 'justify', 'distributed'] as const;
export const READING_ORDER = ['context', 'ltr', 'rtl'] as const;
export const SCRIPTS = ['normal', 'super', 'sub'] as const;

// ---- colors ----

// The first two of each pair change places between files and what Excel's own list says.
export const THEME_COLORS: readonly ThemeColorName[] = [
  'lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink',
];
const ALIASES: Partial<Record<ThemeColorName, ThemeColorName>> = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };
export const themeIndex = (name: ThemeColorName): number => Math.max(0, THEME_COLORS.indexOf(ALIASES[name] ?? name));

export const AUTO_COLOR = 0, INDEXED = 1, RGB = 2, THEMED = 3;
export const FOREGROUND = 64, BACKGROUND = 65, AUTOMATIC = 0x7fff; // places in the palette that are the system's

const hex = (value: number): string => value.toString(16).padStart(2, '0').toUpperCase();
export const rgbText = (red: number, green: number, blue: number): string => hex(red) + hex(green) + hex(blue);

// A color of one of the kinds above. `value` is a place in the palette or the theme, or the bytes red, green, blue.
export function colorOf(kind: number, value: number, tint = 0): Color | undefined {
  const base: Color | undefined = kind === INDEXED ? { indexed: value }
    : kind === RGB ? { rgb: rgbText(value & 255, (value >> 8) & 255, (value >> 16) & 255) }
      : kind === THEMED ? { theme: THEME_COLORS[value] ?? 'dk1' } : undefined;
  return base && tint ? { ...base, changes: [['tintShade', tint]] } : base;
}

// Tints are kept in 16 bits. What is closest to a number of few digits was that number.
export function readTint(value: number): number {
  const tint = value / 32767;
  for (const digits of [2, 3, 4]) {
    const rounded = Number(tint.toFixed(digits));
    if (Math.abs(Math.round(rounded * 32767) - value) <= 1) return rounded;
  }
  return tint;
}

export const tintOf = (color: Color): number => color.changes?.find(([name]) => name === 'tintShade')?.[1] ?? 0;
export const rgbValue = (rgb: string): number => {
  const value = parseInt(rgb, 16) || 0;
  return ((value & 255) << 16) | (value & 0xff00) | ((value >> 16) & 255);
};

// ---- fonts ----

export function underlineOf(code: number): Pick<CellFont, 'underline' | 'accounting'> {
  const underline = (['none', 'single', 'double'] as const)[code & 0x0f];
  return underline && code ? { underline, ...(code & 0x20 && { accounting: true }) } : {};
}
export function underlineCode({
  underline, accounting,
}: { readonly underline?: UnderlineStyle; readonly accounting?: boolean }): number {
  return !underline || underline === 'none' ? 0 : (/double/i.test(underline) ? 2 : 1) | (accounting ? 0x20 : 0);
}

// ---- alignment ----

export const readRotation = (code: number): CellAlign['rotation'] =>
  code === 0 || (code > 180 && code !== 255) ? undefined : code === 255 ? 'stacked' : code > 90 ? 90 - code : code;
export const rotationCode = (rotation: CellAlign['rotation']): number =>
  (rotation === undefined ? 0 : rotation === 'stacked' ? 255 : Math.round(rotation < 0 ? 90 - rotation : rotation));

// ---- gradients ----

export interface GradientParts {
  readonly angle?: number;
  readonly box?: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number };
}

export function readGradient(reader: Reader): GradientParts {
  const isBox = reader.u32() === 1, angle = reader.f64();
  const left = reader.f64(), right = reader.f64(), top = reader.f64(), bottom = reader.f64();
  return isBox ? { box: { left, right, top, bottom } } : angle ? { angle } : {};
}
export function writeGradient(out: Writer, { angle = 0, box }: GradientParts): Writer {
  return out.u32(box ? 1 : 0).f64(angle).f64(box?.left ?? 0).f64(box?.right ?? 0).f64(box?.top ?? 0).f64(box?.bottom ?? 0);
}

// ---- table styles ----

// The parts of a table that a style can format, by their numbers.
export const TABLE_PARTS = [
  'wholeTable', 'headerRow', 'totalRow', 'firstColumn', 'lastColumn', 'firstRowStripe', 'secondRowStripe', 'firstColumnStripe',
  'secondColumnStripe',
  'firstHeaderCell', 'lastHeaderCell', 'firstTotalCell', 'lastTotalCell', 'firstSubtotalColumn', 'secondSubtotalColumn',
  'thirdSubtotalColumn',
  'firstSubtotalRow', 'secondSubtotalRow', 'thirdSubtotalRow', 'blankRow', 'firstColumnSubheading', 'secondColumnSubheading',
  'thirdColumnSubheading',
  'firstRowSubheading', 'secondRowSubheading', 'thirdRowSubheading', 'pageFieldLabels', 'pageFieldValues',
] as const;

// ---- named styles ----

const accents = [1, 2, 3, 4, 5, 6].flatMap((n) => [`Accent${n}`, `20% - Accent${n}`, `40% - Accent${n}`, `60% - Accent${n}`]);
// The styles that every file may have, by number. Those of the outline's levels are followed by the level.
export const BUILTIN_STYLES: readonly string[] = [
  'Normal', 'RowLevel_', 'ColLevel_', 'Comma', 'Currency', 'Percent', 'Comma [0]', 'Currency [0]', 'Hyperlink',
  'Followed Hyperlink', 'Note', 'Warning Text',
  'Emphasis 1', 'Emphasis 2', 'Emphasis 3', 'Title', 'Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Input', 'Output',
  'Calculation', 'Check Cell',
  'Linked Cell', 'Total', 'Good', 'Bad', 'Neutral', ...accents, 'Explanatory Text',
];
