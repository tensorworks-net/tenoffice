// The numbered colors: 24 that every drawing has, and more of its own. And what color a cell says, and which cell says a color.
import { resolveColor, toHex, type Color, type ColorContext, type Rgba } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import type { CellPlace } from '../formula/parse.ts';
import type { Cell, VisioDocument } from '../model.ts';
import type { SheetView } from './sheets.ts';

const COLORS = ('000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 E6E6E6 CDCDCD B3B3B3 9A9A9A 808080 666666 4D4D4D 333333 1A1A1A').split(' ');

export function paletteColor({ colors }: VisioDocument, index: number): string | undefined {
  const rgb = entryOf(colors, String(index)) ?? COLORS[index];
  return rgb === undefined ? undefined : '#' + rgb;
}
export const drawingColor = (drawing: VisioDocument, index: number): string => paletteColor(drawing, index) ?? '#000000';

// Undefined where there is no such cell. `through` is the cell that says how much one sees through it.
export function colorAt(view: SheetView, place: CellPlace | string, through?: CellPlace | string): Color | undefined {
  const value = view.value(place);
  if (value === undefined || value === '') return undefined;
  const text = typeof value === 'string' && /^#[\dA-Fa-f]{6}$/.test(value) ? value : drawingColor(view.page.common.drawing, view.number(place)), clear = through === undefined ? 0 : view.number(through);
  return { rgb: text.slice(1).toUpperCase(), ...(clear > 0 && { changes: [['alpha', Math.max(0, 1 - clear)]] }) };
}

// The colors of a theme by the names that all applications here have for them, and by those that Visio's formulas have. The
// second dark and light one mean nothing to these: they are the first color of the variant here, and that of the page.
const NAMED: Readonly<Record<string, string>> = {
  dk1: 'Dark', tx1: 'Dark', lt1: 'Light', bg1: 'Light', dk2: 'VariantColor1', tx2: 'VariantColor1', lt2: 'BackgroundColor', bg2: 'BackgroundColor',
  accent1: 'AccentColor', accent2: 'AccentColor2', accent3: 'AccentColor3', accent4: 'AccentColor4', accent5: 'AccentColor5', accent6: 'AccentColor6',
};
const rgb = (color: string): Color => ({ rgb: color });
export const plainColor = (color: Rgba): Color => ({ rgb: toHex(color), ...(color[3] < 1 && { changes: [['alpha', color[3]]] }) });
// What they stand for in a drawing that has no theme.
export const USUAL_COLORS: NonNullable<ColorContext['theme']> = {
  dk1: rgb('1F2D42'), lt1: rgb('FFFFFF'), dk2: rgb('2F6FD0'), lt2: rgb('FFFFFF'), accent1: rgb('2F6FD0'), accent2: rgb('2F8A5B'), accent3: rgb('AD6B12'), accent4: rgb('7A5CC0'), accent5: rgb('C94A4A'), accent6: rgb('247F8F'), hlink: rgb('2F6FD0'), folHlink: rgb('7A5CC0'),
};

// One of a theme goes on with it. How much one sees through a color is in another cell.
export function colorCell(color: Color): Cell {
  const [red, green, blue] = resolveColor(color, { theme: USUAL_COLORS }), value = `#${toHex([red, green, blue, 1]).toLowerCase()}`, name = 'theme' in color ? entryOf(NAMED, color.theme) : undefined;
  if (name === undefined || !('theme' in color)) return { value };
  const [r, g, b] = resolveColor({ theme: color.theme }, { theme: USUAL_COLORS }), base = `THEMEVAL("${name}",RGB(${r},${g},${b}))`, changes = (color.changes ?? []).filter(([change]) => !change.startsWith('alpha'));
  const [first, second, ...more] = changes, percent = (part: number): number => Math.round(part * 1000) / 10;
  if (!first) return { value, formula: base };
  if (first[0] !== 'lumMod' || more.length || (second && (second[0] !== 'lumOff' || Math.abs(first[1] + second[1] - 1) > 0.01))) return { value };
  return { value, formula: second ? `MSOTINT(${base},${percent(second[1])})` : `MSOSHADE(${base},${percent(1 - first[1])})` };
}
