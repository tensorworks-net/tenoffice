// Which formulas depend on which cells. A range is one node, however many cells it has: cells lead to the ranges they are
// in, and those to the formulas that use them.
import type { Cell, DataTable } from '../model.ts';
import { parseRange } from '../refs.ts';
import { Blocks } from './cells.ts';
import type { Program } from './compile.ts';
import type { Lines } from './lines.ts';
import { type Area, areaSize, contains, isCell, type Value } from './values.ts';

const cellArea = (sheet: number, row: number, column: number): Area => ({ sheet, top: row, left: column, bottom: row, right: column });

// There may be a million of these, so what most of them do not have takes no object of its own.
export class Formula {
  readonly sheet: number;
  row: number;                             // it goes along with its row and column
  column: number;
  readonly kind: 'cell' | 'array' | 'spill' | 'table'; // one value; a fixed range; as much as it needs; a what-if table
  readonly table: DataTable | undefined;
  program: Program | undefined;
  previous: Value | undefined;             // while it is dirty: what was in its cell before
  dirty = false;
  pending = 0;                             // how many of the cells and ranges it uses are still to be calculated
  waiting: Formula[] | undefined;          // others that found this one not calculated yet
  several: Several | undefined;            // if it is not for one value

  constructor(sheet: number, row: number, column: number, cell: Cell) {
    this.sheet = sheet;
    this.row = row;
    this.column = column;
    this.table = cell.table;
    this.kind = cell.table ? 'table' : cell.dynamic ? 'spill' : cell.array === undefined ? 'cell' : 'array';
    if (this.kind === 'cell') return;
    const range = parseRange(cell.table?.range ?? cell.array ?? '');
    this.several = { area: range ? { sheet, ...range } : cellArea(sheet, row, column), previous: [], wanted: undefined };
  }

  // The cells it fills.
  get area(): Area {
    return this.several?.area ?? cellArea(this.sheet, this.row, this.column);
  }

  // Its row or column is elsewhere.
  moveTo(row: number, column: number): void {
    if (this.several) {
      const { top, left, bottom, right, sheet } = this.several.area;
      this.several.area = { sheet, top: row, left: column, bottom: bottom + row - top, right: right + column - left };
    }
    this.row = row;
    this.column = column;
  }
}
interface Several {
  area: Area;
  previous: readonly (Value | undefined)[]; // of all its cells
  wanted: Area | undefined;                // what it would fill if other cells were not in the way
}

// What comes of calculating a formula that reads cells which are still to be calculated: these formulas come first.
export class Needs {
  readonly formulas: readonly Formula[];
  constructor(formulas: readonly Formula[]) {
    this.formulas = formulas;
  }
}

// Who uses something: mostly one, and then without a set.
type Users = Formula | Set<Formula> | undefined;
export function eachUser(users: Users, visit: (formula: Formula) => void): void {
  if (users instanceof Set) for (const formula of users) visit(formula);
  else if (users) visit(users);
}
function withUser(users: Users, formula: Formula): Users {
  if (users === undefined || users === formula) return formula;
  return users instanceof Set ? users.add(formula) : new Set([users, formula]);
}
const withoutUser = (users: Users, formula: Formula): Users =>
  (users === formula || (users instanceof Set && users.delete(formula) && !users.size) ? undefined : users);

export interface RangeNode {
  area: Area;
  users: Users;
  pending: number;                         // how many of its cells are still to be calculated
  touched: number;                         // the last round that told its users
  early: number;                           // of the formulas done before their turn, how many there were when it last marked its users
  next: RangeNode | undefined;             // another with the same hash
}

// Finds the ranges that a cell is in. Ranges are kept by size: one of up to 2^h rows and 2^w columns lies in at most four
// tiles of that size, so a look at one tile for each size in use finds them all.
class RangeIndex {
  readonly #byHash = new Map<number, RangeNode>();
  readonly #tiles = new Map<number, RangeNode[]>();
  readonly #counts = new Map<number, number>(); // how many ranges of each size there are
  #sizes: readonly number[] = [];

  find(area: Area): RangeNode | undefined {
    let node = this.#byHash.get(hashOf(area));
    while (node && !sameArea(node.area, area)) node = node.next;
    return node;
  }

