// Where the value of a cell comes from and where it goes, over all sheets.
import type { Calculation, CellAddress } from '../calculation.ts';
import { type Area, areaSize, isError } from '../values.ts';

const nameOf = ({ sheet, top, left, bottom, right }: Area): string => `${sheet}:${top}:${left}:${bottom}:${right}`;
const areaOf = ({ sheet, row, column }: CellAddress): Area => ({ sheet, top: row, left: column, bottom: row, right: column });

// The ranges that the formula of a cell uses, each once. Those of other workbooks are not among them.
export function precedentsOf(calculation: Calculation, cell: CellAddress): Area[] {
  const known = new Set<string>(), { sheets } = calculation.workbook;
  return calculation.precedents(cell).filter((area) => {
    const name = nameOf(area), isNew = !known.has(name) && area.sheet < sheets.length;
    known.add(name);
    return isNew;
  });
}

// The cells whose formulas use a cell, in the order of reading.
export const dependentsOf = (calculation: Calculation, cell: CellAddress): CellAddress[] =>
  calculation.dependents(cell).sort((a, b) => a.sheet - b.sheet || a.row - b.row || a.column - b.column);

// The same level by level: first what the cell uses itself, then what that uses, as arrows are drawn when they are asked
// for again and again. Each range or cell comes once, at the first level where it occurs.
export function* precedentLevels(calculation: Calculation, cell: CellAddress): Generator<Area[], void> {
  const known = new Set<string>([nameOf(areaOf(cell))]), asked = new Set<string>();
  for (let areas: Area[] = [areaOf(cell)]; areas.length;) {
    const next: Area[] = [];
    for (const area of areas) {
      for (const from of formulasIn(calculation, area)) {
        const name = nameOf(areaOf(from));
        if (asked.has(name)) continue;
        asked.add(name);
        for (const one of precedentsOf(calculation, from)) {
          if (known.has(nameOf(one))) continue;
          known.add(nameOf(one));
          next.push(one);
        }
      }
    }
    if (next.length) yield next;
    areas = next;
  }
}
export function* dependentLevels(calculation: Calculation, cell: CellAddress): Generator<CellAddress[], void> {
  const known = new Set<string>([nameOf(areaOf(cell))]);
  for (let cells: CellAddress[] = [cell]; cells.length;) {
    const next: CellAddress[] = [];
    for (const from of cells) {
      for (const user of dependentsOf(calculation, from)) {
        const name = nameOf(areaOf(user));
        if (known.has(name)) continue;
        known.add(name);
        next.push(user);
      }
    }
    if (next.length) yield next;
    cells = next;
  }
}

// What is drawn for that: from each range that a formula uses to the formula, so many levels deep, and no more than `most`.
export interface Arrow { readonly from: Area; readonly to: CellAddress }

export function arrowsTo(calculation: Calculation, cell: CellAddress, levels: number, most = Infinity): Arrow[] {
  const arrows: Arrow[] = [], asked = new Set<string>();
  let areas: Area[] = [areaOf(cell)];
  for (let level = 0; level < levels && areas.length; level++) {
    const next: Area[] = [];
    for (const area of areas) {
      for (const to of formulasIn(calculation, area)) {
        const name = nameOf(areaOf(to));
        if (asked.has(name)) continue;
        asked.add(name);
        for (const from of precedentsOf(calculation, to)) {
          if (arrows.length >= most) return arrows;
          arrows.push({ from, to });
          next.push(from);
        }
      }
    }
    areas = next;
  }
  return arrows;
}
export function arrowsFrom(calculation: Calculation, cell: CellAddress, levels: number, most = Infinity): Arrow[] {
  const arrows: Arrow[] = [], asked = new Set<string>();
  let cells: CellAddress[] = [cell];
  for (let level = 0; level < levels && cells.length; level++) {
    const next: CellAddress[] = [];
    for (const from of cells) {
      const area = areaOf(from), name = nameOf(area);
      if (asked.has(name)) continue;
      asked.add(name);
      for (const to of dependentsOf(calculation, from)) {
        if (arrows.length >= most) return arrows;
        arrows.push({ from: area, to });
        next.push(to);
      }
    }
    cells = next;
  }
  return arrows;
}
// By way of the errors alone.
export const arrowsOfError = (calculation: Calculation, cell: CellAddress): Arrow[] =>
  traceError(calculation, cell).flatMap((from, i, path) => (i ? [{ from: areaOf(from), to: path[i - 1]! }] : []));

export function hasError(calculation: Calculation, area: Area): boolean {
  let found = false;
  calculation.each(area, (value) => (found = isError(value)));
  return found;
}

// From a cell with an error to the one where it comes from, by way of the first cell with an error that each formula uses.
export function traceError(calculation: Calculation, cell: CellAddress): CellAddress[] {
  const path = [cell], known = new Set<string>([nameOf(areaOf(cell))]);
  for (let at: CellAddress | undefined = cell; at;) {
    let from: CellAddress | undefined;
    for (const area of calculation.precedents(at)) {
      calculation.each(area, (value, row, column) => {
        const one = { sheet: area.sheet, row, column };
        if (!isError(value) || known.has(nameOf(areaOf(one)))) return false;
        from = one;
        return true;
      });
      if (from) break;
    }
    if (from) {
      path.push(from);
      known.add(nameOf(areaOf(from)));
    }
    at = from;
  }
  return path;
}

function* formulasIn({ workbook: { sheets } }: Calculation, { sheet, ...range }: Area): Generator<CellAddress> {
  const grid = sheets[sheet]?.grid;
  if (!grid) return;
  if (areaSize({ sheet, ...range }) === 1) return void (yield { sheet, row: range.top, column: range.left });
  for (const [row, column, cell] of grid.cells(range)) if (cell.formula !== undefined || cell.table || cell.array !== undefined) yield { sheet, row, column };
}
