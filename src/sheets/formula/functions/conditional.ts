// Functions that count, add or compare only what meets conditions, and those that do it in a table with headings.
import { MAX_ROWS } from '../../grid.ts';
import type { CellError } from '../../model.ts';
import { cellName, prefixName } from '../../refs.ts';
import { sameText, toText } from '../coerce.ts';
import { sameArea } from '../graph.ts';
import { any, type At, closedBook, type Functions, fnAt, liveReference, onceAgain, optional, type Param, range, variadicAt } from '../signature.ts';
import { tokenize } from '../tokens.ts';
import { columnCounts } from '../totals.ts';
import { type Area, areaSize, beyond, DIV0, heightOf, isError, Matrix, NUM, Reference, type Result, VALUE, type Value, widthOf } from '../values.ts';
import { type Criterion, criterion, keyOf, longKey } from './criteria.ts';
import * as series from './series.ts';

interface Condition { readonly area: Area; readonly criterion: Criterion }
type Statistic = 'sum' | 'average' | 'max' | 'min';
interface Target { readonly area: Area; readonly statistic: Statistic }

// Conditions which all accept an empty cell. Count the entire rectangle less the cells that fail.
// When several conditions reject the same position, only the first one subtracts it.
function countWithBlanks({ book }: At, conditions: readonly Condition[]): number {
  let count = areaSize(conditions[0]!.area);
  for (let i = 0; i < conditions.length; i++) {
    const { area, criterion } = conditions[i]!;
    book.each(area, (value, row, column) => {
      if (criterion.test(value)) return;
      for (let j = 0; j < i; j++) {
        const other = conditions[j]!, { sheet, top, left } = other.area;
        if (!other.criterion.test(book.read(sheet, top + row - area.top, left + column - area.left))) return;
      }
      count--;
    });
  }
  return count;
}

// Start with a selective criterion and test the others at the same offset. Accumulate in column order
// without keeping lists of every match or of every number. An empty cell never contributes a number.
function matching(at: At, conditions: readonly Condition[], target?: Target): number | CellError {
  const first = conditions[0]?.area;
  if (!first || conditions.some(({ area }) => heightOf(area) !== heightOf(first) || widthOf(area) !== widthOf(first))) return VALUE;
  const exact = conditions.find((condition) => condition.criterion.key !== undefined);
  const start = exact ?? conditions.find((condition) => !condition.criterion.test(null));
  if (!start && !target) return countWithBlanks(at, conditions);
  const others = conditions.filter((condition) => condition !== start);
  const meets = (row: number, column: number): boolean => {
    for (const { area, criterion } of others)
      if (!criterion.test(at.book.read(area.sheet, area.top + row, area.left + column))) return false;
    return true;
  };
  let total = 0, count = 0, failure: CellError | undefined;
  const add = (value: Value): boolean => {
    if (isError(value)) {
      failure = value;
      return true;
    }
    if (typeof value !== 'number') return false;
    if (target!.statistic === 'max') total = count ? Math.max(total, value) : value;
    else if (target!.statistic === 'min') total = count ? Math.min(total, value) : value;
    else total += value;
    count++;
    return false;
  };
  if (start) {
    const { area, criterion: { key, test } } = start;
    const accept = (row: number, column: number): boolean => {
      if (!meets(row, column)) return false;
      if (target) return add(at.book.read(target.area.sheet, target.area.top + row, target.area.left + column));
      count++;
      return false;
    };
    const found = key === undefined ? undefined : indexed(at, area, key);
    if (found) {
      const { offsets, length } = found, height = heightOf(area);
      if (!target && !others.length) return length;
      if (target && !others.length && area.left === area.right && length >= STEP && target.area.sheet < at.book.workbook.sheets.length)
        return runningTarget(at, target, found);
      for (let i = 0; i < length; i++) {
        const offset = offsets[i]!;
        if (accept(offset % height, Math.floor(offset / height))) break;
      }
    } else at.book.each(area, (value, row, column) => test(value) && accept(row - area.top, column - area.left));
  } else if (target) {
    // All conditions match blanks. The target can extend beyond the last used cell of every criterion,
    // or even live on a different sheet. SUMIF takes its shape from the criterion and its origin from the target.
    const { sheet, top, left } = target.area;
    const extent = { sheet, top, left, bottom: top + heightOf(first) - 1, right: left + widthOf(first) - 1 };
    at.book.each(extent, (value, row, column) => meets(row - top, column - left) && add(value));
  }
  if (failure) return failure;
  if (!target) return count;
  return target.statistic === 'average' ? count ? total / count : DIV0 : total;
}

