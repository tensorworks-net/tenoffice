// What the style of a pivot table gives to its cells. What kind of row or column each is, a heading, a subtotal, a grand
// total, is in the table's definition: `rowItems` and `colItems` have an entry for each.
import { attribute, child, elements, parseXml, type XmlElement } from '../../../core/package/xml.ts';
import type { CellRange } from '../../grid.ts';
import type { CellFormat, PivotTable, Sheet, TableStyle, Workbook } from '../../model.ts';
import { parseRange } from '../../refs.ts';
import { memoize } from '../memo.ts';
import { RangeIndex } from '../ranges.ts';
import { formatOfParts, type PartPlace, stripeAt, stripeSizes } from './parts.ts';
import { type StyleSource, tableStyle } from './tables.ts';

// A row or column of the table's body.
interface Item {
  readonly kind: 'data' | 'subtotal' | 'grand' | 'blank';
  readonly depth: number;                  // of the field that it is about: 0 is the outermost
}

interface Shape {
  readonly range: CellRange;
  readonly headerRows: number;             // above the values
  readonly labelColumns: number;           // to the left of them
  readonly rows: readonly Item[];
  readonly columns: readonly Item[];
  readonly rowFields: number;
  readonly columnFields: number;
  readonly pages: CellRange | undefined;   // the filters above the table
}

const NONE = {};

export const pivotFormats = (workbook: Workbook, sheet: Sheet): StyleSource | undefined =>
  (sheet.pivots?.length ? sourceOf(sheet.pivots, workbook.tableStyles ?? NONE) : undefined);

const sourceOf = memoize((pivots: readonly PivotTable[], tableStyles: NonNullable<Workbook['tableStyles']>): StyleSource => {
  const index = new RangeIndex(pivots.flatMap((pivot) => {
    const style = tableStyle({ tableStyles }, pivot.style?.name), shape = style && shapeOf(pivot);
    if (!style || !shape) return [];
    const { range, pages } = shape, value = formatsOf(pivot, shape, style);
    return [{ range, value }, ...(pages ? [{ range: pages, value }] : [])];
  }));
  return (row, column) => index.at(row, column)[0]?.value(row, column);
});

function shapeOf(pivot: PivotTable): Shape | undefined {
  const range = parseRange(pivot.range);
  if (!range) return undefined;
  let root: XmlElement | undefined;
  try {
    root = pivot.xml === undefined ? undefined : parseXml(pivot.xml);
  } catch { /* damaged: the simplest shape will do */ }
  const location = child(root, 'x:location'), count = (name: string, usual: number): number => Number(attribute(location, name) ?? usual);
  const headerRows = Math.max(1, count('firstDataRow', 1)), pageRows = count('rowPageCount', 0), pageColumns = count('colPageCount', 1);
  return {
    range, headerRows, labelColumns: Math.max(1, count('firstDataCol', 1)),
    rows: itemsOf(child(root, 'x:rowItems')), columns: itemsOf(child(root, 'x:colItems')),
    rowFields: pivot.rowFields?.length ?? 0, columnFields: pivot.columnFields?.length ?? 0,
    pages: pageRows > 0 && range.top > pageRows
      ? { top: range.top - 1 - pageRows, bottom: range.top - 2, left: range.left, right: range.left + pageColumns * 3 - 2 } : undefined,
  };
}

const itemsOf = (list: XmlElement | undefined): Item[] => [...elements(list, 'x:i')].map((item) => {
  const type = attribute(item, 't') ?? 'data';
  const depth = Number(attribute(item, 'r') ?? 0) + Math.max(0, [...elements(item, 'x:x')].length - 1);
  return { kind: type === 'data' ? 'data' : type === 'grand' ? 'grand' : type === 'blank' ? 'blank' : 'subtotal', depth };
});

const ORDINALS = ['first', 'second', 'third'];
const ordinal = (depth: number): string => ORDINALS[Math.min(depth, 2)]!;

