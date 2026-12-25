// What the rows and columns of a pivot table stand for, for those who look for one of its numbers: GETPIVOTDATA.
import type { CellRange } from '../grid.ts';
import type { PivotFunction, PivotLine, PivotTable, PivotValue, Workbook } from '../model.ts';
import { entryOf } from '../../core/entries.ts';
import { parseRange } from '../refs.ts';
import { axesOf, captionOf, dataNames, settingsOf } from './fields.ts';
import { VALUES } from './values.ts';

export interface PivotAxes {
  readonly range: CellRange;               // of the whole table, without the filters above it
  readonly top: number;                    // the cell of the first row and column of numbers
  readonly left: number;
  readonly rows: readonly PivotAxisLine[];
  readonly columns: readonly PivotAxisLine[];
  readonly data: readonly PivotAxisData[]; // what is measured; one of them is not named by any line
}
export interface PivotAxisLine {
  readonly items: readonly { readonly field: string; readonly value: PivotValue; readonly text: string }[]; // from the outermost field on
  readonly data?: number;
  readonly kind?: PivotLine['kind']; // of totals, and of empty rows
  readonly function?: PivotFunction; // of a subtotal that is not made as the data
}
export interface PivotAxisData {
  readonly name: string;                   // 'Sum of Price'
  readonly field: string;                  // 'Price'
}

// Undefined for a table that has not been worked out, whose cells say nothing.
export function pivotAxes({ pivotCaches = {}, calculation: { date1904 } }: Workbook, pivot: PivotTable): PivotAxes | undefined {
  const { body, cache = '', dataFields = [] } = pivot,
    range = parseRange(pivot.range),
    fields = entryOf(pivotCaches, cache)?.fields;
  if (!body || !range || !fields) return undefined;
  const linesOf = (lines: readonly PivotLine[], axis: readonly number[]): PivotAxisLine[] => {
    const own = axis
      .filter((field) => field !== VALUES)
      .map((field) => ({ field: fields[field]?.name ?? '', about: fields[field], settings: settingsOf(pivot, fields, field) }));
    return lines.map(({ items = [], ...line }) => ({
      ...line,
      items: items.flatMap((value, i) => {
        const { field, about, settings } = own[i] ?? {};
        return field === undefined
          ? []
          : [{ field, value, text: captionOf(value, settings ?? {}, about, { date1904: date1904 === true }) }];
      }),
    }));
  };
  const axes = axesOf(pivot), names = dataNames(pivot, fields);
  return {
    range,
    top: range.top + body.top,
    left: range.left + body.left,
    rows: linesOf(body.rows, axes.rows),
    columns: linesOf(body.columns, axes.columns),
    data: dataFields.map(({ field }, i) => ({ name: names[i]!, field: fields[field]?.name ?? '' })),
  };
}
