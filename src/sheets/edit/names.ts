// Names for cells, values and formulas.
import type { Op } from '../../core/document/op.ts';
import { copyFormula } from '../formula/rewrite.ts';
import { rewrite } from '../formula/tokens.ts';
import type { DefinedName, Workbook } from '../model.ts';
import { formatValue } from '../number/format.ts';
import { areaName, areaOf, parseArea, sameName, scanPrefix, scanR1C1, type SheetPrefix } from '../refs.ts';
import { readFormula } from './formulas.ts';
import { nothing, selected, usedPart, valuesOf, type EditContext, type SheetCommand, type SheetSelection } from './selection.ts';
import { rewriteFormulas } from './table-cells.ts';

export type NameProblem = 'empty' | 'invalid' | 'place' | 'taken';

// What is wrong with a name for cells or a table. `scope` is the id of the sheet if it is for that alone; `except` is what
// has the name now.
export function nameProblem(
  { names, sheets }: Pick<Workbook, 'names' | 'sheets'>, name: string,
  { scope, except }: { readonly scope?: string; readonly except?: string } = {},
): NameProblem | undefined {
  if (name === '') return 'empty';
  if (parseArea(name) || scanR1C1(name, 0, { row: 0, column: 0 })?.end === name.length || /^[rc]$/i.test(name)) return 'place';
  if (name.length > 255 || !/^[\p{L}_\\][\p{L}\p{M}\p{N}_.\\?]*$/u.test(name) || /^(?:true|false)$/i.test(name)) return 'invalid';
  const isOther = (other: string): boolean => sameName(other, name) && !(except !== undefined && sameName(other, except));
  return names.some((one) => one.sheet === scope && isOther(one.name)) ||
    sheets.some(({ tables = [] }) => tables.some((table) => isOther(table.name)))
    ? 'taken'
    : undefined;
}

export interface NewName {
  readonly name: string;
  readonly formula?: string;               // as typed, with or without '=', for the active cell. Default: what is selected
  readonly scope?: string;                 // id of a sheet
  readonly comment?: string;
}

export function addName(
  workbook: Workbook, selection: SheetSelection, { name, formula, scope, comment }: NewName,
  { locale }: Pick<EditContext, 'locale'> = {},
): SheetCommand {
  if (nameProblem(workbook, name, scope === undefined ? {} : { scope })) return nothing(selection);
  const text = formula === undefined ? placesOf(workbook, selection) : anchored(workbook, selection, formula, locale);
  if (text === undefined) return nothing(selection);
  const made = { name, formula: text, ...(scope !== undefined && { sheet: scope }), ...(comment && { comment }) };
  return { ops: [inserted(workbook, [made])], selection };
}

const inserted = ({ names }: Workbook, insert: readonly DefinedName[]): Op => ({ path: ['names'], at: names.length, remove: 0, insert });

function placesOf(workbook: Workbook, selection: SheetSelection): string {
  const { sheet, ranges } = selected(workbook, selection);
  return ranges.map((range) => areaName(areaOf(range, true, { sheet: sheet.name }))).join(',');
}

// Relative places in names count from A1. Those without a sheet are on the one where the name is made.
function anchored(workbook: Workbook, selection: SheetSelection, text: string, locale: string | undefined): string | undefined {
  const { sheet, active: { row, column } } = selected(workbook, selection);
  try {
    const formula = readFormula(text.replace(/^\s*=/, ''), workbook, locale), prefix: SheetPrefix = { sheet: sheet.name };
    return copyFormula(rewrite(formula, ({ type, text: part }) => {
      const area = type === 'area' ? parseArea(part) : undefined;
      return area && !area.sheet ? areaName({ ...area, sheet: prefix }) : part;
    }), -row, -column, true);
  } catch {
    return undefined;
  }
}

// The formula of a name as it is meant from the active cell: what the dialog shows.
export function nameFormula(workbook: Workbook, selection: SheetSelection, item: number): string {
  const { active: { row, column } } = selected(workbook, selection);
  return copyFormula(workbook.names[item]!.formula, row, column, true);
}

