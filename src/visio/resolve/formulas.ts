// The formulas of a page, one by one, for whoever has to work them all out.
import { placeOf, type CellPlace } from '../formula/parse.ts';
import { NO_FORMULA, type Cell, type Cells, type Section, type Sheet } from '../model.ts';
import type { PageSheets, SheetView } from './sheets.ts';

const isFormula = (formula: string | undefined): formula is string => formula !== undefined && formula !== NO_FORMULA && formula !== '';

// Which cells of a sheet have formulas. After a change most of it is still the same, and is not looked through again.
const inCells = new WeakMap<Cells, readonly CellPlace[]>(), inSections = new WeakMap<Section, readonly CellPlace[]>();
const placesIn = (cells: Cells, section?: string, row?: string): CellPlace[] => Object.entries(cells).flatMap(([name, { formula }]: [string, Cell]) => (isFormula(formula) ? [placeOf(name, section, row)] : []));
function ofCells(cells: Cells): readonly CellPlace[] {
  let known = inCells.get(cells);
  if (!known) inCells.set(cells, known = placesIn(cells));
  return known;
}
function ofSection(name: string, section: Section): readonly CellPlace[] {
  let known = inSections.get(section);
  if (!known) inSections.set(section, known = [...placesIn(section.cells ?? {}, name), ...Object.entries(section.rows).flatMap(([row, { cells }]) => placesIn(cells, name, row))]);
  return known;
}
function* ofSheet({ cells, sections }: Sheet): Generator<readonly CellPlace[]> {
  yield ofCells(cells);
  for (const [name, section] of Object.entries(sections)) yield ofSection(name, section);
}

// All places where a shape has a formula, of its own or from its master.
export function formulasOf({ levels }: SheetView): CellPlace[] {
  const all = new Map<string, CellPlace>();
  for (const level of levels) for (const places of ofSheet(level)) for (const place of places) if (!all.has(place.key)) all.set(place.key, place);
  return [...all.values()];
}

// Which sheets a sheet reads from is known once its formulas have been worked out, at least those that lead elsewhere.
const ELSEWHERE = /!|\b(?:PAR|LOC\w*|ANGLETO\w+|PAGE\w*|LISTORDER|\w+COUNT)\s*\(/i;
const looked = new WeakSet<object>();
export function lookAround(sheets: PageSheets): void {
  for (const view of [sheets.sheet, ...sheets.all()]) {
    if (looked.has(view.identity)) continue;
    looked.add(view.identity);
    for (const place of formulasOf(view)) if (ELSEWHERE.test(view.find(place)?.formula ?? '')) view.value(place);
  }
}
