// Sheets: new, renamed, copied, in another order, hidden and gone.
import { applyAll, type Op } from '../../core/document/op.ts';
import { newId } from '../../core/document/patch.ts';
import { equal } from '../../core/equal.ts';
import type { Color } from '../../core/color.ts';
import { copies, newGuid } from '../../core/drawing/edit/ids.ts';
import { thereIs } from '../../core/error.ts';
import { createSheet, sheetName } from '../create.ts';
import { withReferences } from '../formula/references.ts';
import type { DefinedName, Sheet, Slicer, Workbook } from '../model.ts';
import { prefixName, sameName } from '../refs.ts';
import { renameInFormula, shiftReferences } from '../shift.ts';
import { nothing, type CellChange, type SheetCommand, type SheetSelection } from './selection.ts';
import { freeTableName } from './table-cells.ts';
import { textsIn, withFormulas } from './texts.ts';

const first = (sheet: number): SheetSelection => ({ path: ['sheets', sheet], ranges: 'A1', active: 'A1' });
const indexOf = ({ path }: SheetSelection): number => path[1] as number;
const isShown = ({ state = 'visible' }: Sheet): boolean => state === 'visible';

// The workbook says by its place which sheet is open first, so that goes along. If the sheet is gone, it is the one nearest to it.
function withActive(workbook: Workbook, { ops, selection }: SheetCommand): SheetCommand {
  const { activeSheet, sheets } = workbook;
  if (activeSheet === undefined) return { ops, selection };
  const now = applyAll(workbook, ops), place = now.sheets.findIndex(({ id }) => id === sheets[activeSheet]?.id);
  const set = place >= 0 ? place : seen(now, first(activeSheet)).path[1] as number;
  return { ops: set === activeSheet ? ops : [...ops, { path: ['activeSheet'], set }], selection };
}

// A new sheet at a place among the others, by default behind that of the selection, called 'Sheet4' or as wanted.
export function addSheet(
  workbook: Workbook, selection: SheetSelection,
  { at = indexOf(selection) + 1, name }: { readonly at?: number; readonly name?: string } = {},
): SheetCommand {
  const names = workbook.sheets.map((sheet) => sheet.name);
  let number = names.length + 1;
  while (names.some((one) => sameName(one, `Sheet${number}`))) number++;
  const sheet = createSheet(sheetName(name ?? `Sheet${number}`, names), idFor(workbook));
  return withActive(workbook, { ops: [{ path: ['sheets'], at, remove: 0, insert: [sheet] }], selection: first(at) });
}

const idFor = ({ sheets }: Workbook): string => newId('s', Object.fromEntries(sheets.map(({ id }) => [id, true])));

export type SheetNameProblem = 'empty' | 'long' | 'character' | 'taken';
const REASONS: Readonly<Record<SheetNameProblem, string>> = {
  empty: 'it is empty', long: 'it has more than 31 letters', character: 'none of \\ / ? * [ ] : can be in it, nor \' at its ends', taken: 'there is one already',
};

export function sheetNameProblem({ sheets }: Pick<Workbook, 'sheets'>, name: string, except?: number): SheetNameProblem | undefined {
  if (name.trim() === '') return 'empty';
  if (name.length > 31) return 'long';
  if (/[\\/?*[\]:]|^'|'$/.test(name)) return 'character';
  return sheets.some((sheet, i) => i !== except && sameName(sheet.name, name)) ? 'taken' : undefined;
}

const sheetAt = ({ sheets }: Workbook, index: number): Sheet => thereIs(sheets[index], `sheet ${index}`);

// Formulas follow.
export function renameSheet(workbook: Workbook, selection: SheetSelection, name: string, index = indexOf(selection)): SheetCommand {
  const sheet = sheetAt(workbook, index), problem = name === sheet.name ? undefined : sheetNameProblem(workbook, name, index);
  if (problem) throw new RangeError(`A sheet cannot be called '${name}': ${REASONS[problem]}`);
  if (name === sheet.name) return nothing(selection);
  return { ops: [{ path: ['sheets', index, 'name'], set: name }, ...shiftReferences(workbook, sheet.id, { rename: name })], selection };
}

