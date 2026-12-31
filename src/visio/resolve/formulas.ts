// The formulas of a page, one by one, for whoever has to work them all out.
import { placeOf, type CellPlace } from '../formula/parse.ts';
import { NO_FORMULA, type Cell, type Cells, type Contents, type Section, type Sheet, type VisioDocument, type VisioShape } from '../model.ts';
import type { PageSheets, SheetView } from './sheets.ts';

const isFormula = (formula: string | undefined): formula is string => formula !== undefined && formula !== NO_FORMULA && formula !== '';

// Which cells of a sheet have formulas. After a change most of it is still the same, and is not looked through again.
const inCells = new WeakMap<Cells, readonly CellPlace[]>(), inSections = new WeakMap<Section, { name: string; places: readonly CellPlace[] }>();
// These cells remember the result of the last event. Reading them must never trigger the event again.
export const isEvent = (cell: string, section?: string): boolean => section === 'Actions' ? cell === 'Action'
  : section === undefined && (cell === 'TheText' || cell === 'EventDblClick' || cell === 'EventDrop' || cell === 'EventMultiDrop' || cell === 'EventXFMod');
const placesIn = (cells: Cells, section?: string, row?: string): CellPlace[] => Object.entries(cells).flatMap(([name, { formula }]: [string, Cell]) => (isFormula(formula) && !isEvent(name, section) ? [placeOf(name, section, row)] : []));
function ofCells(cells: Cells): readonly CellPlace[] {
  let known = inCells.get(cells);
  if (!known) inCells.set(cells, known = placesIn(cells));
  return known;
}
function ofSection(name: string, section: Section): readonly CellPlace[] {
  let known = inSections.get(section);
  if (known?.name !== name) inSections.set(section, known = { name, places: [...placesIn(section.cells ?? {}, name), ...Object.entries(section.rows).flatMap(([row, { cells }]) => placesIn(cells, name, row))] });
  return known.places;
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

// A page that was not edited can still change. Inspect each immutable sheet once, including formulas that
// have a saved value or that could not be evaluated yet because the page they refer to did not exist.
export const PAGE_FUNCTION = /\b(?:BKG)?PAGE(?:NAME|NUMBER|COUNT)\s*\(/i;
const PAGE_REFERENCE = /\bPages\s*\[/i;
const across = new WeakMap<object, boolean>();
function remember(key: object, check: () => boolean): boolean {
  let known = across.get(key);
  if (known === undefined) across.set(key, known = check());
  return known;
}

const inRow = (cells: Cells): boolean => Object.values(cells).some(({ formula }) => formula && (PAGE_REFERENCE.test(formula) || PAGE_FUNCTION.test(formula)));
export const readsPages = (sheet: Sheet): boolean => remember(sheet, () =>
  inRow(sheet.cells) || Object.values(sheet.sections).some(({ cells, rows }) => cells && inRow(cells) || Object.values(rows).some((row) => inRow(row.cells))));
const inShapes = (shapes: readonly VisioShape[]): boolean => shapes.some((shape) => readsPages(shape) || !!shape.shapes && inShapes(shape.shapes));
const onPage = (contents: Contents): boolean => remember(contents, () => readsPages(contents.sheet) || inShapes(contents.shapes));
export const readsPagesInStyles = ({ styles }: VisioDocument): boolean => remember(styles, () => styles.some(readsPages));
export const dependsOnPages = (drawing: VisioDocument, contents: Contents): boolean =>
  onPage(contents) || remember(drawing.masters, () => drawing.masters.some(onPage)) || readsPagesInStyles(drawing) || !!drawing.sheet && readsPages(drawing.sheet);

// Which sheets a sheet reads from is known once its formulas have been worked out, at least those that lead elsewhere.
const ELSEWHERE = /!|\b(?:PAR|LOC\w*|ANGLETO\w+|PAGE\w*|LISTORDER|\w+COUNT|TEXTWIDTH|TEXTHEIGHT|THEME\w*)\s*\(/i;
const looked = new WeakSet<object>();
export function lookAround(sheets: PageSheets): void {
  if (looked.has(sheets)) return;
  looked.add(sheets);
  for (const view of [sheets.sheet, ...sheets.all()]) {
    if (looked.has(view.identity)) continue;
    looked.add(view.identity);
    for (const place of formulasOf(view)) if (ELSEWHERE.test(view.find(place)?.formula ?? '')) view.value(place);
  }
}