  add(area: Area, formula: Formula): void {
    const known = this.find(area);
    if (known) known.users = withUser(known.users, formula);
    else this.#put({ area, users: formula, pending: 0, touched: 0, early: 0, next: undefined });
  }
  #put(node: RangeNode): void {
    const { area } = node, hash = hashOf(area), size = sizeOf(area), count = this.#counts.get(size) ?? 0;
    node.next = this.#byHash.get(hash);
    this.#byHash.set(hash, node);
    this.#counts.set(size, count + 1);
    if (!count) this.#sizes = [...this.#counts.keys()];
    eachTile(area, size, (tile) => {
      const list = this.#tiles.get(tile);
      if (list) list.push(node);
      else this.#tiles.set(tile, [node]);
    });
  }

  remove(area: Area, formula: Formula): void {
    const node = this.find(area);
    if (!node || (node.users = withoutUser(node.users, formula))) return;
    const hash = hashOf(area), size = sizeOf(area), left = this.#counts.get(size)! - 1;
    let first = this.#byHash.get(hash)!;
    if (first === node && !node.next) this.#byHash.delete(hash);
    else if (first === node) this.#byHash.set(hash, node.next!);
    else {
      while (first.next !== node) first = first.next!;
      first.next = node.next;
    }
    if (left) this.#counts.set(size, left);
    else this.#counts.delete(size);
    if (!left) this.#sizes = [...this.#counts.keys()];
    eachTile(area, size, (tile) => {
      const list = this.#tiles.get(tile)!;
      list.splice(list.indexOf(node), 1);
      if (!list.length) this.#tiles.delete(tile);
    });
  }

  at(row: number, column: number, visit: (node: RangeNode) => void): void {
    for (const size of this.#sizes) {
      const list = this.#tiles.get(tileOf(size, row >> (size >> 4), column >> (size & 15)));
      if (list) for (const node of list) if (contains(node.area, node.area.sheet, row, column)) visit(node);
    }
  }

  // Rows or columns came or went. Gives the formulas that have to be added again: what they use is one cell by now, or what another
  // range has become as well.
  move(lines: Lines): Formula[] {
    const all: RangeNode[] = [], again: Formula[] = [];
    for (const first of this.#byHash.values()) for (let node: RangeNode | undefined = first; node; node = node.next) all.push(node);
    const areas = all.map(({ area }) => lines.area(area));
    if (all.every(({ area }, i) => areas[i] === area)) return again;
    for (const map of [this.#byHash, this.#tiles, this.#counts]) map.clear();
    this.#sizes = [];
    for (const [i, node] of all.entries()) {
      const area = areas[i];
      if (!area || isCell(area) || this.find(area)) eachUser(node.users, (formula) => void again.push(formula));
      else {
        node.area = area;
        this.#put(node);
      }
    }
    return again;
  }
}

export const sameArea = (a: Area, b: Area): boolean => a.sheet === b.sheet && a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right;
const hashOf = ({ top, left, bottom, right }: Area): number =>
  (Math.imul(top, 0x9e3779b1) ^ Math.imul(left, 0x85ebca6b) ^ Math.imul(bottom, 0xc2b2ae35) ^ Math.imul(right, 0x27d4eb2f)) >>> 2;
const bits = (count: number): number => 32 - Math.clz32(count - 1);
const sizeOf = (area: Area): number => bits(area.bottom - area.top + 1) * 16 + bits(area.right - area.left + 1);
const tileOf = (size: number, row: number, column: number): number => (size * 2 ** 21 + row) * 2 ** 14 + column;
function eachTile({ top, left, bottom, right }: Area, size: number, visit: (tile: number) => void): void {
  const height = size >> 4, width = size & 15, lastRow = bottom >> height, lastColumn = right >> width;
  for (let row = top >> height; row <= lastRow; row++) for (let column = left >> width; column <= lastColumn; column++) visit(tileOf(size, row, column));
}

export class Graph {
  readonly #cells: Blocks<Formula | Set<Formula>>[] = [];
  readonly #ranges: RangeIndex[] = [];

  add(formula: Formula): void {
    for (const area of precedentsOf(formula)) {
      const { sheet, top, left } = area;
      if (isCell(area)) (this.#cells[sheet] ??= new Blocks()).set(top, left, withUser(this.#cells[sheet]!.get(top, left), formula));
      else if (areaSize(area) > 0) (this.#ranges[sheet] ??= new RangeIndex()).add(area, formula);
    }
  }

  remove(formula: Formula): void {
    for (const area of precedentsOf(formula)) {
      const { sheet, top, left } = area, users = this.#cells[sheet]?.get(top, left);
      if (!isCell(area)) this.#ranges[sheet]?.remove(area, formula);
      else if (users) this.#cells[sheet]!.set(top, left, withoutUser(users, formula));
    }
  }

  // What cells and ranges in a sheet are used by goes along with them. Gives the formulas that have to be added again.
  move(lines: Lines): Formula[] {
    this.#cells[lines.sheet]?.move(lines);
    return this.#ranges[lines.sheet]?.move(lines) ?? [];
  }

  // The formulas that use a cell by itself, and the ranges in use that it is in.
  direct(sheet: number, row: number, column: number, visit: (formula: Formula) => void): void {
    eachUser(this.#cells[sheet]?.get(row, column), visit);
  }
  ranges(sheet: number, row: number, column: number, visit: (node: RangeNode) => void): void {
    this.#ranges[sheet]?.at(row, column, visit);
  }
}

export function precedentsOf({ program, sheet, row, column }: Pick<Formula, 'program' | 'sheet' | 'row' | 'column'>): readonly Area[] {
  const { precedents = [] } = program ?? {}, [first] = precedents;
  return precedents.length === 1 ? first!(sheet, row, column) ?? [] : precedents.flatMap((locate) => locate(sheet, row, column) ?? []);
}
