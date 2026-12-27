// Writing in a cell: nothing of it is in the workbook until it is entered. While it is a formula, the arrows and the pointer pick
// references for it.
import { applyAll } from '../../core/document/op.ts';
import type { Typing } from '../../core/text/edit/input/typing.ts';
import type { Press } from '../../core/text/edit/input/index.ts';
import { editableText, enterText, type EnterOptions } from '../edit/enter.ts';
import { cellRange, select, selected, type EditContext, type SheetCommand, type SheetSelection } from '../edit/selection.ts';
import { toLocal } from '../formula/locales/index.ts';
import { FormulaError } from '../formula/parse.ts';
import { withMerges } from '../layout/navigate.ts';
import type { Workbook } from '../model.ts';
import { rangeName } from '../refs.ts';
import { moveOn, moveTo, type SheetView } from './moving.ts';
import { gapAt, isFormula, referenceTo, separatorOf, turnReferences, type Span } from './picking.ts';
import { tableReferenceTo } from './table-picking.ts';
import { sheetOf } from './selection.ts';
import type { Editing, SheetInputOptions, SheetState } from './state.ts';

export type Writing = ReturnType<typeof writingIn>;
type Move = Extract<Press, { readonly does: 'move' }>;

export const stay = (selection: SheetSelection): SheetCommand => ({ ops: [], selection: { ...selection } }); // something else has changed

