// For tests: workbooks written as { Sheet1: { A1: 1, B1: '=A1+1' } }, and what their cells show.
import { apply, type Op } from '../../core/document/op.ts';
import { editAlone } from '../../core/edit/alone.ts';
import type { Editing } from '../../core/edit/editing.ts';
import { gridOf } from '../grid.ts';
import type { Cell, Scalar, Sheet, Workbook } from '../model.ts';
import { cellName, parseCell } from '../refs.ts';
import { shiftReferences, type SheetEdit } from '../shift.ts';
import { Calculation } from './calculation.ts';
import type { Formula } from './graph.ts';
import { type Area, intersect, Matrix } from './values.ts';

export type Entry = Scalar | Cell;
export type Entries = Readonly<Record<string, Entry>>;

const isCellOf = (entry: Entry): entry is Cell => typeof entry === 'object' && !('error' in entry);
// Text that begins with = is a formula, with #= one that spills.
export const cellOf = (entry: Entry): Cell => {
  if (isCellOf(entry)) return entry;
  if (typeof entry !== 'string') return { value: entry };
  return entry.startsWith('=') ? { formula: entry.slice(1) } : entry.startsWith('#=') ? { formula: entry.slice(2), dynamic: true } : { value: entry };
};

export function sheetOf(name: string, cells: Entries, more: Partial<Sheet> = {}): Sheet {
  return { id: name, name, grid: gridOf({ cells: Object.entries(cells).map(([at, entry]) => {
    const { row, column } = parseCell(at)!;
    return [row, column, cellOf(entry)] as const;
  }) }), ...more };
}

export function workbookOf(sheets: Readonly<Record<string, Entries>> | readonly Sheet[], more: Partial<Workbook> = {}): Workbook {
  return {
    kind: 'sheets', media: {}, properties: {}, names: [], styles: {}, calculation: {}, theme: {} as Workbook['theme'],
    sheets: Array.isArray(sheets) ? sheets as readonly Sheet[] : Object.entries(sheets).map(([name, cells]) => sheetOf(name, cells)), ...more,
  };
}

const shown = (value: Scalar | undefined): Scalar | undefined => (typeof value === 'object' ? value.error : value);

// A workbook with its calculation: `at('B2')`, `range('A1:C1')`, and `edit` as the editor does it.
export class Bench {
  workbook: Workbook;
  readonly calculation: Calculation;

  private constructor(workbook: Workbook) {
    this.workbook = workbook;
    this.calculation = new Calculation(workbook);
  }
  static async of(sheets: Parameters<typeof workbookOf>[0], more?: Partial<Workbook>): Promise<Bench> {
    const bench = new Bench(workbookOf(sheets, more));
    await bench.calculation.finish();
    return bench;
  }

  at(cell: string, sheet = 0): Scalar | undefined {
    const { row, column } = parseCell(cell)!;
    return shown(this.calculation.value(sheet, row, column));
  }
  // The values from one cell to another, row by row.
  range(from: string, to: string, sheet = 0): (Scalar | undefined)[][] {
    const a = parseCell(from)!, b = parseCell(to)!;
    return Array.from({ length: b.row - a.row + 1 }, (_, r) => Array.from({ length: b.column - a.column + 1 }, (_, c) => shown(this.calculation.value(sheet, a.row + r, a.column + c))));
  }

  async apply(...ops: Op[]): Promise<string[]> {
    this.calculation.takeChanges();
    for (const op of ops) this.workbook = apply(this.workbook, op);
    this.calculation.update(this.workbook, ops);
    await this.calculation.finish();
    return this.calculation.takeChanges().map(({ sheet, row, column }) => (sheet ? `${sheet}!` : '') + cellName(row, column)).sort();
  }
  // Gives the cells that changed.
  set(cells: Readonly<Record<string, Entry | null>>, sheet = 0): Promise<string[]> {
    return this.apply({ path: ['sheets', sheet, 'grid'], edit: { cells: Object.entries(cells).map(([at, entry]) => {
      const { row, column } = parseCell(at)!;
      return [row, column, entry === null ? null : cellOf(entry)];
    }) } });
  }
}

