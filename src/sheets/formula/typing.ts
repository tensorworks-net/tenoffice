// What an editor needs to know of a formula while someone types it, whether or not it is complete: the function around the
// cursor and which of its arguments that is in, how what is typed could go on, and the places to color. Formulas can have
// their '=' or not, and all positions are in the text as it is. With a locale it is in the words and separators of a
// country, if `loadWords` has them.
import { cellName } from '../refs.ts';
import type { Calculation, CellAddress } from './calculation.ts';
import { fromLocal, localName, localWord } from './locales/index.ts';
import { functionsLike } from './metadata/index.ts';
import { tokenize, type Token } from './tokens.ts';
import type { Area } from './values.ts';

export interface CallAt {
  readonly name: string;                   // the English one: `functionInfo(name)` has its arguments, and `argumentAt` which one is meant
  readonly at: number;
  readonly argument: number;               // from 0
}

// The innermost function whose brackets the cursor is in.
export function callAt(typed: string, position: number, locale?: string): CallAt | undefined {
  const { formula, toEnglish, toLocal } = fromLocal(typed, locale), cursor = toEnglish(position);
  const open: { readonly name?: string; readonly at: number; argument: number }[] = [];
  let before: Token | undefined;
  for (const token of tokenize(formula)) {
    if (token.at + token.text.length > cursor) break;
    const { type } = token;
    if (type === '(' || type === '{') open.push({ ...(type === '(' && before?.type === 'function' && { name: before.text }), at: before?.at ?? 0, argument: 0 });
    else if (type === ')' || type === '}') open.pop();
    else if (type === ',' && open.length) open.at(-1)!.argument++;
    before = token;
  }
  const call = open.findLast(({ name }) => name !== undefined);
  return call && { name: call.name!, at: toLocal(call.at), argument: call.argument };
}

export interface Completion {
  readonly kind: 'function' | 'name' | 'table' | 'column';
  readonly text: string;                   // to put in the place of what is typed
}
export interface Completions {
  readonly at: number;                     // what is typed, up to the cursor
  readonly end: number;
  readonly items: readonly Completion[];
}

const PARTS = ['#All', '#Data', '#Headers', '#Totals', '@'];

// What the word before the cursor could become: functions, the workbook's names and tables, and the columns of a table.
export function completionsAt(
  typed: string, cursor: number, { workbook }: Pick<Calculation, 'workbook'>, sheet: number, locale?: string,
): Completions | undefined {
  const { formula, toLocal } = fromLocal(typed.slice(0, cursor), locale);
  const token = tokenize(formula).at(-1);
  if (!token) return undefined;
  const { type, text, at } = token;
  if (type === 'table') {
    const from = text.lastIndexOf('[') + 1, name = text.slice(0, text.indexOf('['));
    if (from <= text.lastIndexOf(']')) return undefined;
    const table = workbook.sheets.flatMap(({ tables = [] }) => tables).find((one) => one.name.toLowerCase() === name.toLowerCase());
    if (!table) return undefined;
    const columns = [...table.columns.map((column) => column.name.replace(/[[\]#'@]/g, "'$&")), ...PARTS.map((part) => localWord(part, locale))];
    return { at: toLocal(at + from), end: cursor, items: sorted(columns, text.slice(from)).map((column) => ({ kind: 'column', text: column })) };
  }
  if (type !== 'name' && type !== 'area' && type !== 'logical') return undefined;
  if (!/^[\p{L}_\\][\p{L}\p{N}_.\\]*$/u.test(text)) return undefined;
  const id = workbook.sheets[sheet]?.id;
  const names = workbook.names.filter((name) => !name.hidden && !name.macro && (name.sheet === undefined || name.sheet === id)).map(({ name }) => name);
  const tables = workbook.sheets.flatMap(({ tables = [] }) => tables.map(({ name }) => name));
  return {
    at: toLocal(at), end: cursor,
    items: [
      ...sorted([...new Set(names)], text).map((name): Completion => ({ kind: 'name', text: name })),
      ...sorted(tables, text).map((name): Completion => ({ kind: 'table', text: name })),
      ...functionsLike(text, locale).map(({ name }): Completion => ({ kind: 'function', text: localName(name, locale) })),
    ],
  };
}

const sorted = (names: readonly string[], typed: string): string[] =>
  names.filter((name) => name.toLowerCase().startsWith(typed.toLowerCase())).sort((a, b) => a.localeCompare(b));

export interface PlaceInText {
  readonly at: number;
  readonly end: number;
  readonly areas: readonly Area[];         // more than one for several sheets, or a name for several ranges
  readonly color: number;                  // from 0: the same for the same place
}

// The places that a formula names, directly or by a name or a table.
export function placesIn(typed: string, cell: CellAddress, calculation: Calculation, locale?: string): readonly PlaceInText[] {
  const { formula, toLocal } = fromLocal(typed, locale);
  const colors = new Map<string, number>(), found: PlaceInText[] = [];
  for (const { type, text, at } of tokenize(formula)) {
    if (type !== 'area' && type !== 'name' && type !== 'table') continue;
    const areas = calculation.areasOf(text, cell);
    if (!areas.length) continue;
    const key = areas.map(({ sheet, top, left, bottom, right }) => `${sheet}!${cellName(top, left)}:${cellName(bottom, right)}`).join();
    if (!colors.has(key)) colors.set(key, colors.size);
    found.push({ at: toLocal(at), end: toLocal(at + text.length), areas, color: colors.get(key)! });
  }
  return found;
}
