// The cells of shapes and pages themselves, as Visio's ShapeSheet shows them, and what people keep in them: the data of
// shapes, layers and links. A formula is worked out by `settled`, like everything that goes by it.
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { entryOf } from '../../core/entries.ts';
import { safeLink } from '../../core/links.ts';
import { dateText } from '../formula/dates.ts';
import { isFormula, parseFormula, placeOf, type CellPlace } from '../formula/parse.ts';
import { layerColor, layerTransparency, NO_LAYER_COLOR } from '../resolve/layers.ts';
import { layersOf, lockedLayers, onLockedLayer } from '../resolve/pages.ts';
import type { Cell, VisioDocument } from '../model.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';
import { contentsAt, isLocked, nothing, pickedIn, plain, putCell, viewAt, type Command, type Picked } from './context.ts';
import { setByHand } from './redirect.ts';
import { leavesOf } from './look.ts';
import { removePicked } from './shapes.ts';

// ---- by name ----

export type CellChange = number | string | { readonly formula: string; readonly unit?: string } | null; // null: what is inherited

// 'Width', 'Geometry1.X2', 'Prop.Cost', 'Char.Size[2]': as formulas call them.
export function cellNamed(name: string): CellPlace {
  const node = parseFormula(name);
  if (node.kind === 'cell' && !node.sheet) return placeOf(node.cell, node.section, node.row);
  throw new RangeError(`${name} is not the name of a cell`);
}

// What is wrong with a formula before anybody takes it, or undefined.
export function formulaProblem(formula: string): string | undefined {
  return isFormula(formula) ? undefined : 'This formula cannot be read';
}

const sheetPath = (path: Path): Path => (path.length === 2 ? [...path, 'sheet'] : path);

// Of the shape or the page at a path. By name nothing is guarded.
export function setCell<S>(drawing: VisioDocument, selection: S, path: Path, name: string, change: CellChange): Edit<S> {
  const view = viewAt(drawing, path);
  if (!view) throw new RangeError(`There is nothing at ${path.join('/')}`);
  const place = view.address(cellNamed(name));
  if (typeof change === 'object' && change) { const problem = formulaProblem(change.formula); if (problem) throw new RangeError(problem); }
  const draft = new Draft(drawing), type = place.section === undefined || place.row === undefined ? undefined : view.rowType(place.section, place.row), found = view.find(place), unit = found?.cell.unit;
  const cell: Cell | undefined = change === null ? undefined : typeof change === 'object' ? { ...(change.unit ?? unit ? { unit: (change.unit ?? unit)! } : {}), formula: change.formula } : plain(change, typeof change === 'number' ? unit : undefined);
  const refBy = found?.own && found.cell.refBy;
  putCell(draft, sheetPath(path), place, cell && refBy ? { ...cell, refBy } : cell, type);
  return { ops: draft.ops, selection };
}

export interface CellShown { readonly place: CellPlace; readonly value: number | string; readonly unit?: string; readonly formula?: string; readonly own: boolean }
// All cells that a shape or a page has, its own and those of its master, for a table of them.
export function cellsOf(view: SheetView): CellShown[] {
  const places = new Map<string, CellPlace>(), add = (cells: object, section?: string, row?: string): void => { for (const name of Object.keys(cells)) { const place = placeOf(name, section, row); places.set(place.key, place); } };
  for (const { cells, sections } of view.levels) {
    add(cells);
    for (const [name, { rows, cells: own }] of Object.entries(sections)) { if (own) add(own, name); for (const [key, { cells: inner }] of Object.entries(rows)) add(inner, name, key); }
  }
  return [...places.values()].flatMap((place) => {
    const found = view.find(place), value = view.value(place), unit = view.unit(place);
    return found ? [{ place, value: typeof value === 'number' ? value : view.string(place), own: found.own, ...(unit !== undefined && { unit }), ...(found.formula !== undefined && { formula: found.formula }) }] : [];
  });
}

// ---- data ----