// Offsets by value in column order. Filled-down formulas such as COUNTIF(A$1:A9,A9) can share the
// index of their column. Extend it only as far as requested, without reading unrelated pending cells.
type Index = Map<string, number[]>;
interface ColumnIndex { readonly top: number; bottom: number; readonly index: Index }
interface Indexed { readonly offsets: readonly number[]; readonly length: number }

function insert(index: Index, key: string | undefined, offset: number): void {
  if (key === undefined) return;
  const list = index.get(key);
  if (list) list.push(offset);
  else index.set(key, [offset]);
}

function indexed(at: At, area: Area, key: string, strict = false): Indexed | undefined {
  const { book } = at, height = heightOf(area);
  if (area.left === area.right && height >= 64 && area.sheet < book.workbook.sheets.length) {
    const columns = book.remember({ ...area, top: 0, bottom: MAX_ROWS - 1 }, strict ? 'typed columns' : 'conditional columns', (): ColumnIndex[] => []);
    const column = columns.find(({ top }) => top === area.top);
    if (!column) {
      // On the first search a direct scan will do. Bound storage when a sliding window changes its first row.
      if (columns.length === 4) columns.shift();
      columns.push({ top: area.top, bottom: area.top - 1, index: new Map() });
      return undefined;
    }
    if (column.bottom < area.bottom) {
      book.each({ ...area, top: column.bottom + 1 }, (value, row) => {
        const entry = strict && typeof value === 'string' ? 't' + value.toLowerCase() : keyOf(value, book.date1904);
        insert(column.index, entry, row - area.top);
        column.bottom = row; // a later pending cell can interrupt this scan
      });
      column.bottom = area.bottom;
    }
    const offsets = column.index.get(key) ?? [];
    if (!offsets.length || offsets.at(-1)! < height) return { offsets, length: offsets.length };
    // Evaluation can start below the current cell and move up the sheet.
    let low = 0, high = offsets.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (offsets[middle]! < height) low = middle + 1;
      else high = middle;
    }
    return { offsets, length: low };
  }
  if (strict) return undefined;
  const index = onceAgain(at, area, 'cells', () => {
    const index: Index = new Map();
    book.each(area, (value, row, column) => {
      insert(index, keyOf(value, book.date1904), (column - area.left) * height + row - area.top);
    });
    return index;
  });
  if (!index) return undefined;
  const offsets = index.get(key) ?? [];
  return { offsets, length: offsets.length };
}

// A running SUMIF can have thousands of matches per row. Keep checkpoints in
// their original order. A target edit drops the column cache. An edit of the
// conditions replaces the offsets array, so it also starts a fresh series.
const STEP = 64;
interface ResultSoFar { readonly length: number; readonly count: number; readonly total: number; readonly least: number; readonly greatest: number }
interface Series {
  readonly top: number;
  readonly blocks: ResultSoFar[];
  latest: ResultSoFar;
  failure?: { readonly at: number; readonly value: CellError };
}

function runningTarget({ book }: At, { area: { sheet, top, left }, statistic }: Target, { offsets, length }: Indexed): number | CellError {
  const cache = book.remember({ sheet, left, right: left, top: 0, bottom: MAX_ROWS - 1 }, 'conditional totals', () => new WeakMap<readonly number[], Series>());
  let series = cache.get(offsets);
  if (!series || series.top !== top) {
    const initial = { length: 0, count: 0, total: 0, least: Infinity, greatest: -Infinity };
    series = { top, blocks: [initial], latest: initial };
    cache.set(offsets, series);
  }
  if (series.failure && series.failure.at < length) return series.failure.value;
  const block = series.blocks[Math.floor(length / STEP)] ?? series.blocks.at(-1)!;
  const start = series.latest.length <= length && series.latest.length >= block.length ? series.latest : block;
  let { count, total, least, greatest } = start;
  for (let i = start.length; i < length; i++) {
    const value = book.read(sheet, top + offsets[i]!, left);
    if (isError(value)) {
      series.failure = { at: i, value };
      return value;
    }
    if (typeof value === 'number') {
      total += value;
      count++;
      if (value < least) least = value;
      if (value > greatest) greatest = value;
    }
    if (i + 1 === series.blocks.length * STEP) series.blocks.push({ length: i + 1, count, total, least, greatest });
  }
  series.latest = { length, count, total, least, greatest };
  if (statistic === 'max') return count ? greatest : 0;
  if (statistic === 'min') return count ? least : 0;
  return statistic === 'average' ? count ? total / count : DIV0 : total;
}

