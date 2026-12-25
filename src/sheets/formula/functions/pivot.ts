// GETPIVOTDATA: the number of a pivot table that stands for some items, as long as the table shows it.
import { entryOf } from '../../../core/entries.ts';
import type { PivotCacheField, PivotTable, PivotValue, Workbook } from '../../model.ts';
import { type PivotAxes, pivotAxes, type PivotAxisLine } from '../../pivots/axes.ts';
import { parseRange } from '../../refs.ts';
import { toNumber, toText } from '../coerce.ts';
import type { At } from '../signature.ts';
import { type Area, intersect, REF, type Reference, type Value } from '../values.ts';
import { numberIn, regionAround, textOf } from './pivot-cells.ts';

function pivotAt(place: Area, { sheets }: Workbook): { readonly pivot?: PivotTable; readonly area: Area } | undefined {
  for (const pivot of sheets[place.sheet]?.pivots ?? []) {
    const range = parseRange(pivot.range), area = range && { sheet: place.sheet, ...range };
    if (area && intersect(area, place)) return { pivot, area };
  }
  return undefined;
}
export const wholePivot = (args: readonly (readonly Area[])[], workbook: Workbook): Area[] => args.flat().flatMap((place) => pivotAt(place, workbook)?.area ?? []);

// What is asked for: an item, of a field if that is said, and the total of it that is made in another way than the data.
interface Asked { readonly field?: Value; readonly item: Value; readonly total?: string }

export function pivotData(at: At, measure: Value, where: Reference, pairs: readonly Value[]): Value {
  return pairs.length % 2 ? REF : numberOf(at, measure, where, pairs.flatMap((field, i) => (i % 2 ? [] : [{ field, item: pairs[i + 1] ?? null }])));
}

// The older way: GETPIVOTDATA(A3,"Sum of Sales North 'New York'"), with fields and other totals: "Region['New York';Max]".
export function pivotDataByText(at: At, where: Reference, text: Value): Value {
  const [place] = where.areas, pivot = place && pivotAt(place, at.book.workbook)?.pivot, asked = toText(text);
  if (typeof asked !== 'string') return asked;
  // The measure's name may have spaces, and be the beginning of another one's.
  const all = ` ${asked.toLowerCase()} `, name = (pivot && linesOf(at.book.workbook, pivot)?.names.filter((one) => all.includes(` ${one} `)).sort((a, b) => b.length - a.length)[0]) ?? '';
  const start = all.indexOf(` ${name} `), rest = name ? asked.slice(0, start) + asked.slice(start + name.length) : asked;
  const plain = (quoted: string | undefined, word: string | undefined): string => quoted?.replaceAll("''", "'") ?? word ?? '';
  return numberOf(at, name || null, where, [...rest.matchAll(TERM)].map(([term, quoted, word, quotedItem, item, total]): Asked => (
    term.endsWith(']') ? { field: plain(quoted, word), item: plain(quotedItem, item), ...(total !== undefined && { total: lower(total).replace(/[' ]/g, '') }) } : { item: plain(quoted, word) }
  )));
}
const TERM = /(?:'((?:[^']|'')*)'|([^\s'[\]]+))(?:\[(?:'((?:[^']|'')*)'|([^'\];]{0,255}))(?:;([^\]]{0,255}))?\])?/g;

function numberOf(at: At, measure: Value, { areas: [place] }: Reference, asked: readonly Asked[]): Value {
  if (!place) return REF;
  const { workbook } = at.book, { pivot, area = { sheet: place.sheet, ...regionAround(at, place) } } = pivotAt(place, workbook) ?? {};
  const lines = pivot && linesOf(workbook, pivot);
  if (lines) return lines.find(at, place.sheet, measure, asked) ?? REF;
  const wanted = textOf(measure), data = pivot?.dataFields ?? [];
  return numberIn(at, area, asked.map(({ item }) => textOf(item)), (texts) => {
    if (pivot ? data.length < 2 : wanted === '' || !texts.has(wanted)) return [];
    const names = data.map(({ name = '' }) => name.toLowerCase()).filter((name) => name === wanted || name.endsWith(` ${wanted}`));
    return names.length ? names : [wanted];
  }) ?? REF;
}