const TYPES = ['text', 'list', 'number', 'boolean', 'openList', 'date', 'duration', 'currency'] as const;
export interface ShapeDatum {
  readonly key: string;                    // the name of its row: formulas ask for 'Prop.' and that
  readonly label: string;
  readonly type: typeof TYPES[number];
  readonly value: number | string;         // of a date: days since 1899-12-30
  readonly format?: string;                // of a list: what there is to choose from, between semicolons
  readonly prompt?: string;
  readonly hidden?: true;
}

export const dataOf = (view: SheetView): ShapeDatum[] => view.rows('Property').map((key) => {
  const at = (cell: string): CellPlace => placeOf(cell, 'Property', key), value = view.value(at('Value')), format = view.string(at('Format')), prompt = view.string(at('Prompt'));
  return {
    key, label: view.string(at('Label')) || key, type: TYPES[view.number(at('Type'))] ?? 'text', value: typeof value === 'number' ? value : view.string(at('Value')), ...(format && { format }), ...(prompt && { prompt }),
    ...(view.is(at('Invisible')) && { hidden: true as const }),
  };
});

const KEY = /^[\p{L}_][\p{L}\p{N}_]*$/u;
export type DatumChange = Partial<Omit<ShapeDatum, 'key' | 'hidden'>> & { readonly hidden?: boolean };

// Changes a datum of each shape, or gives it one.
export const setDatum: Command<[key: string, change: DatumChange]> = (drawing, selection, key, { label, type, value, format, prompt, hidden }) => {
  if (!KEY.test(key)) throw new RangeError(`${key} cannot be the name of shape data`);
  const draft = new Draft(drawing);
  for (const { path, view } of pickedIn(drawing, selection)) {
    const isNew = !view.hasRow('Property', key), kind = type ?? (isNew ? (typeof value === 'number' ? 'number' : 'text') : undefined), now = kind ? TYPES.indexOf(kind) : view.number(placeOf('Type', 'Property', key)), put = (cell: string, to: Cell): void => putCell(draft, path, placeOf(cell, 'Property', key), to);
    if (isNew || label !== undefined) put('Label', { value: label ?? key });
    if (kind) put('Type', plain(TYPES.indexOf(kind)));
    if (format !== undefined) put('Format', { value: format });
    if (prompt !== undefined) put('Prompt', { value: prompt });
    if (hidden !== undefined) put('Invisible', plain(hidden ? 1 : 0));
    if (value !== undefined || isNew) {
      const date = now === 5 && typeof value === 'number';
      const stamp = date ? dateText(value) : undefined;
      if (date && stamp === undefined) throw new RangeError('The shape date is out of range');
      const data = stamp ? { value: stamp, unit: 'DATE' } : typeof value === 'number' ? plain(value) : { value: value ?? '', unit: 'STR' };
      setByHand(draft, path, view, placeOf('Value', 'Property', key), data);
    }
  }
  return { ops: draft.ops, selection };
};

export const removeDatum: Command<[key: string]> = (drawing, selection, key) => {
  const draft = new Draft(drawing);
  for (const { path, shape, view } of pickedIn(drawing, selection)) {
    if (!view.hasRow('Property', key)) continue;
    const at = [...path, 'sections', 'Property', 'rows', key], isMasters = view.levels.slice(1).some(({ sections: { Property: section } }) => section && entryOf(section.rows, key));
    if (!shape.sections['Property'] && isMasters) draft.set([...path, 'sections', 'Property'], { rows: {} });
    draft.set(at, isMasters ? { cells: {}, deleted: true } : undefined);
  }
  return { ops: draft.ops, selection };
};

// ---- links ----

