// The formulas of a page, one by one, for whoever has to work them all out.
import { parseFormula, placeOf, type CellPlace } from '../formula/parse.ts';
import { INHERITED, NO_FORMULA, type Cells, type Contents, type Section, type Sheet, type VisioDocument, type VisioShape } from '../model.ts';
import type { PageSheets, SheetView } from './sheets.ts';

const isFormula = (formula: string | undefined): formula is string => formula !== undefined && formula !== NO_FORMULA && formula !== '';

// Which cells of a sheet have formulas. After a change most of it is still the same, and is not looked through again.
interface Formulas { readonly all: CellPlace[]; readonly references: CellPlace[] }
const inCells = new WeakMap<Cells, Formulas>(), inSections = new WeakMap<Section, { name: string; places: Formulas }>();
const ELSEWHERE = /!|\b(?:PAR|LOC\w*|ANGLETO\w+|PAGE\w*|LISTORDER|\w+COUNT|TEXTWIDTH|TEXTHEIGHT|THEME\w*)\s*\(/i;
// These cells remember the result of the last event. Reading them must never trigger the event again.
export const isEvent = (cell: string, section?: string): boolean => section === 'Actions' ? cell === 'Action'
  : section === undefined && (cell === 'TheText' || cell === 'EventDblClick' || cell === 'EventDrop' || cell === 'EventMultiDrop' || cell === 'EventXFMod');
function collect(into: Formulas, cells: Cells, section?: string, row?: string): void {
  for (const [name, { formula }] of Object.entries(cells)) {
    if (!isFormula(formula) || isEvent(name, section)) continue;
    const place = placeOf(name, section, row);
    into.all.push(place);
    if (formula === INHERITED || ELSEWHERE.test(formula)) into.references.push(place);
  }
}

function ofCells(cells: Cells): Formulas {
  let known = inCells.get(cells);
  if (!known) {
    inCells.set(cells, known = { all: [], references: [] });
    collect(known, cells);
  }
  return known;
}
function ofSection(name: string, section: Section): Formulas {
  let known = inSections.get(section);
  if (known?.name !== name) {
    const places: Formulas = { all: [], references: [] };
    if (section.cells) collect(places, section.cells, name);
    for (const [row, { cells }] of Object.entries(section.rows)) collect(places, cells, name, row);
    inSections.set(section, known = { name, places });
  }
  return known.places;
}

const bySheet = new WeakMap<Sheet, readonly Formulas[]>();
function ofSheet(sheet: Sheet): readonly Formulas[] {
  let known = bySheet.get(sheet);
  if (!known) {
    const all = [ofCells(sheet.cells)];
    for (const [name, section] of Object.entries(sheet.sections)) all.push(ofSection(name, section));
    bySheet.set(sheet, known = all.filter((part) => part.all.length));
  }
  return known;
}

// All places where a shape has a formula, of its own or from its master. A change
// elsewhere on the page often leaves both the shape and its master chain intact.
const combined = new WeakMap<Sheet, { levels: readonly Sheet[]; cells: readonly CellPlace[] }>();
export function formulasOf({ levels }: SheetView): readonly CellPlace[] {
  const first = levels[0];
  if (!first) return [];
  const known = combined.get(first);
  if (known && known.levels.length === levels.length && levels.every((one, i) => one === known.levels[i])) return known.cells;
  const all = new Map<string, CellPlace>();
  for (const level of levels) for (const places of ofSheet(level)) for (const place of places.all) if (!all.has(place.key)) all.set(place.key, place);
  const cells = [...all.values()];
  combined.set(first, { levels, cells });
  return cells;
}

// A page that was not edited can still change. Inspect each immutable sheet once, including formulas that
// have a saved value or that could not be evaluated yet because the page they refer to did not exist.
export const PAGE_FUNCTION = /\b(?:BKG)?PAGE(?:NAME|NUMBER|COUNT)\s*\(/i;
const PAGE_REFERENCE = /\b(?:Pages|Masters)\s*\[/i;
// A hyperlink often just says Pages[Other]!ThePage!PAGENAME(). Changing a shape on that page
// cannot change the link. Keep the broader check for a compound formula or a reference to a shape.
function nameOnly(formula: string): boolean {
  const node = parseFormula(formula);
  return node.kind === 'call' && node.sheet?.of === 'page' && node.sheet.page !== undefined && !node.sheet.shape
    && /^(?:BKG)?PAGE(?:NAME|NUMBER|COUNT)$/.test(node.name) && node.arguments.every((one) => !one || one.kind === 'value');
}

function readers(includeNames: boolean) {
  const known = new WeakMap<object, boolean>();
  function remember(key: object, check: () => boolean): boolean {
    let found = known.get(key);
    if (found === undefined) known.set(key, found = check());
    return found;
  }
  const inRow = (cells: Cells): boolean => Object.values(cells).some(({ formula }) => formula &&
    (PAGE_REFERENCE.test(formula) ? includeNames || !nameOnly(formula) : includeNames && PAGE_FUNCTION.test(formula)));
  const sheet = (one: Sheet): boolean => remember(one, () =>
    inRow(one.cells) || includeNames && (one.sections['User']?.rows['msvThemeColors']?.cells['Value']?.value === 254 ||
      one.sections['User']?.rows['msvThemeEffects']?.cells['Value']?.value === 254) ||
    Object.values(one.sections).some(({ cells, rows }) => cells && inRow(cells) || Object.values(rows).some((row) => inRow(row.cells))));
  const inShapes = (shapes: readonly VisioShape[]): boolean => shapes.some((shape) => sheet(shape) || !!shape.shapes && inShapes(shape.shapes));
  const page = (one: Contents): boolean => remember(one, () => sheet(one.sheet) || inShapes(one.shapes));
  const global = ({ styles, sheet: document }: VisioDocument) => remember(styles, () => styles.some(sheet)) || !!document && sheet(document);
  const masters = (drawing: VisioDocument) => remember(drawing.masters, () => drawing.masters.some(page));
  return { sheet, page, global, masters };
}

const all = readers(true), values = readers(false);
// Rename and delete can skip ordinary sheets. Recalculation will consult the same cache.
export const readsPage = all.sheet;
const compared = new WeakMap<VisioDocument, WeakMap<VisioDocument, boolean>>();
export function pageReaders(before: VisioDocument, after: VisioDocument) {
  if (before.masters !== after.masters || before.pages.length !== after.pages.length) return all;
  let earlier = compared.get(after);
  if (!earlier) compared.set(after, earlier = new WeakMap());
  let same = earlier.get(before);
  if (same === undefined) earlier.set(before, same = after.pages.every((page, i) => {
    const old = before.pages[i]!;
    return old === page || old.id === page.id && old.name === page.name && old.universalName === page.universalName && old.background === page.background && old.behind === page.behind;
  }));
  return same ? values : all;
}

// Masters may themselves have instances of other masters, including inside groups. The index stays
// useful across edits to a page sheet or changes to the list of pages.
const copies = new WeakMap<readonly VisioShape[], ReadonlySet<string>>();
function mastersOn({ shapes }: Contents): ReadonlySet<string> {
  let known = copies.get(shapes);
  if (!known) {
    const ids = new Set<string>();
    const add = (items: readonly VisioShape[]): void => {
      for (const shape of items) {
        if (shape.master !== undefined) ids.add(shape.master);
        if (shape.shapes) add(shape.shapes);
      }
    };
    add(shapes);
    copies.set(shapes, known = ids);
  }
  return known;
}

export const sameSettings = (a: VisioDocument, b: VisioDocument): boolean =>
  a.styles === b.styles && a.themeParts === b.themeParts && a.sheet === b.sheet && a.colors === b.colors && a.properties === b.properties;

// Which otherwise identical pages or masters need fresh values? References by name can reach any page,
// even one that was absent before. Copies have narrower dependencies, by master id.
export function affectedBy(before: VisioDocument, after: VisioDocument): (contents: Contents) => boolean {
  if (!sameSettings(before, after)) return () => true;
  if (before.pages === after.pages && before.masters === after.masters) return () => false;
  const reads = pageReaders(before, after);
  if (reads.global(after)) return () => true;
  if (before.masters === after.masters && !reads.masters(after)) return reads.page;
  const affected = new Set<string>(), users = new Map<string, string[]>();
  const old = new Map(before.masters.map((master) => [master.id, master]));
  for (const master of after.masters) {
    if (old.get(master.id) !== master || reads.page(master)) affected.add(master.id);
    old.delete(master.id);
    for (const id of mastersOn(master)) {
      const list = users.get(id);
      if (list) list.push(master.id); else users.set(id, [master.id]);
    }
  }
  for (const id of old.keys()) affected.add(id); // removed masters
  for (const id of affected) for (const user of users.get(id) ?? []) affected.add(user);
  return (contents) => {
    if (reads.page(contents)) return true;
    for (const id of mastersOn(contents)) if (affected.has(id)) return true;
    return false;
  };
}

// Which sheets a sheet reads from is known once its formulas have been worked out, at least those that lead elsewhere.
const looked = new WeakSet<object>();
export function lookAround(sheets: PageSheets): void {
  if (looked.has(sheets)) return;
  looked.add(sheets);
  for (const view of [sheets.sheet, ...sheets.all()]) {
    if (looked.has(view.identity)) continue;
    looked.add(view.identity);
    // Only references need to be discovered before a cache can be shared. A cell that also
    // occurs on a master is already cached by its key after the first read.
    for (const level of view.levels) for (const places of ofSheet(level)) for (const place of places.references) view.value(place);
  }
}
