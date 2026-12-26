// Calculated fields and items: formulas with the sums of other fields, or of other items of a field, by their names.
import type { Calculation } from '../formula/calculation.ts';
import { Matrix } from '../formula/values.ts';
import type { PivotCache, PivotCacheField, PivotValue, Scalar } from '../model.ts';
import type { CodedColumn, PivotData } from './source.ts';
import { itemKey } from './values.ts';

// Works out a formula that has no references.
export type CalculateFormula = (formula: string) => Scalar;

const NAME =
  /("(?:[^"]|"")*")|(?:'((?:[^']|'')+)'|([\p{L}_\\][\p{L}\p{N}_.\\]*))(?:\s*\[(?:\s*'((?:[^']|'')+)'\s*|([^\][]*))\])?(?![\p{L}\p{N}_.\\]|\s*\()/gu;
const DEEPEST = 20;                        // fields of fields: they may go in circles
const MOST = 200_000;                      // records that are made for calculated items

const plain = (quoted: string | undefined, bare = ''): string => quoted?.replaceAll("''", "'") ?? bare;
const asText = (value: Scalar): string => {
  switch (typeof value) {
    case 'number': return value < 0 ? `(${value})` : String(value);
    case 'boolean': return String(value).toUpperCase();
    case 'string': return `"${value.replaceAll('"', '""')}"`;
    default: return value.error;
  }
};

// The value of a calculated field from the sums that others have in the same place.
export function calculatedField(
  formula: string, fields: readonly PivotCacheField[],
  sum: (field: number) => Scalar | undefined,
  calculate: CalculateFormula,
): Scalar {
  const places = new Map(fields.map(({ name }, i) => [name.toLowerCase(), i]));
  const written = (text: string, depth: number): string =>
    text.replace(NAME, (all: string, string?: string, quoted?: string, bare?: string) => {
      const place = string === undefined ? places.get(plain(quoted, bare).toLowerCase()) : undefined;
      if (place === undefined) return all;
      const { formula: inner } = fields[place]!;
      return inner === undefined ? asText(sum(place) ?? 0) : depth < DEEPEST ? `(${written(inner, depth + 1)})` : '#REF!';
    });
  return calculate(written(formula, 0));
}

// A calculated item is like other data: for each combination of the items of the other fields there is a record of it, whose
// numbers are what the formula makes of the numbers of the items it names. So all totals have it in them.
// `axes` are the fields of rows, columns and pages; `measures` those of the data.
export function withCalculatedItems(
  data: PivotData,
  { fields, calculated = [] }: PivotCache,
  axes: Iterable<number>, measures: Iterable<number>,
  codedOf: (field: number) => CodedColumn,
  calculate: CalculateFormula,
): PivotData {
  // Groups go by the field they are of.
  const base = (field: number): number => fields[field]?.group?.of ?? field,
    places = [...new Set([...axes].map(base))];
  const wanted = calculated.filter(({ field }) => places.includes(field));
  if (!wanted.length) return data;
  const names = [...new Set([...measures].map(base))].map((field) => fields[field]?.name).filter((name) => name !== undefined);
  const columns = new Map(data.columns.map(({ name, values }) => [name, { values: [...values], counts: [] as number[] }])),
    columnOf = (field: number) => columns.get(fields[field]?.name ?? '');
  let count = data.count;
  for (const field of new Set(wanted.map((one) => one.field))) {
    const others = places.filter((place) => place !== field),
      lists = [field, ...others].map((place) => combinable(codedOf(place), count, columnOf(place)?.values));
    const combinations = lists.slice(1).reduce((all, { items }) => all * items.length, 1),
      [own] = lists;
    if (!own || combinations * wanted.length > MOST) continue;
    // What there is of each item in each combination, for each of the data's fields.
    const sums = names.map(() => new Map<number, readonly [sum: number, count: number]>());
    for (let record = 0; record < count; record++) {
      let key = 0;
      for (const { items, codes } of lists) key = key * items.length + codes[record]!;
      names.forEach((name, i) => {
        const column = columns.get(name),
          value = column?.values[record] ?? null,
          [sum, filled] = sums[i]!.get(key) ?? [0, 0];
        sums[i]!.set(key, [
          sum + (typeof value === 'number' ? value : 0),
          filled + (record >= data.count ? (column!.counts[record - data.count] ?? 0) : value === null ? 0 : 1),
        ]);
      });
    }
    const start = count,
      made = new Map<string, number>();
    wanted
      .filter((one) => one.field === field)
      .forEach(({ item, formula }) => {
        made.set(itemKey(item), count - start);
        for (let i = 0; i < combinations; i++) {
          const values = names.map((_, measure) =>
            ([0, 1] as const).map((which) =>
              calculate(
                formula.replace(
                  NAME,
                  (all: string, string?: string, quoted?: string, bare?: string, inner?: string, bareInner?: string) => {
                    if (string !== undefined) return all;
                    const isField = inner !== undefined || bareInner !== undefined,
                      key = itemKey(isField ? plain(inner, bareInner?.trim()) : plain(quoted, bare)),
                      before = made.get(key);
                    if (before !== undefined && key !== itemKey(item)) {
                      const record = start + before + i,
                        column = columns.get(names[measure]!)!,
                        value = which ? column.counts[record - data.count] : column.values[record];
                      return asText(value ?? 0);
                    }
                    const place = own.items.findIndex(
                      (one) => itemKey(typeof one === 'string' || one === null ? one : String(one)) === key,
                    );
                    return place < 0
                      ? isField
                        ? '#REF!'
                        : all
                      : asText(sums[measure]!.get(place * combinations + i)?.[which] ?? 0);
                  },
                ),
              ),
            ),
          );
          const chosen: PivotValue[] = [];
          for (let rest = i, level = others.length; level > 0; level--) {
            const { items } = lists[level]!;
            chosen[level - 1] = items[rest % items.length]!;
            rest = Math.floor(rest / items.length);
          }
          for (const [name, column] of columns) {
            const level = others.findIndex((place) => fields[place]?.name === name),
              measure = names.indexOf(name);
            column.values[count] =
              name === fields[field]?.name ? item : level >= 0 ? chosen[level]! : measure >= 0 ? values[measure]![0]! : null;
            column.counts[count - data.count] = measure < 0 ? 0 : Number(values[measure]![1]) || 0;
          }
          count++;
        }
      });
  }
  return { count, given: data.count, columns: data.columns.map((column) => ({ ...column, ...columns.get(column.name)! })) };
}

// Items with the records that earlier calculated items have made.
function combinable({ items, codes }: CodedColumn, count: number, values: readonly PivotValue[] = []): CodedColumn {
  if (codes.length >= count) return { items: items.length ? items : [null], codes };
  const places = new Map(items.map((item, i) => [itemKey(item), i])), list = [...items], all = new Int32Array(count);
  all.set(codes);
  for (let record = codes.length; record < count; record++) {
    const key = itemKey(values[record] ?? null);
    let place = places.get(key);
    if (place === undefined) places.set(key, (place = list.push(values[record] ?? null) - 1));
    all[record] = place;
  }
  return { items: list.length ? list : [null], codes: all };
}

// ---- working them out ----

export const calculateWith = (calculation: Pick<Calculation, 'evaluate'>): CalculateFormula => (formula) => {
  const result = calculation.evaluate(formula, { sheet: 0, row: 0, column: 0 });
  return result instanceof Matrix ? { error: '#VALUE!' } : result ?? 0;
};
