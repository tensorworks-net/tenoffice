// The sheets of a page as they come out: every shape together with what it has from its master and its styles, and each
// cell with its value. That is looked up when somebody asks for it, and remembered with the page. After a change, sheets
// that neither changed nor read from one that did keep what they know.
//
// What a cell last came to stands in the file beside its formula, and there it counts, as it does for Visio: not all
// programs that write drawings write the formulas right. Only what a shape has from others is worked out. Every change is to
// leave the values right again, see edit/recalculate.ts, which asks for the sheets `anew`: from their formulas alone.
import { languageId, languageTag } from '../languages.ts';
import type { RichText } from '../../core/text/text.ts';
import { storedCurrency } from '../formula/currency.ts';
import { daysOf } from '../formula/dates.ts';
import { evaluate, type Scope } from '../formula/evaluate.ts';
import { parseFormula, placeOf, type CallNode, type CellNode, type CellPlace, type SheetReference } from '../formula/parse.ts';
import { toNumber, unitNamed, type ResultUnit } from '../formula/units.ts';
import { errorOf, FormulaError, isPoint, numberOf, textOf, unknown, type Value } from '../formula/value.ts';
import { NO_FORMULA, THEMED, type Cell, type Contents, type Master, type ShapeImage, type Sheet, type StyleSheet, type VisioDocument, type VisioPage, type VisioShape } from '../model.ts';
import { addressIn, findCell, hasRow, rowKeys, rowType, sectionNames, type Found, type Levels, type Styles } from './cascade.ts';
import { paletteColor } from './colors.ts';
import { isEvent, lookAround, pageReaders, sameSettings } from './formulas.ts';
import { implicitShapes, shapeLevels } from './masters.ts';
import { callAbout, sheetFound } from './shape-functions.ts';
import { themeValue } from './theme.ts';

const DEEPEST_FORMULA = 400;               // cells that lead to one another. What is deeper keeps the value it had
const isLanguage = (cell: string): boolean => cell === 'LangID' || cell === 'DocLangID';
const EMPTY: Sheet = { cells: {}, sections: {} };

let depth = 0;
// Reading a cell on the way to calculating that very cell returns its
// saved value. A text measurement made across such a read is provisional.
// Count these across sheets, as a field can refer to another shape.
let provisional = 0;
export const provisionalReads = (): number => provisional;

// ---- what all pages of a document share ----

// How large the text of a shape is with its margins, in the drawing's inches: in one line, or in no more than a width.
// layout/measure.ts does it. Without it, TEXTWIDTH and TEXTHEIGHT stay at what they last came to.
export type Measure = (view: SheetView, width?: number) => { readonly width: number; readonly height: number };

interface Common {
  readonly drawing: VisioDocument;
  readonly styles: Styles;
  readonly masters: ReadonlyMap<string, Master>;
  readonly pages: Map<Contents, { sheets: PageSheets; ref: WeakRef<PageSheets>; past: Past }>;
  readonly anew: boolean;
  readonly measure: Measure | undefined;
  document?: SheetView;
}

// How sheets are asked for: by what counts, `true` by their formulas, or by these with something that measures texts. What
// one of these ways comes to is nothing to the others.
type Way = boolean | Measure;
interface Past { last?: WeakRef<PageSheets> }
interface Known { readonly commons: WeakMap<VisioDocument, Common>; readonly pasts: WeakMap<readonly StyleSheet[], Map<string, Past>> }
const fresh = (): Known => ({ commons: new WeakMap(), pasts: new WeakMap() });
const stored = fresh(), worked = fresh(), measured = new WeakMap<Measure, Known>();
function knownFor(way: Way): Known {
  if (typeof way === 'boolean') return way ? worked : stored;
  let known = measured.get(way);
  if (!known) measured.set(way, known = fresh());
  return known;
}

const ids = new WeakMap<object, ReadonlyMap<string, unknown>>();
export function byId<T extends { readonly id: string }>(all: readonly T[]): ReadonlyMap<string, T> {
  let known = ids.get(all) as ReadonlyMap<string, T> | undefined;
  if (!known) {
    const index = new Map<string, T>();
    for (const one of all) index.set(one.id, one);
    ids.set(all, known = index);
  }
  return known;
}

