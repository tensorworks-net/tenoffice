// What shapes say about one another: formulas call another shape by its number, `Sheet.5!Width`. When shapes are copied the
// numbers are others, and when one is deleted those that asked for it stay at what they had.
import { setEntry } from '../../core/entries.ts';
import type { Path } from '../../core/document/op.ts';
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { placeOf } from '../formula/parse.ts';
import type { Cell, Cells, Connect, DrawingComment, Section, Sheet, VisioDocument, VisioShape } from '../model.ts';
import { relationsFormula, relationsIn, type Relations } from '../resolve/relations.ts';
import { contentsAt, placeIn, putCell } from './context.ts';

export const SHEET = /\bSheet\.(\d+)!/gi;

export const mentions = (formula: string): string[] => [...formula.matchAll(SHEET)].map(([, id]) => id!);

// Who is in a container is a formula as well, but not one that is worth nothing when one of them is gone: the others stay in it.
const RELATES = /^\s*SUM\s*\(\s*DEPENDSON\s*\(/i;
export const related = (relations: Relations): Cell => { const formula = relationsFormula(relations); return { value: 0, ...(formula !== undefined && { formula }) }; };
const among = (cell: Cell, idOf: (id: string) => string | undefined): Cell => related(new Map([...relationsIn(cell)].map(([kind, ids]) => [kind, ids.flatMap((id) => idOf(id) ?? [])])));

function mapCells(cells: Cells, change: (cell: Cell) => Cell): Cells {
  let changed: Record<string, Cell> | undefined;
  for (const [name, cell] of Object.entries(cells)) { const next = change(cell); if (next !== cell) setEntry(changed ??= { ...cells }, name, next); }
  return changed ?? cells;
}

export function mapSheetCells<S extends Sheet>(sheet: S, change: (cell: Cell) => Cell): S {
  const sections = Object.fromEntries(Object.entries(sheet.sections).map(([name, section]): [string, Section] => [name, {
    ...section, ...(section.cells && { cells: mapCells(section.cells, change) }), rows: Object.fromEntries(Object.entries(section.rows).map(([key, row]) => [key, { ...row, cells: mapCells(row.cells, change) }])),
  }]));
  return { ...sheet, cells: mapCells(sheet.cells, change), sections };
}

// With other numbers for the shapes that `ids` names. What asks for a shape that is not among them keeps its value only,
// unless `keep`: then it goes on asking.
export function renumbered(shape: VisioShape, ids: ReadonlyMap<string, string>, keep = false): VisioShape {
  const next = mapSheetCells(shape, (cell) => {
    const { formula, ...rest } = cell, asked = formula === undefined ? [] : mentions(formula);
    if (!asked.length) return cell;
    if (RELATES.test(formula!)) return among(cell, (id) => ids.get(id) ?? (keep ? id : undefined));
    if (!keep && asked.some((id) => !ids.has(id))) return rest;
    return { ...cell, formula: formula!.replace(SHEET, (all, id: string) => (ids.has(id) ? `Sheet.${ids.get(id)}!` : all)) };
  });
  return { ...next, id: ids.get(shape.id) ?? shape.id, ...(shape.shapes && { shapes: shape.shapes.map((one) => renumbered(one, ids, keep)) }) };
}

export function* everyShape(shapes: readonly VisioShape[]): Generator<VisioShape> { for (const shape of shapes) { yield shape; if (shape.shapes) yield* everyShape(shape.shapes); } }
export const idsOf = (shapes: readonly VisioShape[]): string[] => Array.from(everyShape(shapes), ({ id }) => id);

export function dropComments(draft: Draft<VisioDocument>, isGone: (comment: DrawingComment) => boolean): void {
  const { comments = [] } = draft.document;
  for (let i = comments.length - 1; i >= 0; i--) if (isGone(comments[i]!)) draft.remove(['comments'], i);
}

// Frees all shapes of a page from some that are gone: lines let go of them, and cells keep the values they had. What was said
// about them is gone as well.
export function letGo(draft: Draft<VisioDocument>, page: Path, gone: ReadonlySet<string>): void {
  const contents = contentsAt(draft.document, page);
  if (!contents) return;
  if (page[0] === 'pages') dropComments(draft, (one) => one.page === contents.id && one.shape !== undefined && gone.has(one.shape));
  const { connects = [] } = contents, isGone = ({ from, to }: Connect): boolean => gone.has(from) || gone.has(to);
  for (let i = connects.length - 1; i >= 0; i--) if (isGone(connects[i]!)) draft.remove([...page, 'connects'], i);
  const free = (path: Path, sheet: Sheet): void => {
    const look = (cells: Cells, section?: string, row?: string): void => {
      for (const [name, { formula, ...rest }] of Object.entries(cells)) {
        if (formula === undefined || !mentions(formula).some((id) => gone.has(id))) continue;
        putCell(draft, path, placeOf(name, section, row), RELATES.test(formula) ? among({ formula }, (id) => (gone.has(id) ? undefined : id)) : /^(?:Beg|End)Trigger$/.test(name) ? undefined : rest);
      }
    };
    look(sheet.cells);
    for (const [section, { rows, cells }] of Object.entries(sheet.sections)) { if (cells) look(cells, section); for (const [row, { cells: own }] of Object.entries(rows)) look(own, section, row); }
  };
  free([...page, 'sheet'], contents.sheet);
  for (const shape of everyShape(contents.shapes)) {
    const path = [...page, ...placeIn(contents, shape.id)!];
    free(path, shape);
    // Whole-shape glue is said by the trigger alone: with that gone, the ends have nothing to walk to
    for (const [trigger, end] of [['BegTrigger', 'Begin'], ['EndTrigger', 'End']] as const) {
      if (!mentions(shape.cells[trigger]?.formula ?? '').some((id) => gone.has(id))) continue;
      for (const axis of ['X', 'Y']) { const cell = draft.get<Cell>([...path, 'cells', end + axis]); if (cell?.formula) { const { formula: _, ...own } = cell; putCell(draft, path, placeOf(end + axis), own); } }
    }
  }
}
