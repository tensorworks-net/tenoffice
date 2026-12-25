// GROUPBY and PIVOTBY: summaries by the values of some columns.
import type { CellError } from '../../model.ts';
import { keyText, toLogical } from '../coerce.ts';
import { type At, type Functions, fnAt, integer, matrix, omittable, raw, toMatrix } from '../signature.ts';
import { isError, Lambda, Matrix, type Result, VALUE, type Value } from '../values.ts';
import { compareForSort } from './array.ts';

interface Group {
  readonly key: readonly Value[];          // what it has in the columns it is grouped by; shorter for subtotals
  readonly rows: readonly number[];
}

function groupsOf(fields: Matrix, rows: readonly number[], depth = fields.columns): Group[] {
  const groups = new Map<string, { key: Value[]; rows: number[] }>();
  for (const row of rows) {
    const key = fields.row(row).slice(0, depth);
    const text = key.map(keyText).join('\0');
    const group = groups.get(text);
    if (group) group.rows.push(row);
    else groups.set(text, { key, rows: [row] });
  }
  return [...groups.values()];
}

// Sorted by its columns, from 1. Beyond the fields, a number means one of the summaries; negative is descending.
function sorted(groups: Group[], orders: readonly number[], fields: number, summary: (group: Group, index: number) => Value): Group[] {
  const keys = [...orders.filter(Boolean), ...Array.from({ length: fields }, (_, i) => i + 1)];
  const valueOf = (group: Group, order: number): Value => (Math.abs(order) <= fields ? group.key[Math.abs(order) - 1] ?? null : summary(group, Math.abs(order) - fields - 1));
  return groups.sort((a, b) => {
    for (const order of keys) {
      const result = compareForSort(valueOf(a, order), valueOf(b, order), order < 0);
      if (result) return result;
    }
    return 0;
  });
}

// With subtotals for the leading fields and a grand total; a negative depth puts them first.
function withTotals(groups: readonly Group[], fields: Matrix, depth: number): Group[] {
  const levels = Math.min(Math.abs(depth) - 1, fields.columns - 1);
  const nest = (list: readonly Group[], level: number): Group[] => {
    if (level > levels) return [...list];
    const parts = new Map<string, Group[]>();
    for (const group of list) {
      const text = keyText(group.key[level - 1]!);
      parts.set(text, [...parts.get(text) ?? [], group]);
    }
    return [...parts.values()].flatMap((part) => {
      const total: Group = { key: part[0]!.key.slice(0, level), rows: part.flatMap((group) => group.rows) };
      const inner = nest(part, level + 1);
      return depth < 0 ? [total, ...inner] : [...inner, total];
    });
  };
  const list = nest(groups, 1);
  if (!depth) return list;
  const all: Group = { key: [], rows: groups.flatMap((group) => group.rows) };
  return depth < 0 ? [all, ...list] : [...list, all];
}

const labels = (group: Group, count: number, grand: string): Value[] =>
  (group.key.length || count === 0 ? [...group.key, ...new Array<Value>(count - group.key.length).fill('')] : [grand, ...new Array<Value>(count - 1).fill('')]);

interface Source {
  readonly rows: readonly number[];        // that are not headings and pass the filter
  readonly heads: boolean;                 // the first row has the names of the columns
  readonly showHeads: boolean;
}

// `levels`: there are groups within groups. Unless told otherwise, headings are shown only for these.
function sourceOf(fields: Matrix, values: Matrix, headers: number | undefined, filter: Matrix | undefined, levels: boolean): Source | CellError {
  if (fields.rows !== values.rows || (filter && filter.size !== fields.rows)) return VALUE;
  const heads = headers === undefined ? typeof values.at(0, 0) === 'string' && typeof values.at(1, 0) === 'number' : headers === 1 || headers === 3;
  const rows: number[] = [];
  for (let row = heads ? 1 : 0; row < Math.max(fields.height, values.height); row++) {
    if (filter && toLogical(filter.columns === 1 ? filter.at(row, 0) : filter.at(0, row)) !== true) continue;
    rows.push(row);
  }
  return { rows, heads, showHeads: headers === undefined ? heads && levels : headers >= 2 };
}

interface Summary {
  readonly count: number;                  // of columns
  of(rows: readonly number[], index: number, whole?: readonly number[]): Value;
}