function commonOf(drawing: VisioDocument, way: Way): Common {
  const { commons } = knownFor(way);
  let common = commons.get(drawing);
  if (!common) {
    common = {
      drawing, styles: byId(drawing.styles), masters: byId(drawing.masters), pages: new Map(), anew: way !== false, measure: typeof way === 'function' ? way : undefined,
    };
    commons.set(drawing, common);
  }
  return common;
}

// ---- pages ----

export class PageSheets {
  readonly common: Common;
  readonly contents: Contents;
  readonly sheet: SheetView;               // the page's own
  readonly shapes: readonly SheetView[];   // from the back to the front
  readonly #byId = new Map<string, SheetView>();
  #byName: Map<string, SheetView> | undefined;

  constructor(common: Common, contents: Contents) {
    this.common = common;
    this.contents = contents;
    this.sheet = new SheetView(this, contents.sheet, [contents.sheet]);
    this.shapes = viewsOf(this, contents.shapes, undefined, undefined);
    const add = (views: readonly SheetView[]): void => { for (const view of views) { this.#byId.set(view.id, view); if (view.shapes.length) add(view.shapes); } };
    add(this.shapes);
  }

  get(id: string): SheetView | undefined { return this.#byId.get(id); }
  all(): IterableIterator<SheetView> { return this.#byId.values(); }

  named(name: string): SheetView | undefined {
    if (!this.#byName) {
      this.#byName = new Map();
      for (const key of ['universalName', 'name'] as const) for (const view of this.#byId.values()) {
        const lower = view.shape?.[key]?.toLowerCase();
        if (lower !== undefined && !this.#byName.has(lower)) this.#byName.set(lower, view);
      }
    }
    return this.#byName.get(name.toLowerCase());
  }
}

// What the page was before the last change, for what can be kept of it. Two pages have the same past if all that they share
// with others is still the same.
export function pageSheets(drawing: VisioDocument, contents: Contents, anew: Way = false): PageSheets {
  const common = commonOf(drawing, anew), { pasts } = knownFor(anew), known = common.pages.get(contents);
  if (known) {
    // Undo, a cancelled drag or a second edit from the same drawing can
    // return to an older snapshot. Reuse values from the one in use.
    known.past.last = known.ref;
    return known.sheets;
  }
  const isMaster = drawing.masters.includes(contents as Master), key = `${isMaster ? 'master' : 'page'} ${contents.id}`;
  let pages = pasts.get(drawing.styles);
  if (!pages) pasts.set(drawing.styles, pages = new Map());
  let past = pages.get(key);
  if (!past) pages.set(key, past = {});
  const before = past.last?.deref(), sheets = new PageSheets(common, contents), ref = new WeakRef(sheets);
  // A formula can lead back to this page while the preceding version's dependencies are being resolved.
  common.pages.set(contents, { sheets, ref, past });
  if (before && sameSettings(before.common.drawing, drawing)) {
    // Stored values can still be inherited formulas. Resolve their dependencies before sharing a cache,
    // otherwise a late read of the new version may write a different value into the old version.
    lookAround(before);
    keepValues(before, sheets);
  }
  past.last = ref;
  return sheets;
}

function sameOrder(before: PageSheets, now: PageSheets): boolean {
  if (before.contents.shapes === now.contents.shapes) return true;
  const old = before.all();
  for (const view of now.all()) {
    const previous = old.next().value;
    if (!previous || previous.id !== view.id || previous.shape?.name !== view.shape?.name || previous.shape?.universalName !== view.shape?.universalName) return false;
  }
  return !!old.next().done;
}

function keepValues(before: PageSheets, now: PageSheets): void {
  const { drawing } = now.common, mastersChanged = before.common.drawing.masters !== drawing.masters;
  const pagesChanged = mastersChanged || before.common.drawing.pages !== drawing.pages;
  const reads = pagesChanged ? pageReaders(before.common.drawing, drawing) : undefined, global = reads?.global(drawing);
  const changed = new Set<string>(), readers = new Map<string, SheetView[]>();
  let reordered: boolean | undefined;
  const check = (old: SheetView | undefined, view: SheetView): void => {
    if (!old || !old.isSameAs(view) || old.readsElsewhere || (old.readsOrder && (reordered ??= !sameOrder(before, now))) || global || (reads && view.levels.some(reads.sheet))
      || mastersChanged && (old.copied?.master !== view.copied?.master || old.levels.length !== view.levels.length || old.levels.some((level, i) => i > 0 && level !== view.levels[i]))) {
      changed.add(view.id);
      return;
    }
    if (old.reads) for (const one of old.reads.keys()) {
      const list = readers.get(one);
      if (list) list.push(old); else readers.set(one, [old]);
    }
  };
  check(before.sheet, now.sheet);
  for (const view of now.all()) check(before.get(view.id), view);
  if (readers.size) {
    for (const old of before.all()) if (!now.get(old.id)) changed.add(old.id);
    for (const id of changed) { // it grows as this goes on
      const old = id ? before.get(id) : before.sheet, view = id ? now.get(id) : now.sheet;
      for (const reader of readers.get(id) ?? []) {
        if (changed.has(reader.id)) continue;
        const cells = reader.reads!.get(id)!;
        if (!old || !view || cells === true || !sameValues(old, view, cells)) changed.add(reader.id);
      }
    }
  }
  if (!changed.has('')) now.sheet.takeOver(before.sheet);
  for (const view of now.all()) if (!changed.has(view.id)) view.takeOver(before.get(view.id)!);
}

// A group can have hundreds of parts that read its size. Toggling a label or a page option does
// not invalidate those parts if the values they actually use are unchanged.
function sameValues(old: SheetView, view: SheetView, cells: ReadonlySet<CellPlace>): boolean {
  try {
    for (const cell of cells) if (old.read(cell) !== view.read(cell) || !old.sameUnit(view, cell)) return false;
    return true;
  } catch (error) {
    if (error instanceof FormulaError) return false;
    throw error;
  }
}

// ---- shapes ----

const NO_SHAPES: readonly SheetView[] = [];
interface Copied { readonly master: Master; readonly root: SheetView | undefined }

// The views of shapes, and of those that only their master has.
function viewsOf(page: PageSheets, shapes: readonly VisioShape[], parent: SheetView | undefined, inherited: readonly VisioShape[] | undefined): SheetView[] {
  const views: SheetView[] = [];
  for (const [index, shape] of shapes.entries()) {
    if (!shape.deleted) views.push(new SheetView(page, shape, undefined, shape, parent, index));
  }
  if (inherited?.length) {
    for (const copy of implicitShapes(parent!.shape!, inherited)) views.push(new SheetView(page, EMPTY, undefined, copy, parent));
  }
  return views;
}

// Both caches have the same lifetime, including when two unchanged sheets share them.
const BUSY = Symbol('evaluating');
class CellValues extends Map<string, Value | FormulaError | undefined | typeof BUSY> {
  units?: Map<string, string | undefined>;
}

export const variableUnit = ({ section, cell }: CellPlace): boolean =>
  section === 'Scratch' || cell === 'Value' && (section === 'User' || section === 'Field' || section === 'Property');

export class SheetView {
  readonly page: PageSheets;
  readonly id: string;                     // the shape's. '' for the page, the document and styles
  readonly sheet: Sheet;
  readonly shape: VisioShape | undefined;
  readonly parent: SheetView | undefined;
  readonly index: number | undefined;      // in the original list including deletions. Absent for a shape only its master has
  readonly levels: Levels;
  readonly copied: Copied | undefined;     // the master that this, or the group it is in, is a copy of
  readonly shapes: readonly SheetView[];   // of a group
  reads: Map<string, Set<CellPlace> | true> | undefined; // true for a dependency on the whole sheet
  readsElsewhere = false;                  // on other pages, or a lookup that could not yet be resolved
  readsOrder = false;                      // e.g. the frontmost of several containers
  // The previous version usually supplies the values. Avoid allocating two empty collections per
  // shape for every pointer move, including shapes whose cells are never evaluated.
  #values: CellValues | undefined;

  constructor(page: PageSheets, sheet: Sheet, levels?: Levels, shape?: VisioShape, parent?: SheetView, index?: number) {
    this.page = page;
    this.sheet = sheet;
    this.shape = shape;
    this.parent = parent;
    this.index = index;
    this.id = shape?.id ?? '';
    if (!shape) { this.levels = levels ?? [sheet]; this.shapes = NO_SHAPES; this.copied = undefined; return; }
    const { chain, master, inherited } = shapeLevels(shape, page.common.masters, parent?.copied?.master);
    this.copied = master ? { master, root: this } : parent?.copied;
    this.levels = chain;
    this.shapes = shape.shapes || inherited ? viewsOf(page, shape.shapes ?? [], this, inherited) : NO_SHAPES;
  }

  // The same object as long as nothing in it has changed, not even by what it reads elsewhere.
  get identity(): object { return this.#values ??= new CellValues(); }

  // ---- what it is ----

  get text(): RichText | undefined { return this.#first('text'); }
  get image(): ShapeImage | undefined { return this.#first('image'); }
  get type(): VisioShape['type'] { return this.shape?.type ?? 'shape'; }

  #first<K extends 'text' | 'image'>(key: K): VisioShape[K] {
    for (const level of this.levels as readonly VisioShape[]) if (level[key] !== undefined) return level[key];
    return undefined;
  }

  // The part of the group that is a copy of this shape of its master.
  copyOf(id: string): SheetView | undefined {
    const { master, root } = this.copied ?? {};
    if (!master || !root) return undefined;
    if (master.shapes.length === 1 && master.shapes[0]!.id === id) return root;
    const find = (views: readonly SheetView[]): SheetView | undefined => {
      for (const view of views) {
        if (view.copied?.root !== root) continue;
        const found = view.shape?.masterShape === id ? view : find(view.shapes);
        if (found) return found;
      }
      return undefined;
    };
    return find(root.shapes);
  }

  sections(): string[] { return sectionNames(this.levels); }
  rows(section: string): string[] { return rowKeys(this.levels, section); }
  rowType(section: string, row: string): string | undefined { return rowType(this.levels, section, row); }
  hasRow(section: string, row: string): boolean { return hasRow(this.levels, section, row); }

  // ---- what its cells come to ----

  // The value of a cell, or undefined if there is no such cell, or none that anybody knows the value of.
  value(place: CellPlace | string): Value | undefined {
    const known = this.#value(typeof place === 'string' ? placeOf(place) : place);
    return known instanceof FormulaError ? this.#lastValue(typeof place === 'string' ? placeOf(place) : place) : known;
  }

  number(place: CellPlace | string, usual = 0): number {
    const value = this.value(place);
    if (typeof value === 'number') return Number.isFinite(value) ? value : usual;
    if (value === undefined || value === '') return usual;
    try {
      return numberOf(value);
    } catch (error) {
      if (error instanceof FormulaError) return usual;
      throw error;
    }
  }

  is(place: CellPlace | string): boolean { return this.number(place) !== 0; }
  string(place: CellPlace | string): string { const value = this.value(place); return value === undefined ? '' : textOf(value); }

  find(place: CellPlace) { return findCell(this.levels, this.page.common.styles, place); }
  address(place: CellPlace): CellPlace { return addressIn(this.levels, this.page.common.styles, place); }

  // A dimension stencil may change units without changing the length in inches.
  unit(place: CellPlace): string | undefined {
    this.#value(place);
    const units = this.#values!.units ??= new Map();
    if (units.has(place.key)) return units.get(place.key);
    const unit = this.find(place)?.cell.unit;
    units.set(place.key, unit);
    return unit;
  }

  // A size read as a plain number has no dependency on how it is displayed.
  sameUnit(other: SheetView, place: CellPlace): boolean {
    const units = this.#values?.units;
    return !units?.has(place.key) || units.get(place.key) === other.unit(place);
  }

  // Validation must be able to inspect errors even when the file supplies a last good result.
  read(place: CellPlace, allowCached = true): Value {
    const value = this.#value(place);
    if (value instanceof FormulaError) {
      if (!allowCached) throw value;
      // Something that it speaks of is gone. The cell stays at what it was then, for all that read it
      const last = this.#lastValue(place);
      if (last === undefined) throw value;
      return last;
    }
    if (value !== undefined) return value;
    if (place.section !== undefined && place.row !== undefined && !this.hasRow(place.section, place.row)) throw errorOf('#REF!');
    return 0;
  }

  #value(place: CellPlace): Value | FormulaError | undefined {
    const { key } = place, values = this.#values ??= new CellValues(), known = values.get(key);
    if (known === BUSY) { provisional++; return this.#lastValue(place); }
    // A direct lookup may have cached a missing exact spelling. Formula
    // references can still resolve another capitalization in a shape or style.
    if (known !== undefined || (values.has(key) && !('kind' in place))) return known;
    const found = this.find(place), plain = found && this.#isLiteral(found) ? found.cell.value : undefined;
    if (!found && 'kind' in place) {
      const actual = this.address(place);
      if (actual !== place) {
        const value = this.#value(actual);
        values.set(key, value);
        (values.units ??= new Map()).set(key, this.unit(actual));
        return value;
      }
    }
    if (!found || typeof plain === 'number') { // most of all cells, and there are hundreds of them in each shape
      values.set(key, plain);
      return plain;
    }
    if (depth > DEEPEST_FORMULA) { provisional++; return this.#lastValue(place); }
    values.set(key, BUSY);
    depth++;
    let value: Value | FormulaError | undefined;
    try {
      value = this.#evaluate(place, found);
    } catch (error) {
      values.delete(key);
      throw error;
    } finally {
      depth--;
    }
    values.set(key, value);
    return value;
  }

  // Whether it is the value of the cell that counts.
  #isLiteral({ cell, formula, own }: Found): boolean {
    return (own && !this.page.common.anew && cell.value !== undefined && cell.value !== THEMED) || formula === undefined || formula === NO_FORMULA || formula === '';
  }

  #evaluate(place: CellPlace, found: Found): Value | FormulaError | undefined {
    const { cell, formula, level } = found;
    if (formula === undefined || this.#isLiteral(found) || isEvent(place.cell, place.section)) return this.#literal(cell, place);
    try {
      const measured: ResultUnit | undefined = variableUnit(place) ? {} : undefined;
      let value = coordinate(evaluate(parseFormula(formula), new Place(this, place, level), measured), place);
      if (measured) {
        // INDEX can supply the zero with the required unit as text. Ordinary labels that
        // happen to look like measurements must stay text.
        if (typeof value === 'string' && measured.name && unitNamed(cell.unit)?.dimension === 'length') value = toNumber(value) ?? value;
        const unit = typeof value === 'number' ? measured.name : typeof value === 'string' && unitNamed(cell.unit)?.dimension === 'length' ? 'STR' : undefined;
        if (unit && unit !== cell.unit && (unit === 'STR' || unitNamed(unit)?.dimension === 'length')) {
          const implicit = unit === 'DL' || unit === 'DP' || unit === 'DT';
          if (!implicit || unitNamed(cell.unit)?.dimension !== 'length') (this.#values!.units ??= new Map()).set(place.key, unit);
        }
      }
      // Files store language tags, whereas a formula that reads one gets a Windows language ID.
      if (typeof value === 'number' && isLanguage(place.cell) && value > 0) return languageTag(value) ?? value;
      return typeof value === 'number' && /Font$/.test(place.cell) && typeof cell.value === 'string' && cell.value !== THEMED ? cell.value : value;
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      return error.code ? error : this.#literal(cell, place); // what this library cannot tell, the file does
    }
  }

  #lastValue(place: CellPlace): Value | undefined {
    const found = this.find(place);
    return found && this.#literal(found.cell, place);
  }

  // A value as the file has it.
  #literal({ value, unit }: Cell, place: CellPlace): Value | undefined {
    if (value === THEMED) return themeValue(this, place);
    if (unit === 'CY' && value !== undefined) return storedCurrency(value) ?? value;
    if (typeof value !== 'string') return value;
    if (unit === 'DATE') return daysOf(value) ?? value;
    if (/^(?:PNT|POLYLINE|NURBS)\(/i.test(value) && unit !== 'STR') {
      try {
        return evaluate(parseFormula(value), new Place(this, place, 0));
      } catch (error) {
        if (!(error instanceof FormulaError)) throw error;
      }
    }
    // The XML reader keeps spellings like 1.50 and 1E-12 for a
    // lossless save. Formulas compare measured cells numerically even
    // when both operands needed their original spelling.
    return unit && (unit === 'NUM' || unitNamed(unit)) ? toNumber(value) ?? value : value;
  }

  // ---- the past ----

  // Whether it says the same as another of the same shape.
  isSameAs(other: SheetView): boolean {
    const a = this.shape, b = other.shape;
    if (this.shape === other.shape && this.sheet === other.sheet && !this.parent && !other.parent) return true;
    return this.sheet.cells === other.sheet.cells && this.sheet.sections === other.sheet.sections && a?.text === b?.text && a?.master === b?.master && a?.masterShape === b?.masterShape && a?.name === b?.name && a?.universalName === b?.universalName && a?.type === b?.type
      && this.copied?.master === other.copied?.master && this.copied?.root?.id === other.copied?.root?.id
      && this.sheet.lineStyle === other.sheet.lineStyle && this.sheet.fillStyle === other.sheet.fillStyle && this.sheet.textStyle === other.sheet.textStyle && this.parent?.id === other.parent?.id
      && (a?.shapes?.length ?? 0) === (b?.shapes?.length ?? 0);
  }

  takeOver(old: SheetView): void {
    this.#values = old.#values ??= new CellValues();
    this.reads = old.reads;
    this.readsOrder = old.readsOrder;
  }

  // Notes that something here came from there.
  uses(other: SheetView, cell?: CellPlace): SheetView {
    if (other === this) return other;
    if (other.page !== this.page) this.readsElsewhere = true;
    else if (other.shape || other === this.page.sheet) {
      const reads = this.reads ??= new Map(), known = reads.get(other.id);
      if (!cell) reads.set(other.id, true);
      else if (!known) reads.set(other.id, new Set([cell]));
      else if (known !== true) known.add(cell);
    }
    return other;
  }
}

// A point in a cell for one of its coordinates is that one. Cells that people made for themselves keep all of it.
export function coordinate(value: Value, { section, cell }: CellPlace): Value {
  if (!isPoint(value) || section === 'User' || section === 'Property' || (section === 'Scratch' && /^[A-D]$/.test(cell))) return value;
  return cell.includes('Y') ? value.y : value.x;
}

// Names in stored formulas are normally universal. Give those priority when a local name is also in use.
function named<T extends { readonly name: string; readonly universalName?: string }>(all: readonly T[], name: string | undefined): T | undefined {
  const lower = name?.toLowerCase();
  return all.find((one) => (one.universalName ?? one.name).toLowerCase() === lower) ?? all.find((one) => one.name.toLowerCase() === lower);
}

// ---- the place of a formula ----

export class Place implements Scope {
  readonly view: SheetView;
  readonly place: CellPlace;
  readonly front: VisioPage | undefined; // a field on the background of this page
  readonly #level: number;                 // the formula is of that master, so what it says about others is about shapes there

  constructor(view: SheetView, place: CellPlace, level: number, front?: VisioPage) {
    this.view = view;
    this.place = place;
    this.#level = level;
    this.front = front;
  }

  // Some exporters omit the Controls prefix within the same row. For instance, TextPosition.Y
  // in Controls.TextPosition.DynY means the handle's Y. An explicit cell always wins.
  #local(node: CellNode): CellPlace {
    const { section, row } = this.place;
    if (section !== 'Control' || row === undefined || node.sheet) return node;
    if (node.section === undefined && node.cell === row && !this.view.find(node)) return placeOf('X', section, row);
    if (node.section === row && node.row === '0' && !this.view.find(node)) return placeOf(node.cell, section, row);
    return node;
  }

  cell(node: CellNode, result?: ResultUnit): Value {
    const ref = node.sheet, place = this.#local(node);
    const target = ref ? this.view.uses(this.#sheet(ref), ref.of === 'page' || /^sheet\.\d+$/i.test(ref.shape ?? '') ? place : undefined) : this.view;
    const value = target.read(place);
    if (result && typeof value === 'number') {
      const unit = target.unit(place);
      if (unit && unitNamed(unit)) result.name = unit;
    }
    return typeof value === 'string' && /^(?:Doc)?LangID$/i.test(place.cell) ? languageId(value) ?? value : value;
  }

  displayUnit(unit: string): string {
    const base = unit.slice(0, 2);
    if (base !== 'DL' && base !== 'DP') return unit;
    const place = placeOf(base === 'DL' ? 'DrawingScale' : 'PageScale');
    const name = this.view.uses(this.view.page.sheet, place).unit(place);
    return (unitNamed(name)?.dimension === 'length' ? name! : 'IN') + unit.slice(2);
  }

  example(): string | undefined {
    const found = this.view.find(this.place);
    return found?.own && typeof found.cell.value === 'string' ? found.cell.value : undefined;
  }

  color(index: number): string { return paletteColor(this.view.page.common.drawing, index) ?? ''; }
  call(node: CallNode, result?: ResultUnit): Value | undefined {
    if (node.name === 'EVALCELL') return invoke(node, this, result);
    if (node.name === 'ARG') {
      const [name, fallback] = node.arguments;
      if (!name) throw errorOf('#VALUE!');
      const input = argumentsOf.get(this)?.get(textOf(evaluate(name, this)).toLowerCase());
      if (!input) return fallback ? evaluate(fallback, this, result) : 0;
      if (result) result.name = input.name;
      return input.value;
    }
    return callAbout(node, this);
  }

  // The sheet that a formula calls so.
  sheet(reference: SheetReference): SheetView { return this.view.uses(this.#sheet(reference)); }

  // USE identifies a master by GUID, even when display names coincide.
  masterRoot(master: Master): SheetView {
    const { common } = this.view.page, sheets = pageSheets(common.drawing, master, common.measure ?? common.anew);
    return this.view.uses(sheets.shapes[0] ?? sheets.sheet);
  }

  page(reference?: SheetReference): VisioPage {
    if (!reference) return this.front ?? this.view.page.contents;
    if (reference.of !== 'page' || reference.shape || reference.found || reference.master !== undefined) return this.sheet(reference).page.contents;
    if (reference.page === undefined) return this.view.page.contents;
    const page = named(this.view.page.common.drawing.pages, reference.page);
    if (!page) throw errorOf('#REF!');
    return page;
  }

  #sheet({ shape, of, page: pageName, master, found }: SheetReference): SheetView {
    if (found) return sheetFound(found, this);
    const { common } = this.view.page, { drawing } = common;
    if (of === 'document') return common.document ??= new SheetView(this.view.page, drawing.sheet ?? EMPTY);
    if (of === 'style') {
      const style = named(drawing.styles, shape);
      if (!style) throw errorOf('#REF!');
      return new SheetView(this.view.page, style);
    }
    let page = this.view.page;
    if (pageName !== undefined || master !== undefined) {
      const other = pageName !== undefined ? named(drawing.pages, pageName) : named(drawing.masters, master);
      if (!other) throw errorOf('#REF!');
      page = pageSheets(drawing, other, common.measure ?? common.anew);
    }
    if (of === 'page') return page.sheet;
    const id = /^sheet\.(\d+)$/i.exec(shape ?? '')?.[1];
    const view = id !== undefined && this.#level === 1 && page === this.view.page ? this.view.copyOf(id) : id !== undefined ? page.get(id) : page.named(shape ?? '');
    if (!view) {
      this.view.readsElsewhere = true;
      throw this.#level > 1 ? unknown() : errorOf('#REF!');
    }
    return view;
  }
}

// EVALCELL evaluates its arguments at the call site and the expression in
// the target sheet. Neither the ordinary value of that cell nor a previous
// invocation's arguments are valid inside the new expression.
interface Input extends ResultUnit { value: Value }
const argumentsOf = new WeakMap<Place, ReadonlyMap<string, Input>>();
let nesting = 0, calls = 0;
function invoke(node: CallNode, caller: Place, result?: ResultUnit): Value {
  const args = node.arguments, first = args[0];
  if (first?.kind !== 'cell' || args.length % 2 !== 1) throw errorOf('#VALUE!');
  const sheet = first.sheet ?? node.sheet, target = sheet ? caller.sheet(sheet) : caller.view;
  const cell = target.address(first), found = target.find(cell);
  if (!found) throw errorOf('#REF!');
  if (!found.formula || found.formula === NO_FORMULA || isEvent(cell.cell, cell.section)) {
    if (result) result.name = target.unit(cell);
    return target.read(cell);
  }
  // Bound both recursive calls and branching cycles. Each top-level
  // expression gets a fresh allowance, including the next copy of a master.
  if (!nesting) calls = 0;
  if (nesting >= 32 || ++calls > 4096) throw errorOf('#REF!');
  nesting++;
  try {
    const inputs = new Map<string, Input>();
    for (let i = 1; i < args.length; i += 2) {
      const name = args[i], argument = args[i + 1];
      if (!name || !argument) throw errorOf('#VALUE!');
      const key = textOf(evaluate(name, caller)).toLowerCase(), unit: ResultUnit = {};
      inputs.set(key, { value: evaluate(argument, caller, unit), name: unit.name });
    }
    const inside = new Place(target, cell, found.level, caller.front);
    argumentsOf.set(inside, inputs);
    return evaluate(parseFormula(found.formula), inside, result);
  } finally {
    nesting--;
  }
}

export const cellAt = (section: string, row: string | undefined, cell: string): CellPlace => placeOf(cell, section, row);