// Before the sheet that is at `to` now.
export function moveSheet(workbook: Workbook, selection: SheetSelection, to: number, index = indexOf(selection)): SheetCommand {
  const { sheets } = workbook, own = indexOf(selection), before = Math.min(Math.max(0, to), sheets.length), place = before > index ? before - 1 : before;
  sheetAt(workbook, index);
  if (place === index) return nothing(selection);
  const now = own === index ? place : own - Number(own > index) + Number(own - Number(own > index) >= place);
  return withActive(workbook, {
    ops: [{ path: ['sheets'], move: index, count: 1, to: place }], selection: { ...selection, path: ['sheets', now] },
  });
}

// Hides sheets, or shows them. One always has to be there to be seen.
export function showSheets(workbook: Workbook, selection: SheetSelection, indexes: readonly number[], isVisible: boolean): SheetCommand {
  const changed = indexes.filter((index) => isShown(sheetAt(workbook, index)) !== isVisible);
  if (!isVisible && workbook.sheets.every((sheet, i) => !isShown(sheet) || changed.includes(i))) return nothing(selection);
  const now = applyAll(workbook, changed.map((index) => ({ path: ['sheets', index, 'state'], set: isVisible ? undefined : 'hidden' })));
  return {
    ops: changed.map((index) => ({ path: ['sheets', index, 'state'], set: isVisible ? undefined : 'hidden' })),
    selection: isVisible && changed.length ? first(changed[0]!) : seen(now, selection),
  };
}

// The selection, or the first cell of the nearest sheet that is shown.
function seen({ sheets }: Workbook, selection: SheetSelection): SheetSelection {
  const own = Math.min(indexOf(selection), sheets.length - 1);
  if (isShown(sheets[own]!) && own === indexOf(selection)) return selection;
  const after = sheets.findIndex((sheet, i) => i >= own && isShown(sheet));
  return first(after >= 0 ? after : sheets.findLastIndex(isShown));
}

export function setTabColor(
  workbook: Workbook, selection: SheetSelection, color: Color | null, indexes: readonly number[] = [indexOf(selection)],
): SheetCommand {
  const set = color ?? undefined, changed = indexes.filter((index) => !equal(sheetAt(workbook, index).tabColor, set));
  return { ops: changed.map((index) => ({ path: ['sheets', index, 'tabColor'], set })), selection };
}

// What referred to them is #REF!, and names that were known only there go with them.
export function deleteSheets(
  workbook: Workbook, selection: SheetSelection, indexes: readonly number[] = [indexOf(selection)],
): SheetCommand {
  const gone = [...new Set(indexes)].sort((a, b) => b - a);
  for (const index of gone) sheetAt(workbook, index);
  if (!gone.length || workbook.sheets.every((sheet, i) => !isShown(sheet) || gone.includes(i))) return nothing(selection);
  let book = workbook;
  const ops: Op[] = [];
  for (const index of gone) {
    const { id } = book.sheets[index]!;
    const names = book.names.flatMap(({ sheet }, at): Op[] => (sheet === id ? [{ path: ['names'], at, remove: 1, insert: [] }] : []));
    names.reverse();                       // so that each is still where it was
    const without = applyAll(book, names);
    const next: Op[] = [
      ...names, { path: ['sheets'], at: index, remove: 1, insert: [] }, ...shiftReferences(without, id, { remove: true }),
    ];
    ops.push(...next);
    book = applyAll(book, next);
  }
  const own = indexOf(selection), before = gone.filter((index) => index < own).length;
  return withActive(workbook, {
    ops,
    selection: gone.includes(own)
      ? seen(book, { ...first(own - before), path: ['sheets', own - before + (own - before >= book.sheets.length ? 1 : 0)] })
      : { ...selection, path: ['sheets', own - before] },
  });
}

// ---- copies ----

