// The colors and icons that cells show, for sorting and filtering by them. What only conditional formats give is known if
// there are fonts, which looking them up needs.
import { resolveColor, toHex, type Color } from '../../core/color.ts';
import { formatOf, mergeFormat, resolveFormat } from '../format.ts';
import type { CellRange } from '../grid.ts';
import { conditionsIn } from '../layout/conditions/rules.ts';
import type { CellFormat, Workbook } from '../model.ts';
import { valuesOf, type EditContext } from './selection.ts';

export interface CellColors {
  readonly fill?: string;                  // 'RRGGBB'
  readonly font?: string;                  // absent: automatic
  readonly icon?: { readonly set: string; readonly icon: number };
}

export function colorsIn(
  workbook: Workbook, index: number, range: CellRange, context: EditContext,
): (row: number, column: number) => CellColors {
  const { calculation, fonts, now } = context, sheet = workbook.sheets[index]!, values = valuesOf(workbook, context), hex = hexOf(workbook);
  const environment = fonts && { fonts, ...(calculation && { cells: calculation }), ...(now && { now }) };
  const conditions = environment && conditionsIn(workbook, index, range, environment);
  return (row, column) => {
    const marks = conditions?.(row, column, values.value(index, row, column)), own = resolveFormat(workbook, formatOf(sheet, row, column));
    return { ...colorsOf(marks?.format ? mergeFormat(own, marks.format) : own, hex), ...(marks?.icon && { icon: marks.icon }) };
  };
}

export const hexOf = ({ theme, palette }: Workbook) =>
  (color: Color): string => toHex(resolveColor(color, { theme: theme.colors, ...(palette && { palette }) }));

export function colorsOf({ fill, font }: CellFormat, hex: (color: Color) => string): Pick<CellColors, 'fill' | 'font'> {
  const color = fill?.type === 'pattern' && fill.pattern === 'solid' ? fill.color : undefined;
  return { ...(color && { fill: hex(color) }), ...(font?.color && !('auto' in font.color) && { font: hex(font.color) }) };
}
