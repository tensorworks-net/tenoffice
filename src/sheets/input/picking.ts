// References in a formula that is being written: where one can go, putting one in or another in its place, and its $ signs.
import { entryOf } from '../../core/entries.ts';
import { fromLocal, toLocal } from '../formula/locales/index.ts';
import { tokenize, type Token } from '../formula/tokens.ts';
import type { CellRange } from '../grid.ts';
import type { Sheet } from '../model.ts';
import { areaName, areaOf, parseArea, type Area, type Place } from '../refs.ts';

export interface Written {                 // a text, and what is selected in it
  readonly text: string;
  readonly from: number;
  readonly to: number;
}
export type Span = readonly [at: number, end: number];

// What may stand before a reference. A space is none of these, but between two references it means what they share.
const OPENS: Readonly<Partial<Record<Token['type'], true>>> = { operator: true, '(': true, ',': true };

export const isFormula = (text: string): boolean => /^[=+\-@]/.test(text);

// The part of the text that a reference would take the place of, which is empty between an operator and the next thing. Undefined:
// none fits here, so that a click elsewhere means that the formula is done.
export function gapAt({ text, from, to }: Written, locale?: string): Span | undefined {
  if (!isFormula(text) || !from) return undefined;
  const { formula, toEnglish, toLocal: back } = fromLocal(text, locale), first = toEnglish(from), last = toEnglish(to);
  let before: Token | undefined;
  for (const token of tokenize(formula)) {
    const { type, at } = token, end = at + token.text.length;
    if (first === last && type === 'area' && at <= first && end >= first) return [back(at), back(end)];
    if (end > first) return at < first ? undefined : fits(before) ? [from, to] : undefined;
    if (type !== 'space' || before?.type === 'area') before = token;
  }
  return fits(before) ? [from, to] : undefined;
}
// 5% is a number, and A1# all that spilled from there.
const fits = (before: Token | undefined): boolean =>
  before !== undefined && (before.type === 'space' || (entryOf(OPENS, before.type) === true && before.text !== '%' && before.text !== '#'));

// `sheet`: the one it is on, if that is not the one the formula is on.
export const referenceTo = (range: CellRange, sheet?: Pick<Sheet, 'name'>): string => areaName(areaOf(range, false, sheet && { sheet: sheet.name }));

export const separatorOf = (locale: string | undefined): string => toLocal(',', locale);

// F4: A1, $A$1, A$1, $A1 and A1 again, for the references that are selected or at the caret.
export function turnReferences({ text, from, to }: Written, locale?: string): Written | undefined {
  if (!isFormula(text)) return undefined;
  const { formula, toLocal: back } = fromLocal(text, locale);
  const parts = tokenize(formula).filter(({ type }) => type === 'area').map((token) => ({ token, at: back(token.at), end: back(token.at + token.text.length) }));
  const meant = parts.filter(({ at, end }) => (from === to ? at <= from && end >= from : at < to && end > from)).slice(from === to ? -1 : 0);
  const [first] = meant, last = meant.at(-1);
  if (!first || !last) return undefined;
  let written = text.slice(0, first.at), done = first.at;
  for (const { token, at, end } of meant) {
    written += text.slice(done, at) + turned(token.text);
    done = end;
  }
  const end = written.length;
  return { text: written + text.slice(done), from: from === to ? end : first.at, to: end };
}

function turned(text: string): string {
  const area = parseArea(text);
  if (!area) return text;
  const { from, to, whole } = area, { fixedRow = false, fixedColumn = false } = from;
  const [row, column] = whole ? [!fixedRow, !fixedColumn] : [fixedRow === fixedColumn, !fixedColumn && !fixedRow || (fixedRow && !fixedColumn)];
  const fix = ({ row: r, column: c }: Place): Place => ({
    row: r, column: c, ...(row && whole !== 'columns' && { fixedRow: true as const }), ...(column && whole !== 'rows' && { fixedColumn: true as const }),
  });
  return areaName({ ...area, from: fix(from), ...(to && { to: fix(to) }) } satisfies Area);
}
