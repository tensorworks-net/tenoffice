// What the style of a table gives to its cells. The cells' own formats go over it.
import { entryOf } from '../../../core/entries.ts';
import type { CellRange } from '../../grid.ts';
import { MAX_ROWS } from '../../grid.ts';
import type { CellFormat, Sheet, SheetTable, TableStyle, Workbook } from '../../model.ts';
import { parseRange } from '../../refs.ts';
import { type Axis, axisOf } from '../axis.ts';
import { memoize } from '../memo.ts';
import { RangeIndex } from '../ranges.ts';
import { formatOfParts, type PartPlace, stripeAt, stripeSizes } from './parts.ts';
import { presetStyle } from './presets.ts';

// The style of a name, whether it is the workbook's or built in.
export const tableStyle = ({ tableStyles }: Pick<Workbook, 'tableStyles'>, name: string | undefined): TableStyle | undefined =>
  (name === undefined ? undefined : entryOf(tableStyles, name) ?? presetStyle(name));

export type StyleSource = (row: number, column: number) => CellFormat | undefined;

const NONE = {};

// What the tables of a sheet give to its cells.
export const tableFormats = (workbook: Workbook, sheet: Sheet): StyleSource | undefined =>
  (sheet.tables?.length ? sourceOf(sheet.tables, workbook.tableStyles ?? NONE, sheet.grid.rowInfos) : undefined);

const sourceOf = memoize((tables: readonly SheetTable[], tableStyles: NonNullable<Workbook['tableStyles']>, rows: Sheet['grid']['rowInfos']): StyleSource => {
  // Stripes count the rows that can be seen: each is 1 high.
  const visible = axisOf(MAX_ROWS, 1, rows.filter(({ info }) => info.hidden).map(({ at, count }) => [at, count, 0]));
  const index = new RangeIndex(tables.flatMap((table) => {
    const range = parseRange(table.range), style = tableStyle({ tableStyles }, table.style?.name);
    return range && style ? [{ range, value: formatsOf(table, range, style, visible) }] : [];
  }));
  return (row, column) => index.at(row, column).at(-1)?.value(row, column);
});

function formatsOf(table: SheetTable, range: CellRange, style: TableStyle, visible: Axis): StyleSource {
  const options = table.style ?? {}, hasHeader = table.header !== false, hasTotals = table.totals === true;
  const firstRow = range.top + Number(hasHeader), lastRow = range.bottom - Number(hasTotals), before = visible.start(firstRow);
  const rowStripes = stripeSizes(style, 'firstRowStripe', 'secondRowStripe');
  const columnStripes = stripeSizes(style, 'firstColumnStripe', 'secondColumnStripe');
  const known = new Map<string, CellFormat | undefined>();
  const stripes = options.rowStripes === true, bands = options.columnStripes === true;

  return (row, column) => {
    const top = row === range.top, bottom = row === range.bottom, left = column === range.left, right = column === range.right;
    const header = hasHeader && top, totals = hasTotals && bottom, data = !header && !totals;
    const stripe = data && stripes ? stripeAt(visible.start(row) - before, rowStripes) : undefined;
    const band = data && bands ? stripeAt(column - range.left, columnStripes) : undefined;
    const isFirstRow = row === firstRow, isLastRow = row === lastRow;
    const key = [top, bottom, left, right, isFirstRow, isLastRow, stripe?.second, stripe?.starts, stripe?.ends, band?.second, band?.starts, band?.ends]
      .map(Number).join();
    if (known.has(key)) return known.get(key);
    const places: PartPlace[] = [{ part: 'wholeTable', top, bottom, left, right }];
    if (band) places.push({ part: band.second ? 'secondColumnStripe' : 'firstColumnStripe', top: isFirstRow, bottom: isLastRow, left: band.starts, right: band.ends || right });
    if (stripe) places.push({ part: stripe.second ? 'secondRowStripe' : 'firstRowStripe', top: stripe.starts, bottom: stripe.ends || isLastRow, left, right });
    if (options.lastColumn && right) places.push({ part: 'lastColumn', top, bottom, left: true, right });
    if (options.firstColumn && left) places.push({ part: 'firstColumn', top, bottom, left, right: true });
    if (header) places.push({ part: 'headerRow', top, bottom: true, left, right });
    if (totals) places.push({ part: 'totalRow', top: true, bottom, left, right });
    if (header && left && options.firstColumn) places.push({ part: 'firstHeaderCell', top, bottom: true, left, right: true });
    if (header && right && options.lastColumn) places.push({ part: 'lastHeaderCell', top, bottom: true, left: true, right });
    if (totals && left && options.firstColumn) places.push({ part: 'firstTotalCell', top: true, bottom, left, right: true });
    if (totals && right && options.lastColumn) places.push({ part: 'lastTotalCell', top: true, bottom, left: true, right });
    const format = formatOfParts(style, places);
    known.set(key, format);
    return format;
  };
}