export function writingIn({ view, context = {}, completes = true, canWrite, check }: Pick<SheetInputOptions, 'view' | 'context' | 'completes' | 'canWrite' | 'check'>, input: SheetState) {
  const { locale } = context;
  const write = (editing: Editing | undefined, selection: SheetSelection): SheetCommand => {
    if (!editing || input.editing || canWrite?.(selection) !== false) input.editing = editing;
    return stay(selection);
  };
  const begin = (text: string, selection: SheetSelection, isNew = true): SheetCommand => write({ text, from: text.length, to: text.length, isNew }, selection);

  // Enters what has been written, if anything, and goes on from there.
  function enter(
    document: Workbook, selection: SheetSelection, next: (selection: SheetSelection, view: SheetView) => SheetSelection, how: Pick<EnterOptions, 'all' | 'array'> = {},
  ): SheetCommand {
    const { editing } = input;
    let ops: SheetCommand['ops'] = [];
    // What is refused stays as it was written, to be put right.
    try {
      if (editing) ({ ops } = enterText(document, selection, editing.text, { ...context, ...how }));
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      return write({ ...editing!, problem: error }, selection);
    }
    if (editing && !ops.length && editing.text !== editableText(document, selection, context)) return write(editing, selection);
    const why = check && ops.length ? check(applyAll(document, ops), selection) : undefined;
    if (why !== undefined) return write({ ...editing!, problem: new Error(why) }, selection);
    const seen = input.viewOf(document, sheetOf(selection));
    input.editing = undefined;
    return { ops, selection: next(selection, seen) };
  }

  // Tab goes on beside, and Enter after it below where the first Tab was.
  function goOn(document: Workbook, selection: SheetSelection, by: 'row' | 'column', back: boolean): SheetCommand {
    const { active, index, ranges } = selected(document, selection), { tabbed } = input;
    const column = tabbed && tabbed.to.active === selection.active && tabbed.to.ranges === selection.ranges ? tabbed.column : active.column;
    const isAround = ranges.length > 1 || rangeName(ranges[0]!) !== rangeName(withMerges(document.sheets[index]!, cellRange(active)));
    const edit = enter(document, selection, (now, seen) =>
      moveOn(document, by === 'row' && !isAround ? select(index, cellRange({ row: active.row, column })) : now, by, back, seen));
    input.tabbed = by === 'column' && !isAround && !input.editing ? { column, to: edit.selection } : undefined;
    return edit;
  }

  // Puts the cells that are pointed at into the formula. `adds`: beside those before, as another argument.
  function pick(document: Workbook, selection: SheetSelection, cells: SheetSelection, adds = false): SheetCommand | undefined {
    const { editing } = input, gap = editing && (editing.picked ? [editing.picked.at, editing.picked.end] as const : gapAt(editing, locale));
    if (!editing || !gap) return undefined;
    const { index, sheet, ranges, active } = selected(document, cells), range = ranges.at(-1)!, one = cellRange(active), isMore = adds && editing.picked !== undefined;
    const meant = rangeName(range) === rangeName(withMerges(sheet, one)) ? one : range, isHere = index === sheetOf(selection);
    const inTable = tableReferenceTo(meant, sheet, isHere ? selected(document, selection).active : undefined);
    const name = inTable === undefined ? referenceTo(meant, isHere ? undefined : sheet) : toLocal(inTable, locale);
    const at = isMore ? gap[1] : gap[0], between = isMore ? separatorOf(locale) : '', begins = at + between.length, end = begins + name.length;
    const text = editing.text.slice(0, at) + between + name + editing.text.slice(gap[1]);
    return write({ ...editing, text, from: end, to: end, picked: { at: begins, end, cells } }, selection);
  }

  return {
    write, begin, enter, goOn, pick,

    open: (document: Workbook, selection: SheetSelection): SheetCommand => begin(editableText(document, selection, context), selection, false),

    type(document: Workbook, selection: SheetSelection, { from, to, text, select: [first, last] }: Typing): SheetCommand {
      const { picked: _, problem: __, ...old } = input.editing ?? { text: '', from: 0, to: 0, isNew: true }, start = Math.max(0, old.from + from), at = start + text.length;
      const written = old.text.slice(0, start) + text + old.text.slice(old.to + to);
      const isAtEnd = at === written.length && !first && !last, more = completes && old.isNew && text && isAtEnd ? completion(document, selection, written) : '';
      return write({ ...old, text: written + more, from: at + first, to: at + last + more.length }, selection);
    },

    // Whether a press on a cell goes into the formula: so it does where a reference can stand.
    canPick: (): boolean => input.editing !== undefined && (input.editing.picked !== undefined || gapAt(input.editing, locale) !== undefined),

    // The arrows pick from the cell on, or from what was pointed at last. Undefined: they are for the text, or lead out of it.
    pickBy(document: Workbook, selection: SheetSelection, press: Move): SheetCommand | undefined {
      const { editing } = input, gap = editing?.isNew && !editing.picked ? gapAt(editing, locale) : undefined, index = input.sheet(document, selection);
      const { top: row, left: column } = view().window.panes.at(-1)!.cells;
      const from = editing?.picked && document.sheets[sheetOf(editing.picked.cells)] ? editing.picked.cells
        : gap?.[0] !== gap?.[1] || !gap ? undefined
        : index === sheetOf(selection) ? select(index, cellRange(selected(document, selection).active)) : select(index, cellRange({ row, column }));
      return from && pick(document, selection, moveTo(document, from, press, view()));
    },

    // Another name in the place of the one from `at` to `end`, whose cells have been dragged. The caret stays behind what it is behind.
    rename(selection: SheetSelection, [at, end]: Span, name: string, cells: SheetSelection): SheetCommand {
      const { picked, problem: _, ...old } = input.editing!, now = at + name.length;
      const along = (index: number): number => (index >= end ? index + now - end : index > at ? now : index);
      const again = picked && (picked.at === at ? { at, end: now, cells } : { ...picked, at: along(picked.at), end: along(picked.end) });
      return write({ ...old, text: old.text.slice(0, at) + name + old.text.slice(end), from: along(old.from), to: along(old.to), ...(again && { picked: again }) }, selection);
    },

    turn(selection: SheetSelection): SheetCommand | undefined { // F4
      const { editing } = input, turned = editing && turnReferences(editing, locale);
      if (!turned) return undefined;
      const { picked, ...rest } = editing!, isSame = picked && turned.to === picked.end + turned.text.length - editing!.text.length;
      return write({ ...rest, ...turned, ...(isSame && { picked: { ...picked, end: turned.to } }) }, selection);
    },

    put: (selection: SheetSelection, text: string): SheetCommand => { // at the caret, or into the empty cell
      const { picked: _, problem: __, ...old } = input.editing ?? { text: '', from: 0, to: 0, isNew: true }, at = old.from + text.length;
      return write({ ...old, text: old.text.slice(0, old.from) + text + old.text.slice(old.to), from: at, to: at }, selection);
    },

    // Another sheet: to pick references there, if it is a formula that is being written, or else to go there.
    show(document: Workbook, selection: SheetSelection, index: number): SheetCommand {
      const { editing } = input, own = sheetOf(selection);
      if (!editing || !isFormula(editing.text)) return enter(document, selection, (now) => (index === own || input.editing ? now : select(index, startOf(document, index))));
      const { sheet: _, ...rest } = editing;
      return write(index === own ? rest : { ...rest, sheet: document.sheets[index]!.id }, selection);
    },
  };

  // The rest of the one text in the cells above and below that begins like this.
  function completion(document: Workbook, selection: SheetSelection, typed: string): string {
    if (isFormula(typed) || !typed.trim()) return '';
    const { sheet: { grid }, active: { row, column } } = selected(document, selection), start = typed.toLowerCase();
    let found: string | undefined;
    for (const step of [-1, 1]) for (let at = row + step, left = MOST; at >= 0 && left > 0; at += step, left--) {
      const value = grid.cell(at, column)?.value;
      if (value === undefined) break;      // only what hangs together with the cell
      if (typeof value !== 'string' || value.length <= typed.length || !value.toLowerCase().startsWith(start)) continue;
      if (found !== undefined && found.toLowerCase() !== value.toLowerCase()) return '';
      found ??= value;
    }
    return found?.slice(typed.length) ?? '';
  }
}

const MOST = 1000;                         // cells that are looked through for a completion, above and below

const startOf = (document: Workbook, index: number): string => {
  const { active = 'A1' } = document.sheets[index]?.view ?? {};
  return active;
};
