// What is said of something in a sheet that the pointer rests on.
import type { FilterColumn, Sheet, Workbook } from '../model.ts';
import { plainText } from '../../core/text/text.ts';
import { cellName, parseRange } from '../refs.ts';
import type { SheetGeometry } from './geometry.ts';
import type { SheetHit } from './hit.ts';
import { PIXEL, pointsToWidth } from './sizes.ts';

const OPERATORS: Readonly<Record<string, string>> = {
  equal: 'Equals', notEqual: 'Does not equal', greaterThan: 'Is greater than', greaterThanOrEqual: 'Is greater than or equal to',
  lessThan: 'Is less than', lessThanOrEqual: 'Is less than or equal to',
};

function filterText(filter: FilterColumn | undefined): string {
  switch (filter?.type) {
    case undefined: case 'none': return '(Showing All)';
    case 'values': {
      const values = [...filter.values, ...(filter.blanks ? ['(Blanks)'] : [])].map((value) => `"${value}"`).join(', ');
      return values ? `Equals ${values}` : 'Filtered';
    }
    case 'custom': return filter.conditions.map(({ operator, value }) => `${OPERATORS[operator] ?? operator} "${value}"`).join(filter.and ? ' and ' : ' or ');
    case 'top': return `${filter.bottom ? 'Bottom' : 'Top'} ${filter.count}${filter.percent ? ' percent' : ''}`;
    case 'color': return filter.cellColor === false ? 'Filtered by font color' : 'Filtered by cell color';
    case 'icon': return 'Filtered by icon';
    case 'dynamic': return filter.kind.replace(/([a-z])([A-Z\d])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase());
  }
}

function filterAt({ filter, tables = [] }: Sheet, row: number, column: number): string {
  for (const one of [filter, ...tables.map((table) => table.filter)]) {
    const range = one && parseRange(one.range);
    if (range && range.top === row && column >= range.left && column <= range.right) return filterText(one.columns?.[column - range.left]);
  }
  return filterText(undefined);
}

export function tooltipOf(workbook: Workbook, index: number, hit: SheetHit | undefined): string | undefined {
  const sheet = workbook.sheets[index]!;
  switch (hit?.type) {
    case 'cell': return hit.link && (hit.link.link.tooltip ?? [hit.link.link.url, hit.link.link.anchor].filter(Boolean).join('#'));
    case 'filter': {
      const heading = sheet.grid.cell(hit.row, hit.column)?.value;
      const name = heading === undefined || (typeof heading === 'object' && 'error' in heading) ? cellName(hit.row, hit.column)
        : typeof heading === 'object' ? plainText(heading) : String(heading);
      return `${name}: ${filterAt(sheet, hit.row, hit.column)}`;
    }
    case 'drawing': return hit.hits.at(-1)?.drawing.link?.tooltip ?? hit.hits.at(-1)?.drawing.link?.url;
    default: return undefined;
  }
}

const rounded = (value: number): string => String(Number(value.toFixed(2)));

// While a row or a column is being sized: "Width: 8.43 (64 pixels)". Files count what is beside the text to a column's
// width, Excel's interface does not.
export function sizeText(geometry: SheetGeometry, kind: 'rows' | 'columns', points: number): string {
  if (kind === 'rows') return `Height: ${rounded(points)} (${Math.round(points / PIXEL)} pixels)`;
  const { digit } = geometry, pixels = Math.round(points / digit.points), beside = 2 * Math.ceil(digit.pixels / 4) + 1;
  const shown = pixels < digit.pixels + beside ? pixels / (digit.pixels + beside) : (pixels - beside) / digit.pixels;
  return `Width: ${rounded(points > 0 ? shown : 0)} (${pixels} pixels)`;
}

export const widthOfPoints = (geometry: SheetGeometry, points: number): number => pointsToWidth(points, geometry.digit);