// Formulas follow a name that is changed.
export function changeName(
  workbook: Workbook, selection: SheetSelection, item: number, { name, formula, comment }: Partial<Omit<NewName, 'scope'>>,
  { locale }: Pick<EditContext, 'locale'> = {},
): SheetCommand {
  const old = workbook.names[item], text = formula === undefined ? undefined : anchored(workbook, selection, formula, locale);
  if (
    !old || (formula !== undefined && text === undefined) ||
    (name !== undefined && nameProblem(workbook, name, { ...(old.sheet !== undefined && { scope: old.sheet }), except: old.name }))
  ) return nothing(selection);
  const path = ['names', item], isNew = name !== undefined && name !== old.name;
  return {
    ops: [
      ...(isNew ? [{ path: [...path, 'name'], set: name }] : []),
      ...(isNew && !sameName(name, old.name) ? renamed(workbook, old, name) : []),
      ...(text !== undefined && text !== old.formula ? [{ path: [...path, 'formula'], set: text }] : []),
      ...(comment !== undefined && comment !== (old.comment ?? '') ? [{ path: [...path, 'comment'], set: comment || undefined }] : []),
    ],
    selection,
  };
}

// Where a sheet has a name of its own, that is meant there.
function renamed({ names, ...workbook }: Workbook, old: DefinedName, to: string): Op[] {
  const own = workbook.sheets.findIndex(({ id }) => id === old.sheet);
  const others = names.filter((other) => other !== old && sameName(other.name, old.name));
  const hides = (sheet: number | undefined): boolean =>
    sheet !== undefined && others.some((other) => other.sheet === workbook.sheets[sheet]?.id);
  return rewriteFormulas({ ...workbook, names }, (formula, at) => rewrite(formula, ({ type, text }) => {
    if (type !== 'name') return text;
    const prefix = scanPrefix(text, 0), start = prefix?.end ?? 0, called = prefix?.sheet.sheet;
    if (!sameName(text.slice(start), old.name) || prefix?.sheet.book !== undefined) return text;
    const seenFrom = called === undefined ? at.sheet : workbook.sheets.findIndex((sheet) => sameName(sheet.name, called));
    const isMeant = own < 0 ? !hides(seenFrom) : seenFrom === own;
    return isMeant ? text.slice(0, start) + to : text;
  }));
}

export const removeName = (workbook: Workbook, selection: SheetSelection, item: number): SheetCommand =>
  (workbook.names[item] ? { ops: [{ path: ['names'], at: item, remove: 1, insert: [] }], selection } : nothing(selection));

// Names each row or column of the selection by the text at its edge. What cannot be in a name becomes _.
export function namesFromEdges(
  workbook: Workbook, selection: SheetSelection,
  edges: { readonly top?: boolean; readonly left?: boolean; readonly bottom?: boolean; readonly right?: boolean },
  context: EditContext = {},
): SheetCommand {
  const { index, sheet, ranges: [range] } = selected(workbook, selection), values = valuesOf(workbook, context);
  const found: DefinedName[] = [], replaced: Op[] = [], taken = new Set<string>(), part = usedPart(sheet, range!);
  const inner = {
    top: range!.top + Number(edges.top ?? false), bottom: range!.bottom - Number(edges.bottom ?? false),
    left: range!.left + Number(edges.left ?? false), right: range!.right - Number(edges.right ?? false),
  };
  if (!part || inner.top > inner.bottom || inner.left > inner.right) return nothing(selection);
  const add = (row: number, column: number, place: typeof inner): void => {
    const value = values.value(index, row, column), text = value === undefined ? '' : formatValue(value).text.trim();
    const clean = text.replace(/[^\p{L}\p{M}\p{N}_.\\?]/gu, '_');
    if (!clean) return;
    const name = /^[\p{L}_\\]/u.test(clean) && !parseArea(clean) ? clean : `_${clean}`;
    const formula = areaName(areaOf(place, true, { sheet: sheet.name }));
    const old = workbook.names.findIndex((one) => one.sheet === undefined && sameName(one.name, name));
    if (old >= 0) replaced.push({ path: ['names', old, 'formula'], set: formula });
    else if (!taken.has(name.toLowerCase()) && !nameProblem(workbook, name)) found.push({ name, formula });
    taken.add(name.toLowerCase());
  };
  if (edges.top || edges.bottom) {
    for (let column = Math.max(inner.left, part.left); column <= Math.min(inner.right, part.right); column++) {
      add(edges.top ? range!.top : range!.bottom, column, { ...inner, left: column, right: column });
    }
  }
  if (edges.left || edges.right) {
    for (let row = Math.max(inner.top, part.top); row <= Math.min(inner.bottom, part.bottom); row++) {
      add(row, edges.left ? range!.left : range!.right, { ...inner, top: row, bottom: row });
    }
  }
  return { ops: [...replaced, ...(found.length ? [inserted(workbook, found)] : [])], selection };
}
