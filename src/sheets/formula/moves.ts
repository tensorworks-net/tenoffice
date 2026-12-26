// Where cells have gone when rows, columns or whole sheets came, went or changed places, and what of a calculation can be
// taken along: a formula that refers to the same cells as before still has the same result, wherever they are now.
import { mapPath, type Op, type Path } from '../../core/document/op.ts';
import { type GridEdit, MAX_COLUMNS, MAX_ROWS, placesOf } from '../grid.ts';
import type { Workbook } from '../model.ts';
import { eachCell, type Formulas } from './formulas.ts';
import { type Formula, precedentsOf, sameArea } from './graph.ts';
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
    const step = stepOf(op);
    if (step) this.#steps.push(step);
    return step !== undefined;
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

function stepOf(op: Op): Step | undefined {
  if (op.path[0] !== 'sheets') return undefined;
  if (op.path.length === 1 && ('at' in op || 'move' in op)) {
    const back: Op = 'move' in op ? { ...op, move: op.to, to: op.move } : { path: op.path, at: op.at, remove: op.insert.length, insert: new Array<unknown>(op.remove).fill(null) };
    const through = <T extends { readonly sheet: number }>(one: T, by: Op): T | undefined => {
      const sheet = mapPath(['sheets', one.sheet], by)?.[1] as number | undefined;
      return sheet === undefined ? undefined : sheet === one.sheet ? one : { ...one, sheet };
    };
    return { area: (area) => through(area, op), origin: (cell) => through(cell, back) };
  }
  if (op.path[2] !== 'grid' || !('edit' in op)) return undefined;
  const edit = op.edit as GridEdit;
  return 'insert' in edit ? stepOfLines(op.path[1], edit.insert, placesOf(edit), 1) : 'delete' in edit ? stepOfLines(op.path[1], edit.delete, placesOf(edit), -1) : undefined;
}

// Rows or columns that came or went, at a few places or at thousands: for each range the place that counts is looked up.
function stepOfLines(sheet: Path[number] | undefined, what: 'rows' | 'columns', places: ReturnType<typeof placesOf>, sign: 1 | -1): Step {
  const [first, last, line, most] = what === 'rows' ? ['top', 'bottom', 'row', MAX_ROWS] as const : ['left', 'right', 'column', MAX_COLUMNS] as const;
  const sums = [0];                        // how far what is behind the first so many places has moved
  for (const [, count] of places) sums.push(sums.at(-1)! + sign * count);
  // How many of the places are before something.
  const placesBefore = (isBefore: (place: number) => boolean): number => {
    let low = 0, high = places.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (isBefore(middle)) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return {
    area: (area) => {
      if (area.sheet !== sheet) return area;
      const passed = placesBefore((i) => places[i]![0] + (sign < 0 ? places[i]![1] : 0) <= area[first]), by = sums[passed]!;
      if (passed < places.length && places[passed]![0] <= area[last]) return undefined;
      return !by ? area : area[last] + by >= most ? undefined : { ...area, [first]: area[first] + by, [last]: area[last] + by };
    },
    origin: (cell) => {
      if (cell.sheet !== sheet) return cell;
      const passed = placesBefore((i) => places[i]![0] + sums[i]! <= cell[line]), by = sums[passed]!;
      if (sign > 0 && passed && cell[line] < places[passed - 1]![0] + by) return undefined;
      return by ? { ...cell, [line]: cell[line] - by } : cell;
    },
  };
}

// The last calculation, seen from where things are now.
export class LastResults {
  readonly #formulas: Formulas;
  readonly #workbook: Workbook;            // as it was then
  readonly #unsure: ReadonlySet<Formula>;
  readonly #moves = new Moves();
  #hold = true;
  #tables = true;

  // `unsure` are formulas whose results are not only up to the cells they use.
  constructor(formulas: Formulas, workbook: Workbook, unsure: ReadonlySet<Formula>) {
    this.#formulas = formulas;
    this.#workbook = workbook;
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
  holdsFor(formula: Formula, workbook: Workbook): boolean {
    const { sheet, row, column, kind, area } = formula, program = formula.program!;
    if (!this.#hold || program.volatile || program.position || kind === 'table' || (!this.#tables && program.named)) return false;
    const last = this.#formulaAt(sheet, row, column);
    if (!last || last.dirty || last.kind !== kind || this.#unsure.has(last)) return false;
    const filled = this.#moves.area(last.area);
    if (!filled || filled.top !== row || filled.left !== column || (kind === 'array' && !sameArea(filled, area))) return false;
    const uses = precedentsOf(formula), used = precedentsOf(last);
    if (uses.length !== used.length) return false;
    for (const [i, area] of used.entries()) {
      const moved = this.#moves.area(area);
      if (!moved || !sameArea(moved, uses[i]!)) return false;
    }
    return program === last.program || saysTheSame(textOf(formula, workbook), textOf(last, this.#workbook));
  }
}

// What a formula says, in the workbook that it is of.
export const textOf = ({ sheet, row, column }: Formula, { sheets }: Workbook): string => sheets[sheet]?.grid.cell(row, column)?.formula ?? '';

// Whether two formulas differ in their places only.
export const saysTheSame = (a: string, b: string): boolean => a === b || withoutPlaces(a) === withoutPlaces(b);
const withoutPlaces = (formula: string): string => withReferences(formula, ({ area }) => (area ? '\0' : undefined));