// A copy that stands on its own: what says the name of the sheet means the copy, tables have names of their own, and names
// for cells of the sheet are known in the copy with cells of the copy.
export function duplicateSheet(
  workbook: Workbook, selection: SheetSelection,
  { index = indexOf(selection), at = index + 1, name }: { readonly index?: number; readonly at?: number; readonly name?: string } = {},
): SheetCommand {
  const sheet = sheetAt(workbook, index);
  const called = sheetName(name ?? sheet.name.replace(/ \(\d+\)$/, ''), workbook.sheets.map((other) => other.name));
  const id = idFor(workbook), tables = new Map<string, string>();
  for (const { name: old } of sheet.tables ?? []) tables.set(old, freeTableName(workbook, old, [...tables.values()]));
  const own = (formula: string): string => {
    const here = withReferences(formula, ({ prefix, behind, end }) => {
      const { sheet: named, book, last } = prefix ?? {};
      const isHere = named !== undefined && book === undefined && last === undefined && sameName(named, sheet.name);
      return isHere ? prefixName({ sheet: called }) + formula.slice(behind, end) : undefined;
    });
    return [...tables].reduce((text, [from, to]) => renameInFormula(text, from, to), here);
  };
  const changed: CellChange[] = [];
  sheet.grid.eachFormula((row, column, cell) => {
    if (cell.formula !== undefined && own(cell.formula) !== cell.formula) {
      changed.push([row, column, { ...cell, formula: own(cell.formula) }]);
    }
  });
  const texts = [...textsIn(sheet, ['sheets', index])]
    .flatMap(({ path, text, kind }): Op[] => {
      const now = kind === 'title' ? text : withFormulas(text, kind, own);
      return now === text ? [] : [{ path: path.slice(2), set: now }];
    });
  const ids = new Map((sheet.comments ?? []).map((comment) => [comment.id, newGuid()])), copy = applyAll(sheet, texts);
  const drawings = copies((copy.drawings ?? []).map(({ drawing }) => drawing)).drawings;
  const tableIds = new Map((copy.tables ?? []).map((table) => [table.id, newId('t')]));
  // Slicers of what is on the sheet filter the copy of it, on their own. Pivot tables elsewhere are filtered by both.
  const slicing = ({ cache, ...slicer }: Slicer): Slicer => {
    const { items } = slicer;
    if (items.from === 'table') return tableIds.has(items.table) ? { ...slicer, items: { ...items, table: tableIds.get(items.table)! } } : { ...slicer, ...(cache !== undefined && { cache }) };
    const pivots = items.pivots?.map((pivot) => (pivot.sheet === sheet.id ? { ...pivot, sheet: id } : pivot));
    return equal(pivots, items.pivots) ? { ...slicer, ...(cache !== undefined && { cache }) } : { ...slicer, items: { ...items, ...(pivots && { pivots }) } };
  };
  const made: Sheet = {
    ...copy, id, name: called, ...(changed.length ? { grid: sheet.grid.edited({ cells: changed }) } : {}),
    ...(copy.tables && { tables: copy.tables.map((table) => ({ ...table, id: tableIds.get(table.id)!, name: tables.get(table.name)! })) }),
    ...(copy.comments && {
      comments: copy.comments.map((comment) => ({
        ...comment, id: ids.get(comment.id)!,
        ...(comment.parent !== undefined && { parent: ids.get(comment.parent) ?? comment.parent }),
      })),
    }),
    ...(copy.drawings && { drawings: copy.drawings.map((item, i) => ({ ...item, drawing: drawings[i]!, ...(item.slicer && { slicer: slicing(item.slicer) }) })) }),
  };
  const names = workbook.names.flatMap((one): DefinedName[] => {
    const formula = own(one.formula), isOwn = one.sheet === sheet.id;
    if (
      one.macro || !(isOwn || (one.sheet === undefined && formula !== one.formula)) ||
      (!isOwn && workbook.names.some((other) => other.sheet === sheet.id && sameName(other.name, one.name)))
    ) return [];
    return [{ ...one, formula, sheet: id }];
  });
  return withActive(workbook, {
    ops: [
      { path: ['sheets'], at, remove: 0, insert: [made] },
      ...(names.length ? [{ path: ['names'], at: workbook.names.length, remove: 0, insert: names }] : []),
    ],
    selection: first(at),
  });
}
