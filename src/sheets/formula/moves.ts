// Where cells have gone when rows, columns or whole sheets came, went or changed places, and what of a calculation can be
// taken along: a formula that refers to the same cells as before still has the same result, wherever they are now.
import { mapPath, type Op } from '../../core/document/op.ts';
import { type GridEdit, MAX_COLUMNS, MAX_ROWS, placesOf } from '../grid.ts';
import { eachCell, type Formulas } from './formulas.ts';
import { type Formula, precedentsOf } from './graph.ts';
import { withReferences } from './references.ts';
import { type Area, isCell, type Value } from './values.ts';

export interface CellAddress { readonly sheet: number; readonly row: number; readonly column: number }

interface Step {
  readonly area: (area: Area) => Area | undefined;
  readonly origin: (cell: CellAddress) => CellAddress | undefined;
}

export class Moves {
  readonly #steps: Step[] = [];

  // Takes note of an operation. Says no if it does not move cells.
  add(op: Op): boolean {
    const steps = stepsOf(op);
    this.#steps.push(...steps);
    return steps.length > 0;
  }

  // The same cells afterwards; undefined if some are gone, or others have come between them.
  area(area: Area): Area | undefined {
    let moved: Area | undefined = area;
    for (const step of this.#steps) if (!(moved = step.area(moved))) return undefined;
    return moved;
  }
  cell({ sheet, row, column }: CellAddress): CellAddress | undefined {
    const moved = this.area({ sheet, top: row, left: column, bottom: row, right: column });
    return moved && { sheet: moved.sheet, row: moved.top, column: moved.left };
  }

  // Where what is in a cell now was before; undefined if it is new.
  origin(cell: CellAddress): CellAddress | undefined {
    let from: CellAddress | undefined = cell;
    for (let i = this.#steps.length - 1; i >= 0; i--) if (!(from = this.#steps[i]!.origin(from))) return undefined;
    return from;
  }
}

function stepsOf(op: Op): Step[] {
  if (op.path[0] !== 'sheets') return [];
  if (op.path.length === 1 && ('at' in op || 'move' in op)) {
    const back: Op = 'move' in op ? { ...op, move: op.to, to: op.move } : { path: op.path, at: op.at, remove: op.insert.length, insert: new Array<unknown>(op.remove).fill(null) };
    const through = <T extends { readonly sheet: number }>(one: T, by: Op): T | undefined => {
      const sheet = mapPath(['sheets', one.sheet], by)?.[1] as number | undefined;
      return sheet === undefined ? undefined : sheet === one.sheet ? one : { ...one, sheet };
    };
    return [{ area: (area) => through(area, op), origin: (cell) => through(cell, back) }];
  }
  if (op.path[2] !== 'grid' || !('edit' in op)) return [];
  const edit = op.edit as GridEdit, sheet = op.path[1];
  if (!('insert' in edit || 'delete' in edit)) return [];
  const what = 'insert' in edit ? edit.insert : edit.delete, [first, last, most] = what === 'rows' ? ['top', 'bottom', MAX_ROWS] as const : ['left', 'right', MAX_COLUMNS] as const;
  const line = what === 'rows' ? 'row' : 'column';
  // From the last place to the first, so that each is still where it was.
  return placesOf(edit).toReversed().map(([at, count]): Step => {
    const by = 'insert' in edit ? count : -count;
    return {
      area: (area) => {
        if (area.sheet !== sheet || at > area[last]) return area;
        if (area[first] < (by < 0 ? at + count : at) || area[last] + by >= most) return undefined;
        return { ...area, [first]: area[first] + by, [last]: area[last] + by };
      },
      origin: (cell) => {
        if (cell.sheet !== sheet || cell[line] < at) return cell;
        return by > 0 && cell[line] < at + by ? undefined : { ...cell, [line]: cell[line] - by };
      },
    };
  });
}

// The last calculation, seen from where things are now.
export class LastResults {
  readonly #formulas: Formulas;
  readonly #unsure: ReadonlySet<Formula>;
  readonly #moves = new Moves();
  #hold = true;
  #tables = true;

  // `unsure` are formulas whose results are not only up to the cells they use.
  constructor(formulas: Formulas, unsure: ReadonlySet<Formula>) {
    this.#formulas = formulas;
    this.#unsure = unsure;
  }

  // The workbook was rearranged once more. `hold`: nothing else has changed; `tables`: nor have they.
  add(ops: readonly Op[], hold: boolean, tables: boolean): void {
    for (const op of ops) this.#moves.add(op);
    this.#hold &&= hold;
    this.#tables &&= tables;
  }

  value(sheet: number, row: number, column: number): Value | undefined {
    const from = this.#moves.origin({ sheet, row, column });
    return from && this.#formulas.value(from.sheet, from.row, from.column);
  }

  // The cells that the formula in a cell filled, if they are still together.
  areaAt(sheet: number, row: number, column: number): Area | undefined {
    const formula = this.#formulaAt(sheet, row, column);
    return formula && this.#moves.area(formula.area);
  }
  // All cells of the formulas that filled more than one.
  *filled(): Generator<CellAddress> {
    for (const { area } of this.#formulas) {
      if (isCell(area)) continue;
      const cells: CellAddress[] = [];
      eachCell(area, (row, column) => void cells.push(...[this.#moves.cell({ sheet: area.sheet, row, column })].filter((cell) => cell !== undefined)));
      yield* cells;
    }
  }
  #formulaAt(sheet: number, row: number, column: number): Formula | undefined {
    const from = this.#moves.origin({ sheet, row, column });
    return from && this.#formulas.at(from.sheet, from.row, from.column);
  }

  // Whether a formula has what it had, so that its result need not be calculated.
  holdsFor(formula: Formula): boolean {
    const { sheet, row, column, text, kind, program, area } = formula;
    if (!this.#hold || program!.volatile || program!.position || kind === 'table' || (!this.#tables && text.includes('['))) return false;
    const last = this.#formulaAt(sheet, row, column);
    if (!last || last.dirty || last.kind !== kind || this.#unsure.has(last)) return false;
    const filled = this.#moves.area(last.area);
    if (!filled || filled.top !== row || filled.left !== column || (kind === 'array' && !same(filled, area))) return false;
    const uses = precedentsOf(formula), used = precedentsOf(last);
    for (;;) {
      const now = uses.next().value, then = used.next().value;
      if (!now || !then) return !now && !then && (program === last.program || saysTheSame(text, last.text));
      const moved = this.#moves.area(then);
      if (!moved || !same(moved, now)) return false;
    }
  }
}

const same = (a: Area, b: Area): boolean => a.sheet === b.sheet && a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right;

// Whether two formulas differ in their places only.
export const saysTheSame = (a: string, b: string): boolean => a === b || withoutPlaces(a) === withoutPlaces(b);
const withoutPlaces = (formula: string): string => withReferences(formula, ({ area }) => (area ? '\0' : undefined));