// ---- by what the lines stand for ----

const known = new WeakMap<PivotTable, { readonly caches: Workbook['pivotCaches']; readonly lines: Lines | undefined }>();
function linesOf(workbook: Workbook, pivot: PivotTable): Lines | undefined {
  let found = known.get(pivot);
  if (found?.caches !== workbook.pivotCaches) found = undefined;
  if (!found) {
    const axes = pivotAxes(workbook, pivot);
    known.set(pivot, (found = { caches: workbook.pivotCaches, lines: axes && new Lines(axes, pivot, entryOf(workbook.pivotCaches ?? {}, pivot.cache ?? '')?.fields ?? []) }));
  }
  return found.lines;
}

// One side of a table: its lines by their items, and what items its fields have.
interface Side { readonly lines: ReadonlyMap<string, readonly number[]>; readonly fields: ReadonlyMap<string, ReadonlyMap<string, PivotValue>> }

const keyOf = (field: string, text: string): string => `${field}\0${text}\0`;
const lower = (text: string): string => text.trim().toLowerCase();

function sideOf(lines: readonly PivotAxisLine[]): Side {
  const byItems = new Map<string, number[]>(), fields = new Map<string, Map<string, PivotValue>>();
  for (const [index, { items, kind, function: total }] of lines.entries()) {
    if (kind === 'blank') continue;
    let key = '';
    for (const { field, value, text } of items) {
      const name = lower(field), shown = lower(text);
      key += keyOf(name, shown);
      if (!fields.has(name)) fields.set(name, new Map());
      fields.get(name)!.set(shown, value);
    }
    if (total) key += lower(total);
    const same = byItems.get(key);
    if (same) same.push(index);
    else byItems.set(key, [index]);
  }
  return { lines: byItems, fields };
}

class Lines {
  readonly names: readonly string[];       // of the measures
  readonly #axes: PivotAxes;
  readonly #sides: readonly [rows: Side, columns: Side];
  readonly #fields: ReadonlyMap<string, PivotCacheField>;
  readonly #pages: ReadonlyMap<string, PivotValue | undefined>; // the item that each filter above the table lets through, if it is one

  constructor(axes: PivotAxes, pivot: PivotTable, fields: readonly PivotCacheField[]) {
    this.#axes = axes;
    this.names = axes.data.map(({ name }) => lower(name));
    this.#sides = [sideOf(axes.rows), sideOf(axes.columns)];
    this.#fields = new Map(fields.map((field) => [lower(field.name), field]));
    this.#pages = new Map((pivot.pageFields ?? []).flatMap((place) => { const name = fields[place]?.name; return name === undefined ? [] : [[lower(name), entryOf(pivot.fields ?? {}, name)?.selected]]; }));
  }

