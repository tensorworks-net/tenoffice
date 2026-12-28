// The numbered colors: 24 that every drawing has, and more of its own. And what color a cell says.
import type { Color } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import type { CellPlace } from '../formula/parse.ts';
import type { VisioDocument } from '../model.ts';
import type { SheetView } from './sheets.ts';

const COLORS = ('000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 E6E6E6 CDCDCD B3B3B3 9A9A9A 808080 666666 4D4D4D 333333 1A1A1A').split(' ');

export const drawingColor = ({ colors }: VisioDocument, index: number): string => `#${entryOf(colors, String(index)) ?? COLORS[index] ?? COLORS[0]}`;

// Undefined where there is no such cell. `through` is the cell that says how much one sees through it.
export function colorAt(view: SheetView, place: CellPlace | string, through?: CellPlace | string): Color | undefined {
  const value = view.value(place);
  if (value === undefined || value === '') return undefined;
  const text = typeof value === 'string' && /^#[\dA-Fa-f]{6}$/.test(value) ? value : drawingColor(view.page.common.drawing, view.number(place)), clear = through === undefined ? 0 : view.number(through);
  return { rgb: text.slice(1).toUpperCase(), ...(clear > 0 && { changes: [['alpha', Math.max(0, 1 - clear)]] }) };
}
