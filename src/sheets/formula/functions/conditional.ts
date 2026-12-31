// Functions that count, add or compare only what meets conditions, and those that do it in a table with headings.
import type { CellError } from '../../model.ts';
import { cellName, prefixName } from '../../refs.ts';
import { sameText, toText } from '../coerce.ts';
import { any, type At, type Functions, fnAt, onceAgain, optional, type Param, range, reference, variadicAt } from '../signature.ts';
import { tokenize } from '../tokens.ts';
import { type Area, areaSize, beyond, DIV0, heightOf, isError, Matrix, NUM, Reference, type Result, VALUE, type Value, widthOf } from '../values.ts';
import { type Criterion, criterion, keyOf } from './criteria.ts';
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
    const index = key === undefined ? undefined : indexOf(at, area);
    if (index) {
      const found = index.get(key!) ?? [], height = heightOf(area);
      if (!target && !others.length) return found.length;
      for (const offset of found) if (accept(offset % height, Math.floor(offset / height))) break;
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

// Offsets in column order, grouped by value when a range is queried a second time.
const indexOf = (at: At, area: Area): ReadonlyMap<string, readonly number[]> | undefined =>
  onceAgain(at, area, 'cells', () => {
    const index = new Map<string, number[]>(), height = heightOf(area);
    at.book.each(area, (value, row, column) => {
      const key = keyOf(value, at.book.date1904);
      if (key === undefined) return;
      const offset = (column - area.left) * height + row - area.top;
      const list = index.get(key);
      if (list) list.push(offset);
      else index.set(key, [offset]);
    });
    return index;
  });

function conditionsOf(at: At, pairs: readonly (Reference | Value)[]): Condition[] | CellError {
  const list: Condition[] = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const place = pairs[i];
    if (!(place instanceof Reference) || place.areas.length !== 1 || i + 1 >= pairs.length) return VALUE;
    list.push({ area: place.areas[0]!, criterion: criterion(pairs[i + 1] as Value, at.book.date1904) });
  }
  return list;
}

type Summary = (list: readonly number[]) => Result;
const none = (summary: Summary): Summary => (list) => (list.length ? summary(list) : 0);

const pair: readonly Param<Reference | Value>[] = [reference, any];

const one = (statistic: Statistic) => fnAt([reference, any, optional(reference)], (at, where, wanted, what = where) => {
  const conditions = conditionsOf(at, [where, wanted]);
  return isError(conditions) ? conditions : matching(at, conditions, { area: what.areas[0]!, statistic });
}, { reaches: ([where, , what]) => (where?.[0] && what?.[0] ? beyond(what[0], heightOf(where[0]), widthOf(where[0])) : []) });
const many = (statistic: Statistic) => variadicAt([reference], pair, (at, what, ...pairs) => {
  const conditions = conditionsOf(at, pairs);
  if (isError(conditions)) return conditions;
  const [area] = what.areas;
  if (!area || !conditions.length || heightOf(area) !== heightOf(conditions[0]!.area) || widthOf(area) !== widthOf(conditions[0]!.area)) return VALUE;
  return matching(at, conditions, { area, statistic });
});
const count = (at: At, pairs: readonly (Reference | Value)[]): Value => {
  const conditions = conditionsOf(at, pairs);
  return isError(conditions) ? conditions : matching(at, conditions);
};

// COUNTBLANK includes the empty string. Avoid materializing the bounding box of a sparse sheet.
const blankRange: Param<Area | Matrix> = {
  ...range,
  convert: (value, at) => {
    const area = value instanceof Reference && value.areas.length === 1 ? value.areas[0] : undefined;
    return area && area.sheet < at.book.workbook.sheets.length ? area : range.convert(value, at);
  },
};

// ---- databases: tables with a heading, and conditions in another ----

// The values of a field in the rows that meet the conditions. Conditions in a row go together; any of the rows will do.
const toTruth = (value: Value): boolean => value === true || (typeof value === 'number' && value !== 0);

function records(at: At, table: Matrix, field: Value, conditions: Matrix, where: Reference, data: Reference): readonly Value[] | CellError {
  if (table.trimmed().rows < 2 || conditions.rows < 2) return VALUE;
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
  for (let row = 1; row < table.trimmed().rows; row++) if (tests.some((test) => test(row))) list.push(column < 0 ? 1 : table.at(row, column));
  return list;
}

// Only an omitted field counts whole records. A reference to a blank cell asks for column zero.
const fieldOf: Param<Value> = { ...any, convert: (v, at) => v === undefined ? null : any.convert(v, at) ?? 0 };
const database = (summary: (values: readonly Value[]) => Result, counts = false) => fnAt([reference, fieldOf, reference], (at, data, field, where) => {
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
  COUNTIF: fnAt([reference, any], (at, where, wanted) => count(at, [where, wanted])),
  COUNTIFS: variadicAt([], pair, (at, ...pairs) => count(at, pairs)),
  COUNTBLANK: fnAt([blankRange], ({ book }, values) => {
    if (!(values instanceof Matrix)) {
      let blanks = areaSize(values);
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
