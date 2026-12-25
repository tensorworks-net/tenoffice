// For tests: small workbooks written down quickly, and dice.
import { applyAll } from '../../core/document/op.ts';
import { gridOf } from '../grid.ts';
import type { Cell, Sheet, Workbook } from '../model.ts';
import { cellName, parseCell } from '../refs.ts';
import type { SheetCommand, SheetSelection } from './selection.ts';

// { A1: 1, B1: 'text', C1: '=A1+1', D1: { … } }
export type Cells = Readonly<Record<string, number | string | boolean | Cell>>;

const cellOf = (value: Cells[string]): Cell =>
  typeof value === 'object' ? value : typeof value === 'string' && value.startsWith('=') ? { formula: value.slice(1) } : { value };

export const sheet = (name: string, cells: Cells = {}, more: Partial<Sheet> = {}): Sheet => ({
  id: name,
  name,
  grid: gridOf({ cells: Object.entries(cells).map(([at, value]) => [parseCell(at)!.row, parseCell(at)!.column, cellOf(value)] as const) }),
  ...more,
});

export const workbook = (sheets: readonly Sheet[], more: Partial<Workbook> = {}): Workbook =>
  ({ kind: 'sheets', sheets, names: [], styles: {}, calculation: {}, media: {}, properties: {}, theme: {} as Workbook['theme'], ...more });

// The same back: formulas with '=', plain values as they are, other cells whole.
export function cellsOf({ grid }: Sheet): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [row, column, cell] of grid.cells()) {
    const keys = Object.keys(cell);
    result[cellName(row, column)] = keys.length === 1 && keys[0] === 'formula' ? `=${cell.formula}`
      : keys.length === 1 && keys[0] === 'value' ? cell.value
      : cell;
  }
  return result;
}

// Cells that are selected, the first one active unless another is named.
export const at = (ranges: string, active = ranges.split(/[ :]/)[0]!, sheet = 0): SheetSelection =>
  ({ path: ['sheets', sheet], ranges, active });

export const after = (book: Workbook, { ops }: SheetCommand): Workbook => applyAll(book, ops);

// Chance that is the same every time.
export type Dice = (below: number) => number;
export function random(seed: number): Dice {
  return (below) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}
export const pick = <T>(dice: Dice, from: readonly T[]): T => from[dice(from.length)]!;
