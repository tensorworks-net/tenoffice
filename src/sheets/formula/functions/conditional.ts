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
interface Matches {
  readonly cells: readonly (readonly [row: number, column: number])[]; // offsets in the ranges
  readonly beyond: number;                 // how many more there are where all ranges are empty
}


// Where all conditions are met. Starts with one that finds few cells, and looks only at those for the others.
function matching(at: At, conditions: readonly Condition[]): Matches | CellError {
  const [{ area: first }] = conditions as [Condition];
  if (conditions.some(({ area }) => heightOf(area) !== heightOf(first) || widthOf(area) !== widthOf(first))) return VALUE;
  const exact = conditions.find((condition) => condition.criterion.key !== undefined);
  const start = exact ?? conditions.find((condition) => !condition.criterion.test(null));
  const others = conditions.filter((condition) => condition !== start);
  const meets = (row: number, column: number): boolean =>
    others.every(({ area, criterion: { test } }) => test(at.book.read(area.sheet, area.top + row, area.left + column)));
  const cells: (readonly [number, number])[] = [];
  if (start) {
    const { area, criterion: { key, test } } = start;
    const add = (row: number, column: number): void => void (meets(row - area.top, column - area.left) && cells.push([row - area.top, column - area.left]));
    const index = key === undefined ? undefined : indexOf(at, area);
    if (index) for (const [row, column] of index.get(key!) ?? []) add(row, column);
    else at.book.each(area, (value, row, column) => void (test(value) && add(row, column)));
    return { cells, beyond: 0 };
  }
  // They are all met by empty cells.
  let height = 0, width = 0;
  for (const { area } of conditions) {
    const values = at.book.sheets[area.sheet];
    height = Math.max(height, Math.min(heightOf(area), (values?.rows ?? 0) - area.top));
    width = Math.max(width, Math.min(widthOf(area), (values?.columns ?? 0) - area.left));
  }
  for (let column = 0; column < width; column++) for (let row = 0; row < height; row++) if (meets(row, column)) cells.push([row, column]);
  return { cells, beyond: areaSize(first) - height * width };
}

// The cells of a range by their value, made when a range is asked for a value the second time.
const indexOf = (at: At, area: Area): ReadonlyMap<string, readonly (readonly [number, number])[]> | undefined =>
  onceAgain(at, area, 'cells', () => {
    const index = new Map<string, (readonly [number, number])[]>();
    at.book.each(area, (value, row, column) => {
      const key = keyOf(value);
      if (key === undefined) return;
      const list = index.get(key);
      if (list) list.push([row, column]);
      else index.set(key, [[row, column]]);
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

// The numbers at the places found in another range of the same shape.
function numbersAt(at: At, area: Area, { cells }: Matches): number[] | CellError {
  const list: number[] = [];
  for (const [row, column] of cells) {
    const value = at.book.read(area.sheet, area.top + row, area.left + column);
    if (typeof value === 'number') list.push(value);
    else if (isError(value)) return value;
  }
  return list;
}

type Summary = (list: readonly number[]) => Result;
const none = (summary: Summary): Summary => (list) => (list.length ? summary(list) : 0);

const pair: readonly Param<Reference | Value>[] = [reference, any];

const one = (summary: Summary) => fnAt([reference, any, optional(reference)], (at, where, wanted, what = where) => {
  const conditions = conditionsOf(at, [where, wanted]);
  const found = isError(conditions) ? conditions : matching(at, conditions);
  if (isError(found)) return found;
  const list = numbersAt(at, what.areas[0]!, found);
  return isError(list) ? list : summary(list);
}, { reaches: ([where, , what]) => (where?.[0] && what?.[0] ? beyond(what[0], heightOf(where[0]), widthOf(where[0])) : []) });
const many = (summary: Summary) => variadicAt([reference], pair, (at, what, ...pairs) => {
  const conditions = conditionsOf(at, pairs);
  if (isError(conditions)) return conditions;
  const [area] = what.areas;
  if (!conditions.length || heightOf(area!) !== heightOf(conditions[0]!.area) || widthOf(area!) !== widthOf(conditions[0]!.area)) return VALUE;
  const found = matching(at, conditions);
  if (isError(found)) return found;
  const list = numbersAt(at, area!, found);
  return isError(list) ? list : summary(list);
});
const count = (at: At, pairs: readonly (Reference | Value)[]): Value => {
  const conditions = conditionsOf(at, pairs);
  const found = isError(conditions) ? conditions : matching(at, conditions);
  return isError(found) ? found : found.cells.length + found.beyond;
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
  COUNTBLANK: fnAt([range], (_, values) => {
    let filled = 0;
    for (const value of values.values) if (value !== null && value !== '') filled++;
    return values.size - filled;
  }),
  SUMIF: one(series.sum),
  AVERAGEIF: one(series.mean),
  SUMIFS: many(series.sum),
  AVERAGEIFS: many(series.mean),
  MAXIFS: many(series.largest),
  MINIFS: many(series.smallest),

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