// Equal inclusive bounds ask for one numeric value, excluding numeric strings.
// A literal numeric prefix and matching length select its exact text spelling.
// Neither test can use the ordinary COUNTIF index, which combines the two.
function pairedCount(at: At, pairs: readonly (Reference | Value)[]): number | undefined {
  const [a, one, b, two] = pairs;
  if (!(a instanceof Reference) || !(b instanceof Reference) || a.areas.length !== 1 || b.areas.length !== 1 ||
      typeof one !== 'string' || typeof two !== 'string' || longKey(one, at) || longKey(two, at)) return undefined;
  const area = a.areas[0]!;
  if (area.left !== area.right || heightOf(area) < STEP || !sameArea(area, b.areas[0]!)) return undefined;
  let key: string | undefined;
  if (((one.startsWith('>=') && two.startsWith('<=')) || (one.startsWith('<=') && two.startsWith('>='))) && one.slice(2) === two.slice(2)) {
    key = keyOf(one.slice(2), at.book.date1904);
    if (!key?.startsWith('n')) return undefined;
  } else {
    const [prefix, size] = one.endsWith('*') ? [one, two] : [two, one];
    if (prefix.length !== size.length + 1 || !/^[0-9.+-]+\*$/.test(prefix) || !/^\?+$/.test(size)) return undefined;
    key = 't' + prefix.slice(0, -1);
  }
  return indexed(at, area, key, true)?.length;
}

function conditionsOf(at: At, pairs: readonly (Reference | Value)[]): Condition[] | CellError {
  const list: Condition[] = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const place = pairs[i];
    if (!(place instanceof Reference) || place.areas.length !== 1 || i + 1 >= pairs.length) return VALUE;
    const key = pairs[i + 1] as Value;
    if (longKey(key, at)) return VALUE;
    list.push({ area: place.areas[0]!, criterion: criterion(key, at.book.date1904) });
  }
  return list;
}

type Summary = (list: readonly number[]) => Result;
const none = (summary: Summary): Summary => (list) => (list.length ? summary(list) : 0);

const pair: readonly Param<Reference | Value>[] = [liveReference, any];

const one = (statistic: Statistic) => fnAt([liveReference, any, optional(liveReference)], (at, where, wanted, what = where) => {
  const conditions = conditionsOf(at, [where, wanted]);
  return isError(conditions) ? conditions : matching(at, conditions, { area: what.areas[0]!, statistic });
}, { reaches: ([where, , what]) => (where?.[0] && what?.[0] ? beyond(what[0], heightOf(where[0]), widthOf(where[0])) : []) });
const many = (statistic: Statistic) => variadicAt([liveReference], pair, (at, what, ...pairs) => {
  const conditions = conditionsOf(at, pairs);
  if (isError(conditions)) return conditions;
  const [area] = what.areas;
  if (!area || !conditions.length || heightOf(area) !== heightOf(conditions[0]!.area) || widthOf(area) !== widthOf(conditions[0]!.area)) return VALUE;
  return matching(at, conditions, { area, statistic });
});
const count = (at: At, pairs: readonly (Reference | Value)[]): Value => {
  if (pairs.length === 4) {
    const paired = pairedCount(at, pairs);
    if (paired !== undefined) return paired;
  }
  const [where, test] = pairs;
  if (pairs.length === 2 && where instanceof Reference && where.areas.length === 1 && (test === '=' || test === '<>' || test === '')) {
    const area = where.areas[0]!, known = columnCounts(at.book, area);
    if (known) return test === '<>' ? known.occupied : areaSize(area) - (test === '=' ? known.occupied : known.nonblank);
  }
  const conditions = conditionsOf(at, pairs);
  return isError(conditions) ? conditions : matching(at, conditions);
};

// COUNTBLANK includes the empty string. Avoid materializing the bounding box of a sparse sheet.
const blankRange: Param<Area | Matrix> = {
  ...range,
  convert: (value, at) => {
    const area = value instanceof Reference && value.areas.length === 1 ? value.areas[0] : undefined;
    if (area && closedBook(area, at)) return VALUE;
    return area && area.sheet < at.book.workbook.sheets.length ? area : range.convert(value, at);
  },
};

// ---- databases: tables with a heading, and conditions in another ----

// The values of a field in the rows that meet the conditions. Conditions in a row go together; any of the rows will do.
const toTruth = (value: Value): boolean => value === true || (typeof value === 'number' && value !== 0);