export interface ShapeLink { readonly url?: string; readonly page?: string; readonly description?: string } // `page`: its name
export function linksOf(view: SheetView): ShapeLink[] {
  return view.rows('Hyperlink').map((row) => {
    const at = (cell: string): string => view.string(placeOf(cell, 'Hyperlink', row)), url = safeLink(at('Address')), page = at('SubAddress'), description = at('Description');
    return { ...(url && { url }), ...(page && { page }), ...(description && { description }) };
  });
}
// In place of the first one that the shape has.
export const setShapeLink: Command<[link: ShapeLink | null]> = (drawing, selection, link) => {
  if (link?.url !== undefined && !safeLink(link.url)) throw new RangeError('This address cannot be linked to');
  const draft = new Draft(drawing);
  for (const { path, view } of pickedIn(drawing, selection)) {
    const [first] = view.rows('Hyperlink'), row = first ?? 'Row_1', at = [...path, 'sections', 'Hyperlink', 'rows', row];
    if (link) for (const [cell, value] of [['Description', link.description], ['Address', link.url], ['SubAddress', link.page]] as const) putCell(draft, path, placeOf(cell, 'Hyperlink', row), { value: value ?? '' });
    else if (first !== undefined) { const isMasters = view.levels.slice(1).some(({ sections: { Hyperlink: section } }) => section && entryOf(section.rows, first)); if (isMasters && draft.get(at.slice(0, -2)) === undefined) draft.set(at.slice(0, -2), { rows: {} }); draft.set(at, isMasters ? { cells: {}, deleted: true } : undefined); }
  }
  return { ops: draft.ops, selection };
};

// ---- layers ----

export interface Layer { readonly id: string; readonly name: string; readonly visible: boolean; readonly print: boolean; readonly locked: boolean; readonly active: boolean; readonly snap: boolean; readonly glue: boolean; readonly color?: string; readonly transparency?: number }
// A color is an RGB string, a palette index, or null to restore the shapes' own colors.
// Transparency is a fraction, from 0 (opaque) to 1 (clear).
export type LayerChange = Partial<Omit<Layer, 'id' | 'color'>> & { readonly color?: string | number | null };
const FLAGS = { visible: 'Visible', print: 'Print', locked: 'Lock', active: 'Active', snap: 'Snap', glue: 'Glue' } as const;

export function layersIn(drawing: VisioDocument, page: Path): Layer[] {
  const contents = contentsAt(drawing, page);
  if (!contents) return [];
  const { sheet } = pageSheets(drawing, contents);
  return sheet.rows('Layer').map((id) => {
    const at = (cell: string): CellPlace => placeOf(cell, 'Layer', id), on = (cell: string, usual: number): boolean => sheet.number(at(cell), usual) !== 0, color = layerColor(sheet, id)?.color, transparency = layerTransparency(sheet, id);
    return { id, name: sheet.string(at('Name')), visible: on('Visible', 1), print: on('Print', 1), locked: on('Lock', 0), active: on('Active', 0), snap: on('Snap', 1), glue: on('Glue', 1), ...(color && { color }), ...(transparency && { transparency }) };
  });
}

function putLayer(draft: Draft<VisioDocument>, page: Path, id: string, { name, color, transparency, ...flags }: LayerChange, view?: SheetView): boolean {
  const path = [...page, 'sheet'];
  const put = (cell: string, value: number | string): boolean => {
    const place = placeOf(cell, 'Layer', id);
    if (view) return setByHand(draft, path, view, place, plain(value));
    putCell(draft, path, place, plain(value));
    return true;
  };
  if (name !== undefined && (!put('Name', name) || !put('NameUniv', name))) return false;
  if (color !== undefined && !put('Color', color ?? NO_LAYER_COLOR)) return false;
  if (transparency !== undefined) {
    if (!(transparency >= 0 && transparency <= 1)) throw new RangeError('Layer transparency must be between 0 and 1');
    if (!put('ColorTrans', transparency)) return false;
  }
  for (const [key, cell] of Object.entries(FLAGS)) {
    const value = flags[key as keyof typeof FLAGS];
    if (value !== undefined && !put(cell, value ? 1 : 0)) return false;
  }
  return true;
}

export function addLayer<S>(drawing: VisioDocument, selection: S, page: Path, { name, ...more }: LayerChange & { readonly name: string }): Edit<S> & { readonly id: string } {
  const draft = new Draft(drawing), id = String(Math.max(-1, ...layersIn(drawing, page).map((layer) => Number(layer.id) || 0)) + 1);
  putLayer(draft, page, id, { name, color: null, visible: true, print: true, locked: false, active: false, snap: true, glue: true, ...more });
  putCell(draft, [...page, 'sheet'], placeOf('Status', 'Layer', id), plain(0));
  return { ops: draft.ops, selection, id };
}