  // The number that has just these items: that of fewer is a total, and there only if the table shows it. Where a row and a
  // column that are shown have nothing in common it is 0.
  find(at: At, sheet: number, measure: Value, all: readonly Asked[]): Value | undefined {
    let data = measure === null ? -1 : this.#measure(measure);
    if (data < 0 && measure !== null) return undefined;
    const asked = this.#sides.map(() => new Map<string, string>());
    let of = '';
    for (const { field, item, total } of all) {
      const name = field === undefined ? undefined : textOf(field).trim();
      if (total !== undefined) of = total;
      if (name !== undefined && this.#pages.has(name) && this.#isMeant(name, this.#pages.get(name), textOf(this.#pages.get(name) ?? null), item)) continue;
      let isFound = false;
      for (const [side, { fields }] of this.#sides.entries()) {
        for (const [field, items] of name === undefined ? fields : fields.has(name) ? [[name, fields.get(name)!] as const] : []) {
          const text = isFound ? undefined : this.#itemIn(field, items, item);
          if (text === undefined) continue;
          asked[side]!.set(field, text);
          isFound = true;
        }
      }
      if (isFound) continue;
      if (field === undefined && data < 0) data = this.#measure(item);
      if (field !== undefined || data < 0) return undefined;
    }
    if (data < 0 && this.names.length > 1) return undefined;
    const { top, left, rows, columns } = this.#axes;
    const [[down, isDown], [across, isAcross]] = this.#sides.map(({ lines, fields }, side) => {
      const key = [...fields.keys()].map((field) => { const text = asked[side]!.get(field); return text === undefined ? '' : keyOf(field, text); }).join('');
      const totals = of ? lines.get(key + of) : undefined;
      return [totals ?? lines.get(key) ?? this.#only(side, asked[side]!), totals !== undefined] as const;
    }) as [readonly [readonly number[], boolean], readonly [readonly number[], boolean]];
    if (of && !isDown && !isAcross) return undefined;
    let isShown = false;
    const isOf = (line: PivotAxisLine): boolean => line.data === undefined || line.data === Math.max(0, data);
    for (const row of down) {
      for (const column of across) {
        if (!isOf(rows[row]!) || !isOf(columns[column]!)) continue;
        const value = at.book.read(sheet, top + row, left + column);
        if (value !== null) return value;
        isShown = true;
      }
    }
    return isShown ? 0 : undefined;
  }

  #measure(name: Value): number {
    const wanted = textOf(name).trim(), named = this.names.indexOf(wanted);
    return named >= 0 ? named : this.#axes.data.findIndex(({ field }) => lower(field) === wanted);
  }

  // An inner item is enough without those around it if there is just one line with it.
  #only(side: number, asked: ReadonlyMap<string, string>): readonly number[] {
    if (!asked.size) return [];
    let found: number[] = [], fewest = Infinity;
    for (const [index, { items, kind, function: total }] of (side ? this.#axes.columns : this.#axes.rows).entries()) {
      if (kind === 'blank' || total || items.length > fewest) continue;
      if (items.reduce((count, { field, text }) => count + Number(asked.get(lower(field)) === lower(text)), 0) < asked.size) continue;
      found = items.length < fewest ? [index] : [...found, index];
      fewest = items.length;
    }
    return new Set(found.map((index) => (side ? this.#axes.columns : this.#axes.rows)[index]!.items.map(({ text }) => lower(text)).join('\0'))).size === 1 ? found : [];
  }

  #itemIn(field: string, items: ReadonlyMap<string, PivotValue>, wanted: Value): string | undefined {
    const text = lower(textOf(wanted));
    if (items.has(text)) return text;
    for (const [shown, value] of items) if (this.#isMeant(field, value, shown, wanted)) return shown;
    return undefined;
  }

  // An item is asked for by what is shown, by its value, or by its number: the third month is 3, and ages from 20 to 29 are 20.
  #isMeant(field: string, value: PivotValue | undefined, shown: string, wanted: Value): boolean {
    if (value === undefined) return false;
    if (value === null) return wanted === null || wanted === '';
    if (shown === textOf(wanted).trim() || textOf(value) === textOf(wanted)) return true;
    const number = toNumber(wanted), { group, items = [] } = this.#fields.get(field) ?? {};
    if (typeof number !== 'number' || wanted === null) return false;
    if (typeof value === 'number') return value === number;
    if (!group || group.by === 'items') return false;
    const place = items.indexOf(value);
    if (place < 1) return false;
    if (group.by !== 'numbers') return number === (group.by === 'hours' || group.by === 'minutes' || group.by === 'seconds' ? place - 1 : place);
    return Math.abs((group.start ?? group.span?.[0] ?? NaN) + (place - 1) * (group.step ?? 1) - number) < 1e-9;
  }
}