function records(at: At, table: Matrix, field: Value, conditions: Matrix, where: Reference, data: Reference): readonly Value[] | CellError {
  // Trimming whole columns can scan all the stored values. Do it once per query.
  const height = table.trimmed().rows;
  if (height < 2 || conditions.rows < 2) return VALUE;
  const heads = table.row(0).map((head) => (head === null ? '' : String(toText(head)).trim()));
  const headed = (name: Value): number => (name === null || isError(name) ? -1 : heads.findIndex((head) => head !== '' && sameText(head, String(toText(name)).trim())));
  const column = field === null ? -1 : typeof field === 'string' ? headed(field) : Math.trunc(Number(field)) - 1;
  if (field !== null && (column < 0 || column >= table.columns)) return VALUE;
  const [area] = where.areas, [home] = data.areas;
  // The headings can be used like names: =Age<7.
  const withLabels = (formula: string): string => tokenize(formula).map(({ type, text }) => {
    const index = type === 'name' && home ? headed(text) : -1, known = index < 0 ? undefined : at.book.evaluate(text, at);
    return isError(known) && known.error === '#NAME?' ? prefixName({ sheet: at.book.workbook.sheets[home!.sheet]!.name }) + cellName(home!.top + 1, home!.left + index) : text;
  }).join('');
  const rows = conditions.trimmed();
  const tests: ((row: number) => boolean)[] = [];
  for (let line = 1; line < Math.max(2, rows.rows); line++) {
    const parts: ((row: number) => boolean)[] = [];
    for (let i = 0; i < rows.columns; i++) {
      const wanted = rows.at(line, i);
      if (wanted === null) continue;
      const index = headed(rows.at(0, i));
      if (index >= 0) {
        const { test } = criterion(wanted, at.book.date1904, true);
        parts.push((row) => test(table.at(row, index)));
        continue;
      }
      // Under no heading of the table: a formula about its first row, to be asked of each.
      const formula = area && at.book.formulaAt(area.sheet, area.top + line, area.left + i);
      if (formula !== undefined) {
        const base = { row: area!.top + line, column: area!.left + i }, asked = withLabels(formula);
        parts.push((row) => at.book.evaluate(asked, { ...at, sheet: area!.sheet, row: base.row + row - 1, column: base.column }, base) === true);
      } else if (!toTruth(wanted)) parts.push(() => false);
    }
    tests.push((row) => parts.every((test) => test(row)));
  }
  const list: Value[] = [];
  for (let row = 1; row < height; row++) if (tests.some((test) => test(row))) list.push(column < 0 ? 1 : table.at(row, column));
  return list;
}

// Only an omitted field counts whole records. A reference to a blank cell asks for column zero.
const fieldOf: Param<Value> = { ...any, convert: (v, at) => v === undefined ? null : any.convert(v, at) ?? 0 };
const database = (summary: (values: readonly Value[]) => Result, counts = false) => fnAt([liveReference, fieldOf, liveReference], (at, data, field, where) => {
  const table = range.convert(data, at), conditions = range.convert(where, at);
  if (!(table instanceof Matrix)) return table;
  if (!(conditions instanceof Matrix)) return conditions;
  if (isError(field)) return field;
  if (field === null && !counts) return VALUE;
  const list = records(at, table, field, conditions, where, data);
  return isError(list) ? list : summary(list);
});
const databaseNumbers = (summary: Summary) => database((list) => list.find(isError) ?? summary(list.filter((value) => typeof value === 'number')));

export const functions: Functions = {
  COUNTIF: fnAt([liveReference, any], (at, where, wanted) => count(at, [where, wanted])),
  COUNTIFS: variadicAt([], pair, (at, ...pairs) => count(at, pairs)),
  COUNTBLANK: fnAt([blankRange], ({ book }, values) => {
    if (!(values instanceof Matrix)) {
      let blanks = areaSize(values);
      const known = columnCounts(book, values);
      if (known) return blanks - known.nonblank;
      book.each(values, (value) => { if (value !== '') blanks--; });
      return blanks;
    }
    let blanks = values.rest === null || values.rest === '' ? values.size - values.values.length : 0;
    for (const value of values.values) if (value === null || value === '') blanks++;
    return blanks;
  }),
  SUMIF: one('sum'),
  AVERAGEIF: one('average'),
  SUMIFS: many('sum'),
  AVERAGEIFS: many('average'),
  MAXIFS: many('max'),
  MINIFS: many('min'),

  DSUM: databaseNumbers(series.sum),
  DAVERAGE: databaseNumbers(series.mean),
  DCOUNT: database((list) => list.filter((value) => typeof value === 'number').length, true),
  DCOUNTA: database((list) => list.filter((value) => value !== null).length, true),
  DGET: database((list) => {
    const [first, second] = list.filter((value) => value !== null);
    return second !== undefined ? NUM : first ?? VALUE;
  }),
  DMAX: databaseNumbers(none(series.largest)),
  DMIN: databaseNumbers(none(series.smallest)),
  DPRODUCT: databaseNumbers(series.product),
  DSTDEV: databaseNumbers((list) => series.deviation(list)),
  DSTDEVP: databaseNumbers((list) => series.deviation(list, false)),
  DVAR: databaseNumbers((list) => (list.length > 1 ? series.variance(list) : DIV0)),
  DVARP: databaseNumbers((list) => series.variance(list, false)),
};