// A function of two arguments also gets the values of the whole that its part is of.
function summarizer(at: At, values: Matrix, call: Result, everything: readonly number[]): Summary | CellError {
  if (!(call instanceof Lambda)) return isError(call) ? call : VALUE;
  const column = (rows: readonly number[], index: number): Matrix => Matrix.column(rows.map((row) => values.at(row, index)));
  return {
    count: values.columns,
    of(rows, index, whole = everything) {
      const args = call.fewest > 1 ? [column(rows, index), column(whole, index)] : [column(rows, index)];
      const result = toMatrix(call.call(args), at);
      return isError(result) ? result : result.size === 1 ? result.at(0, 0) : { error: '#CALC!' };
    },
  };
}

const orderList = (orders: Matrix | undefined): number[] => (orders ? orders.values.map((value) => Math.trunc(Number(value)) || 0) : []);

export const functions: Functions = {
  GROUPBY: fnAt([matrix, matrix, raw, omittable(integer), omittable(integer), omittable(matrix), omittable(matrix), omittable(integer)],
    (at, fields, values, run, headers, depth = 1, orders, filter) => {
      const source = sourceOf(fields, values, headers, filter, fields.columns > 1);
      if (isError(source)) return source;
      if (!source.rows.length) return { error: '#CALC!' };
      const summary = summarizer(at, values, run, source.rows);
      if (isError(summary)) return summary;
      const groups = sorted(groupsOf(fields, source.rows), orderList(orders), fields.columns, (group, index) => summary.of(group.rows, index));
      const lines = withTotals(groups, fields, depth).map((group) => [
        ...labels(group, fields.columns, Math.abs(depth) > 1 ? 'Grand Total' : 'Total'),
        ...Array.from({ length: summary.count }, (_, index) => summary.of(group.rows, index)),
      ]);
      const heads: Value[] = source.heads ? [...fields.row(0), ...values.row(0)]
        : [...Array.from({ length: fields.columns }, (_, i) => `Row Field ${i + 1}`), ...Array.from({ length: values.columns }, (_, i) => `Value ${i + 1}`)];
      return Matrix.from(source.showHeads ? [heads, ...lines] : lines);
    }),

  PIVOTBY: fnAt([matrix, matrix, matrix, raw, omittable(integer), omittable(integer), omittable(matrix), omittable(integer), omittable(matrix), omittable(matrix), omittable(integer)],
    (at, rowFields, columnFields, values, run, headers, rowDepth = 1, rowOrders, columnDepth = 1, columnOrders, filter, relative = 0) => {
      const source = sourceOf(rowFields, values, headers, filter, rowFields.columns > 1 || columnFields.columns > 1);
      if (isError(source)) return source;
      if (columnFields.rows !== rowFields.rows) return VALUE;
      if (!source.rows.length) return { error: '#CALC!' };
      const summary = summarizer(at, values, run, source.rows);
      if (isError(summary)) return summary;
      const byRow = sorted(groupsOf(rowFields, source.rows), orderList(rowOrders), rowFields.columns, (group, index) => summary.of(group.rows, index));
      const byColumn = sorted(groupsOf(columnFields, source.rows), orderList(columnOrders), columnFields.columns, (group, index) => summary.of(group.rows, index));
      const across = withTotals(byColumn, columnFields, columnDepth), down = withTotals(byRow, rowFields, rowDepth);
      const blank = new Array<Value>(rowFields.columns).fill('');
      const indices = Array.from({ length: summary.count }, (_, i) => i);
      const top = Array.from({ length: columnFields.columns }, (_, level): Value[] => [
        ...blank,
        ...across.flatMap((group) => indices.map(() => labels(group, columnFields.columns, Math.abs(columnDepth) > 1 ? 'Grand Total' : 'Total')[level]!)),
      ]);
      if (source.showHeads) {
        const names = source.heads ? values.row(0) : indices.map((i) => `Value ${i + 1}`);
        top.push([...(source.heads ? rowFields.row(0) : blank), ...across.flatMap(() => names)]);
      }
      const lines = down.map((row) => {
        const own = new Set(row.rows);
        return [
          ...labels(row, rowFields.columns, Math.abs(rowDepth) > 1 ? 'Grand Total' : 'Total'),
          ...across.flatMap((column) => {
            const both = column.rows.filter((one) => own.has(one));
            const whole = relative === 0 ? column.rows : relative === 1 ? row.rows : source.rows;
            return indices.map((index) => (both.length ? summary.of(both, index, whole) : ''));
          }),
        ];
      });
      return Matrix.from([...top, ...lines]);
    }),
};
