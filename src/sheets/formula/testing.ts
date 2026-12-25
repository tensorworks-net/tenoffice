// For tests: workbooks written as { Sheet1: { A1: 1, B1: '=A1+1' } }, and what their cells show.
import { apply, type Op } from '../../core/document/op.ts';
import { gridOf } from '../grid.ts';
import type { Cell, Scalar, Sheet, Workbook } from '../model.ts';
import { cellName, parseCell } from '../refs.ts';
import { Calculation } from './calculation.ts';
import { Matrix } from './values.ts';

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