function formatsOf(pivot: PivotTable, shape: Shape, style: TableStyle): StyleSource {
  const { range, headerRows, labelColumns, rows, columns, rowFields, columnFields, pages } = shape, options = pivot.style ?? {};
  const rowStripes = stripeSizes(style, 'firstRowStripe', 'secondRowStripe');
  const columnStripes = stripeSizes(style, 'firstColumnStripe', 'secondColumnStripe');
  const known = new Map<string, CellFormat | undefined>();
  const firstRow = range.top + headerRows, firstColumn = range.left + labelColumns;

  const placesOf = (row: number, column: number): PartPlace[] => {
    if (pages && row <= pages.bottom) {
      const at = { top: row === pages.top, bottom: row === pages.bottom, left: true, right: true }, which = (column - pages.left) % 3;
      return which === 2 ? [] : [{ part: which ? 'pageFieldValues' : 'pageFieldLabels', ...at }];
    }
    const top = row === range.top, bottom = row === range.bottom, left = column === range.left, right = column === range.right;
    const places: PartPlace[] = [{ part: 'wholeTable', top, bottom, left, right }];
    const rowItem = rows[row - firstRow], columnItem = columns[column - firstColumn], inBody = row >= firstRow;
    const inLabels = column < firstColumn;
    const wholeRow = { top: true, bottom: true, left, right }, wholeColumn = { top, bottom, left: true, right: true };
    if (inLabels && options.rowHeaders) places.push({ part: 'firstColumn', top, bottom, left, right: column === firstColumn - 1 });
    if (!inBody && options.columnHeaders) {
      places.push({ part: 'headerRow', top, bottom: row === firstRow - 1, left, right });
      if (inLabels) places.push({ part: 'firstHeaderCell', top, bottom: row === firstRow - 1, left, right: column === firstColumn - 1 });
      else if (row > range.top && columnFields > 1 && columnItem?.kind === 'data' && row - range.top - 1 < Math.min(columnFields - 1, 3)) {
        places.push({ part: `${ordinal(row - range.top - 1)}ColumnSubheading`, ...wholeRow });
      }
    }
    if (inBody && rowItem) {
      const isOutermost = rowItem.depth < rowFields - 1;
      if (rowItem.kind === 'grand') places.push({ part: 'totalRow', ...wholeRow });
      else if (rowItem.kind === 'blank') places.push({ part: 'blankRow', ...wholeRow });
      else if (rowItem.kind === 'subtotal') places.push({ part: `${ordinal(rowItem.depth)}SubtotalRow`, ...wholeRow });
      else if (isOutermost && options.rowHeaders) places.push({ part: `${ordinal(rowItem.depth)}RowSubheading`, ...wholeRow });
      if (options.rowStripes && rowItem.kind === 'data' && !isOutermost) {
        const stripe = stripeAt(row - firstRow, rowStripes);
        places.push({ part: stripe.second ? 'secondRowStripe' : 'firstRowStripe', top: stripe.starts, bottom: stripe.ends, left, right });
      }
    }
    if (!inLabels && columnItem && columnFields > 0) {
      if (columnItem.kind === 'grand') places.push({ part: 'lastColumn', ...wholeColumn });
      else if (columnItem.kind === 'subtotal') places.push({ part: `${ordinal(columnItem.depth)}SubtotalColumn`, ...wholeColumn });
    }
    if (inBody && !inLabels && options.columnStripes && (!columnItem || columnItem.kind === 'data')) {
      const stripe = stripeAt(column - firstColumn, columnStripes);
      places.push({ part: stripe.second ? 'secondColumnStripe' : 'firstColumnStripe', top: row === firstRow, bottom, left: stripe.starts, right: stripe.ends || right });
    }
    return places;
  };
  return (row, column) => {
    const places = placesOf(row, column);
    const key = places.map(({ part, top, bottom, left, right }) => `${part}${Number(top)}${Number(bottom)}${Number(left)}${Number(right)}`).join();
    if (!known.has(key)) known.set(key, formatOfParts(style, places));
    return known.get(key);
  };
}