export function setLayer<S>(drawing: VisioDocument, selection: S, page: Path, id: string, change: LayerChange): Edit<S> {
  const draft = new Draft(drawing), view = viewAt(drawing, page);
  // Color and transparency form one edit. A guarded cell refuses both.
  if (!view?.rows('Layer').includes(id) || !putLayer(draft, page, id, change, view)) return nothing(selection);
  return { ops: draft.ops, selection };
}

// Layer.Delete(0) keeps the shapes. With deletion explicitly requested only
// shapes exclusive to that layer go, never shared or protected members.
export function removeLayer<S>(drawing: VisioDocument, selection: S, page: Path, id: string, deleteExclusive = false): Edit<S> {
  const contents = contentsAt(drawing, page);
  if (!contents) return nothing(selection);
  const sheets = pageSheets(drawing, contents);
  if (!sheets.sheet.rows('Layer').includes(id) || lockedLayers(sheets).has(id)) return nothing(selection);
  const draft = new Draft(drawing), gone: Picked[] = [];
  const visit = (view: SheetView, parent: Path, mayDelete: boolean): boolean => {
    if (view.index === undefined || !view.shape) return false;
    const path = [...parent, 'shapes', view.index], own = layersOf(view), start = gone.length;
    const allowed = mayDelete && !isLocked(view, 'Delete');
    let remove = allowed && own.length > 0 && own.every((one) => one === id);
    for (const child of view.shapes) if (!visit(child, path, allowed)) remove = false;
    if (remove) {
      gone.length = start; // one removal of the whole group covers its children
      gone.push({ view, shape: view.shape, path });
    } else if (own.includes(id)) putCell(draft, path, placeOf('LayerMember'), { value: own.filter((one) => one !== id).join(';') });
    return remove;
  };
  for (const view of sheets.shapes) visit(view, page, deleteExclusive);
  draft.set([...page, 'sheet', 'sections', 'Layer', 'rows', id], undefined);
  if (gone.length) removePicked(draft, gone);
  return { ops: draft.ops, selection };
}

// What is in a group goes with it.
export const setShapeLayers: Command<[ids: readonly string[], how?: 'only' | 'add' | 'remove']> = (drawing, selection, ids, how = 'only') => {
  const draft = new Draft(drawing);
  for (const { path, view } of leavesOf(drawing, pickedIn(drawing, selection))) {
    if (onLockedLayer(view) || ids.some((id) => lockedLayers(view.page).has(id))) continue;
    const own = layersOf(view), next = how === 'only' ? [...new Set(ids)] : how === 'add' ? [...new Set([...own, ...ids])] : own.filter((one) => !ids.includes(one));
    // Order matters because Visio takes the first layer's transparency.
    if (next.join(';') !== own.join(';')) putCell(draft, path, placeOf('LayerMember'), { value: next.join(';') });
  }
  return { ops: draft.ops, selection };
};

// ---- protection ----

const LOCKS = { move: ['MoveX', 'MoveY'], size: ['Width', 'Height'], aspect: ['Aspect'], rotate: ['Rotate'], delete: ['Delete'], text: ['TextEdit'], format: ['Format'], group: ['Group'], ends: ['Begin', 'End'], select: ['Select'] } as const;
export type Lock = keyof typeof LOCKS;
export const locksOf = (view: SheetView): Lock[] => (Object.keys(LOCKS) as Lock[]).filter((lock) => LOCKS[lock].every((what) => view.is(`Lock${what}`)));
export const lockShapes: Command<[locks: readonly Lock[], on: boolean]> = (drawing, selection, locks, on) => {
  const draft = new Draft(drawing);
  for (const { path } of pickedIn(drawing, selection)) for (const lock of locks) for (const what of LOCKS[lock]) putCell(draft, path, placeOf(`Lock${what}`), plain(on ? 1 : 0));
  return { ops: draft.ops, selection };
};

