// Which formulas depend on which cells. A range is one node, however many cells it has: cells lead to the ranges they are
// in, and those to the formulas that use them.
import type { Cell, DataTable } from '../model.ts';
import { parseRange } from '../refs.ts';
import { Blocks } from './cells.ts';
import type { Program } from './compile.ts';
import { type Area, areaSize, contains, isCell, type Value } from './values.ts';

// There may be a million of these, so what most of them do not have takes no object of its own.
export class Formula {
  readonly sheet: number;
  readonly row: number;
  readonly column: number;
  readonly text: string;
  readonly kind: 'cell' | 'array' | 'spill' | 'table'; // one value; a fixed range; as much as it needs; a what-if table
  readonly table: DataTable | undefined;
  program: Program | undefined;
  previous: readonly (Value | undefined)[] = NOTHING; // while it is dirty: what was in its cells before
  dirty = false;
  pending = 0;                             // how many of the cells and ranges it uses are still to be calculated
  waiting: Formula[] | undefined;          // others that found this one not calculated yet
  wanted: Area | undefined;                // what it would fill if other cells were not in the way
  #filled: Area | undefined;               // if it is not just its own cell

  constructor(sheet: number, row: number, column: number, cell: Cell) {
    this.sheet = sheet;
    this.row = row;
    this.column = column;
    this.text = cell.formula ?? '';
    this.table = cell.table;
    this.kind = cell.table ? 'table' : cell.dynamic ? 'spill' : cell.array === undefined ? 'cell' : 'array';
    const range = parseRange(cell.table?.range ?? cell.array ?? '');
    if (range) this.area = { sheet, ...range };
  }

  // The cells it fills.
  get area(): Area {
    return this.#filled ?? { sheet: this.sheet, top: this.row, left: this.column, bottom: this.row, right: this.column };
  }
  set area(area: Area) {
    this.#filled = area.top === this.row && area.left === this.column && isCell(area) ? undefined : area;
  }
}
export const NOTHING: readonly undefined[] = [];

// What comes of calculating a formula that reads cells which are still to be calculated: these formulas come first.
export class Needs {
  readonly formulas: readonly Formula[];
  constructor(formulas: readonly Formula[]) {
    this.formulas = formulas;
  }
}

interface RangeNode {
  readonly area: Area;
  readonly dependents: Set<Formula>;
  pending: number;                         // how many of its cells are still to be calculated
  touched: number;                         // the last round that told its dependents
}

// Finds the ranges that a cell is in. Ranges are kept by size: one of up to 2^h rows and 2^w columns lies in at most four
// tiles of that size, so a look at one tile for each size in use finds them all.
class RangeIndex {
  readonly #byName = new Map<string, RangeNode>();
  readonly #tiles = new Map<number, RangeNode[]>();
  readonly #sizes = new Map<number, number>(); // how many ranges of each size there are

  get(area: Area): RangeNode {
    const name = nameOf(area);
    let node = this.#byName.get(name);
    if (!node) {
      node = { area, dependents: new Set(), pending: 0, touched: 0 };
      this.#byName.set(name, node);
      const size = sizeOf(area);
      this.#sizes.set(size, (this.#sizes.get(size) ?? 0) + 1);
      for (const tile of tilesOf(area, size)) {
        const list = this.#tiles.get(tile);
        if (list) list.push(node);
        else this.#tiles.set(tile, [node]);
      }
    }
    return node;
  }

  find(area: Area): RangeNode | undefined {
    return this.#byName.get(nameOf(area));
  }

  delete(node: RangeNode): void {
    this.#byName.delete(nameOf(node.area));
    const size = sizeOf(node.area);
    const left = this.#sizes.get(size)! - 1;
    if (left) this.#sizes.set(size, left);
    else this.#sizes.delete(size);
    for (const tile of tilesOf(node.area, size)) {
      const list = this.#tiles.get(tile)!;
      list.splice(list.indexOf(node), 1);
      if (!list.length) this.#tiles.delete(tile);
    }
  }

  at(row: number, column: number, visit: (node: RangeNode) => void): void {
    for (const size of this.#sizes.keys()) {
      const list = this.#tiles.get(tileOf(size, row >> (size >> 4), column >> (size & 15)));
      if (list) for (const node of list) if (contains(node.area, node.area.sheet, row, column)) visit(node);
    }
  }
}

const nameOf = ({ top, left, bottom, right }: Area): string => `${top},${left},${bottom},${right}`;
const bits = (count: number): number => 32 - Math.clz32(count - 1);
const sizeOf = (area: Area): number => bits(area.bottom - area.top + 1) * 16 + bits(area.right - area.left + 1);
const tileOf = (size: number, row: number, column: number): number => (size * 2 ** 21 + row) * 2 ** 14 + column;
function tilesOf(area: Area, size: number): Set<number> {
  const height = size >> 4, width = size & 15;
  const tiles = new Set<number>();
  for (const row of [area.top, area.bottom]) for (const column of [area.left, area.right]) tiles.add(tileOf(size, row >> height, column >> width));
  return tiles;
}

export class Graph {
  readonly #cells: Blocks<Formula | Set<Formula>>[] = [];
  readonly #ranges: RangeIndex[] = [];

  add(formula: Formula): void {
    this.#precedents(formula, (area) => {
      if (!isCell(area)) return void (this.#ranges[area.sheet] ??= new RangeIndex()).get(area).dependents.add(formula);
      const cells = (this.#cells[area.sheet] ??= new Blocks()), there = cells.get(area.top, area.left);
      if (there === undefined) cells.set(area.top, area.left, formula);
      else if (there instanceof Set) there.add(formula);
      else if (there !== formula) cells.set(area.top, area.left, new Set([there, formula]));
    });
  }

  remove(formula: Formula): void {
    this.#precedents(formula, (area) => {
      if (!isCell(area)) {
        const index = this.#ranges[area.sheet];
        const node = index?.find(area);
        if (node?.dependents.delete(formula) && !node.dependents.size) index!.delete(node);
        return;
      }
      const cells = this.#cells[area.sheet], there = cells?.get(area.top, area.left);
      if (there === formula || (there instanceof Set && there.delete(formula) && !there.size)) cells!.set(area.top, area.left, undefined);
    });
  }

  #precedents(formula: Formula, visit: (area: Area) => void): void {
    for (const area of precedentsOf(formula)) if (areaSize(area) > 0) visit(area);
  }

  // The formulas that use a cell by itself, and the ranges in use that it is in.
  direct(sheet: number, row: number, column: number, visit: (formula: Formula) => void): void {
    const there = this.#cells[sheet]?.get(row, column);
    if (there instanceof Set) for (const formula of there) visit(formula);
    else if (there) visit(there);
  }
  ranges(sheet: number, row: number, column: number, visit: (node: RangeNode) => void): void {
    this.#ranges[sheet]?.at(row, column, visit);
  }
}

export function* precedentsOf(formula: Formula): Generator<Area> {
  for (const locate of formula.program?.precedents ?? []) yield* locate(formula.sheet, formula.row, formula.column) ?? [];
}