// ---- edits, compared with a calculation from scratch ----

// In the first sheet, unless a cell is called 'T!A1'.
interface Put { readonly put: Readonly<Record<string, Entries[string] | null>> }
export type Edit = SheetEdit | (SheetEdit & Put) | Put | readonly Op[];

// A workbook with its calculation that is edited as commands do it. After each edit all values are what they are when calculated from
// scratch, also when edits are taken back and made again.
export class Following {
  readonly calculation: Calculation;
  readonly editor: Editing<Workbook>;
  #ops: readonly Op[] = [];
  #edits = 0;

  constructor(workbook: Workbook) {
    this.editor = editAlone(workbook);
    this.calculation = new Calculation(workbook);
    this.editor.on(({ ops }) => { this.#ops = ops; this.#edits++; });
  }
  static async of(sheets: Readonly<Record<string, Entries>>, more: Partial<Workbook> = {}, first: Partial<Sheet> = {}): Promise<Following> {
    const following = new Following(workbookOf(Object.entries(sheets).map(([name, cells], i) => sheetOf(name, cells, i ? {} : first)), more));
    await following.calculation.finish();
    return following;
  }

  get book(): Workbook {
    return this.editor.document;
  }
  #place(name: string): readonly [sheet: number, row: number, column: number] {
    const [cell, sheet] = name.split('!').reverse() as [string, string?], { row, column } = parseCell(cell)!;
    return [sheet === undefined ? 0 : this.book.sheets.findIndex((one) => one.name === sheet), row, column];
  }
  readonly value = (name: string): Scalar | undefined => {
    const value = this.calculation.value(...this.#place(name));
    return typeof value === 'object' ? value.error : value;
  };

  // The lines themselves, and what has to follow them; then the cells.
  #opsOf(edit: Edit): readonly Op[] {
    if (Array.isArray(edit)) return edit as readonly Op[];
    const { put, ...lines } = edit as Partial<Put>, ops: Op[] = [], [{ id }] = this.book.sheets as [Sheet];
    if ('insert' in lines || 'delete' in lines) ops.push({ path: ['sheets', 0, 'grid'], edit: gridEdit(lines as LinesEdit) }, ...shiftReferences(this.book, id, lines as LinesEdit));
    for (const [name, entry] of Object.entries(put ?? {})) {
      const [sheet, row, column] = this.#place(name);
      ops.push({ path: ['sheets', sheet, 'grid'], edit: { cells: [[row, column, entry === null ? null : cellOf(entry)] satisfies [number, number, Cell | null]] } });
    }
    return ops;
  }

  // Gives how many cells have another value. Without `finished` the calculation has only been told.
  readonly edit = async (edit: Edit, finished = true): Promise<number> => {
    this.#ops = [];
    this.editor.apply(this.#opsOf(edit));
    this.calculation.takeChanges();
    this.calculation.update(this.book, this.#ops);
    if (finished) await this.compare(JSON.stringify(edit));
    return this.calculation.takeChanges().length;
  };

  async compare(what: string): Promise<void> {
    await this.calculation.finish();
    const scratch = new Calculation(this.book, { all: true }), wrong: string[] = [];
    await scratch.finish();
    const unsure = new Set([...unsureIn(this.book, this.calculation), ...unsureIn(this.book, scratch)]);
    for (const [sheet, { name, grid }] of this.book.sheets.entries()) for (const [row, column, cell] of grid.cells()) {
      const [is, was] = [this.calculation, scratch].map((one) => JSON.stringify(one.value(sheet, row, column)));
      if (is !== was && !unsure.has(cellName(row, column) + sheet)) wrong.push(`${name}!${cellName(row, column)} ${cell.formula === undefined ? '' : `=${cell.formula}`} is ${is} and not ${was}`);
    }
    if (wrong.length) throw new Error(`After ${what}: ${wrong.slice(0, 5).join('; ')}`);
  }

  // Takes all back and makes it again.
  async backAndForth(): Promise<void> {
    const count = this.#edits;
    for (const does of ['undo', 'redo'] as const) for (let i = 0; i < count; i++) {
      this.#ops = [];                      // steps of which nothing was to be seen are passed over, so there may be fewer
      this.editor[does]();
      this.calculation.update(this.book, this.#ops);
      await this.compare(`${does} ${i}`);
    }
  }
}

// The cells of circles, those that two formulas want to fill, and all that depend on them: what these show may be up to who came first.
function unsureIn({ sheets }: Workbook, calculation: Calculation): Set<string> {
  const formulas = sheets.flatMap(({ grid }, sheet) => [...grid.cells()].flatMap(([row, column]) => {
    const formula = calculation.formulaIn(sheet, row, column);
    return formula?.row === row && formula.column === column ? [formula] : [];
  }));
  const spilling = formulas.filter(({ kind }) => kind === 'spill');
  const wants = (formula: Formula): Area => formula.several!.wanted ?? formula.area;
  const queue = [...calculation.circular, ...spilling.filter((one) => spilling.some((other) => other !== one && intersect(wants(one), wants(other))))];
  // It is not known of these what they look at.
  if (queue.length) queue.push(...formulas.filter(({ program }) => program!.volatile));
  const found = new Set(queue), cells = new Set<string>();
  for (const { sheet, area: { top, left, bottom, right } } of queue) {
    for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) {
      cells.add(cellName(row, column) + sheet);
      for (const user of calculation.usersOf(sheet, row, column)) if (!found.has(user)) queue.push(...(found.add(user), [user]));
    }
  }
  return cells;
}

type LinesEdit = Extract<SheetEdit, { insert: unknown } | { delete: unknown }>;
// As a grid does it: how many come before which.
function gridEdit(edit: LinesEdit): object {
  if (!('lines' in edit)) return edit;
  const { lines, ...what } = edit;
  return { ...what, stretches: lines.map(([first, last]) => [first, last + 1 - first]) };
}

// ---- results of formulas ----

// All the values of a formula that spills.
export async function spillOf(formula: string, cells: Entries = {}): Promise<(Scalar | undefined)[][]> {
  const bench = await Bench.of({ Sheet1: { ...cells, Z99: `#=${formula}` } });
  const area = bench.calculation.filled(0, 98, 25);
  return area ? bench.range('Z99', cellName(area.bottom, area.right)) : [[bench.at('Z99')]];
}

type Expected = Scalar | readonly (readonly Scalar[])[];
export type Cases = Readonly<Record<string, Expected>>;

// The results of formulas, to be compared with what is expected of them: `expect(await results(CASES)).toEqual(CASES)`.
// Numbers that agree to 12 digits are given as they are expected, errors as text, arrays as rows of values.
export async function results(cases: Cases, cells: Entries = {}, more?: Partial<Workbook>): Promise<Record<string, unknown>> {
  const { calculation } = await Bench.of({ Sheet1: cells }, more), at = { sheet: 0, row: 98, column: 25 };
  for (const formula of Object.keys(cases)) calculation.evaluate(formula, at);
  while (await calculation.load()) for (const formula of Object.keys(cases)) calculation.evaluate(formula, at);
  return Object.fromEntries(Object.entries(cases).map(([formula, expected]) => {
    const result = calculation.evaluate(formula, at);
    if (!(result instanceof Matrix)) return [formula, close(result, expected)];
    const rows = Array.isArray(expected) ? expected as readonly (readonly Scalar[])[] : [];
    return [formula, Array.from({ length: result.rows }, (_, row) => Array.from({ length: result.columns }, (_, column) => close(result.at(row, column), rows[row]?.[column])))];
  }));
}

const close = (value: Scalar | null, expected: unknown): unknown =>
  (typeof value === 'number' && typeof expected === 'number' && Math.abs(value - expected) <= 1e-12 * Math.max(Math.abs(value), Math.abs(expected)) ? expected : shown(value ?? undefined));
