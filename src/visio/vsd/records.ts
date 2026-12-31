// Turns the records of a sheet into its cells and sections. layouts.ts says where in a record they are.
import { entryOf, setEntry } from '../../core/entries.ts';
import { readGuid } from '../../core/package/cfb.ts';
import { languageTag } from '../languages.ts';
import { INHERITED, type Cell, type Cells, type Row, type Section, type Sheet } from '../model.ts';
import { currencyOf, currencyText } from '../formula/currency.ts';
import { dateText } from '../formula/dates.ts';
import { fieldPicture } from '../formula/format.ts';
import { cellValue } from '../formula/value.ts';
import { FONT_CELLS, LANGUAGE_CELLS } from '../vdx/names.ts';
import { sectionKey } from '../vsdx/names.ts';
import type { Chunk } from './chunks.ts';
import { viewOf } from './container.ts';
import { constantIn, curveAt, lettersIn, PLAIN_NUMBER, readFormula, unitName, type Names, type ScaleReader } from './formulas.ts';
import { GEOMETRY_TYPES, type Field, type Layout, type Layouts } from './layouts.ts';

export interface SheetReader {
  readonly names: Names;
  readonly scale: ScaleReader;
  readonly layouts: Layouts;
  readonly inherits: boolean;              // a cell that is not the sheet's own is one that its master or its style has. A page has neither
  fontOf(number: number): string | undefined;
  spend(bytes: number): void;              // see container.ts
}

type Value = Pick<Cell, 'value' | 'unit'>;
type Texts = ReadonlyMap<number, string>;  // those of a shape, by the numbers that cells have for them
const NOTHING: Value = {};

// ---- values ----

const CURRENCY = 0x6e, TEXT_UNIT = 0xe8, YES_OR_NO = 0x61, OBJECT_UNIT = 0xe9, COLOR_UNIT = 0xfb, NO_TEXT = -4, OWN_COLOR = 255, SHARE = 10_000;
const text = (value: string): Value => ({ value, unit: 'STR' });
const number = (value: number): Value => (Number.isFinite(value) ? { value } : NOTHING);

function textAt(which: number, texts: Texts): Value {
  const found = texts.get(which);
  return which === NO_TEXT ? text('') : found === undefined ? NOTHING : text(found);
}

const hexAt = (view: DataView, at: number): string => [0, 1, 2].map((i) => view.getUint8(at + i).toString(16).padStart(2, '0')).join('');

function valueAt({ kind, at, bit, cell }: Field, view: DataView, texts: Texts, isOld: boolean, formula?: string): Value {
  if (kind === 'd') {
    const unit = view.getUint8(at);
    if (unit === CURRENCY) {
      // In a cached cost the last byte is the currency ID, not part of a double. Use a literal CY amount
      // when present. So far the only confirmed encoding of the amount itself is seven zero bytes.
      const literal = /^CY\((-?[\d.]+(?:e[+-]?\d+)?),/i.exec(formula ?? '')?.[1];
      const amount = literal ?? ((view.getBigUint64(at + 1, true) & 0x00ff_ffff_ffff_ffffn) === 0n ? 0 : undefined);
      const cached = amount !== undefined && currencyOf(amount, view.getUint8(at + 8));
      return cached ? { value: currencyText(cached), unit: 'CY' } : { unit: 'CY' };
    }
    if (unit === TEXT_UNIT) return textAt(isOld ? view.getInt16(at + 1, true) : view.getInt32(at + 1, true), texts);
    if (unit === OBJECT_UNIT) return NOTHING; // which a block has: see objectIn
    if (unit === YES_OR_NO) return { value: view.getInt32(at + 1, true) ? 1 : 0, unit: 'BOOL' };
    if (unit === COLOR_UNIT) return { value: `#${hexAt(view, at + 2)}`, unit: 'COLOR' };
    const value = view.getFloat64(at + 1, true), name = unit === PLAIN_NUMBER ? undefined : unitName(unit);
    return Number.isFinite(value) ? withUnit(value, name) : NOTHING;
  }
  if (kind === 'n') return number(view.getFloat64(at, true));
  if (kind === 'b') return { value: view.getUint8(at) };
  if (kind === 'w') return { value: view.getUint16(at, true) };
  if (kind === 'p') return { value: view.getInt16(at, true) / SHARE };
  if (kind === 'i') return { value: view.getInt32(at, true) };
  if (kind === 's') return textAt(view.getInt32(at, true), texts);
  if (kind === 'r') return textAt(view.getInt16(at, true), texts);
  if (kind === 't') return { value: view.getUint8(at) / 255 };
  if (kind === 'f') return { value: view.getUint8(at) >> bit & 1 };
  if (kind === 'y') return { value: view.getUint8(at) ? 1 : 0 };
  // Shape relationships are a sum of DEPENDSON calls, each of which is false (MS-VSDX 2.5.3.34).
  if (kind === 'x') return cell === 'Relationships' && formula ? { value: 0 } : NOTHING;
  const index = view.getUint8(at);
  return { value: index === OWN_COLOR ? `#${hexAt(view, at + 1)}` : index };
}

function withUnit(value: number, unit: string | undefined): Value {
  if (unit === undefined) return { value };
  if (unit !== 'DATE') return { value, unit };
  const stamp = dateText(value);
  return stamp === undefined ? NOTHING : { value: stamp, unit };
}

// Fonts and languages have numbers here, and names in the model.
function named(cell: string, stored: Value, reader: SheetReader, section?: string): Value {
  const { value } = stored;
  if (typeof value !== 'number') return stored;
  const name = FONT_CELLS.has(cell) ? reader.fontOf(value) : LANGUAGE_CELLS.has(cell) ? languageTag(value, section) : undefined;
  return name === undefined ? stored : { ...stored, value: name };
}

// How a field is shown was only said by number at first.
const pictureIn = (formula: string | undefined): Value => { const number = /^FIELDPICTURE\((\d{1,3})\)$/.exec(formula ?? '')?.[1]; return number === undefined ? NOTHING : text(fieldPicture(Number(number))); };

export const GUID = 16;
export const guidOf = (data: Uint8Array): string => `{${readGuid(data, 0).toUpperCase()}}`;

// Things that are more than a number begin with what they are: a number in a unit with a power, an id, or a point.
const OBJECT_HEAD = 16, POWER = 0x83, ID = 0x84, POINT = 0x85, AREAS: ReadonlySet<string> = new Set(['AC', 'HA']);
function objectIn(data: Uint8Array | undefined): Value | undefined {
  if (!data || data.length < OBJECT_HEAD + 10) return undefined;
  const view = viewOf(data), at = OBJECT_HEAD, finite = (place: number): number => { const value = view.getFloat64(place, true); return Number.isFinite(value) ? value : 0; };
  if (data[0] === ID && data.length >= at + GUID) return { value: guidOf(data.subarray(at)), unit: 'GUID' };
  if (data[0] === POINT && data.length >= at + 18) return { value: cellValue({ x: finite(at + 1), y: finite(at + 10) }), unit: 'PNT' };
  if (data[0] !== POWER) return undefined;
  const unit = unitName(data[at + 8]!), power = data[at + 9]!;
  return { value: finite(at), ...(unit !== undefined && { unit: power === 1 || AREAS.has(unit) ? unit : `${unit}^${power}` }) };
}

// ---- records ----

const FORMULA = 2, OBJECT = 4, BLOCK_HEAD = 6, OLD_BLOCK_HEAD = 4;

function cellsOf({ data }: Chunk, { fields, mask, blocks }: Layout, texts: Texts, reader: SheetReader, section?: string): Record<string, Cell> {
  const cells: Record<string, Cell> = {};
  if (data.length < mask) return cells;

  // The blocks that follow the stored values give formulas and objects, both indexed by cell number.
  const view = viewOf(data), { isOld } = reader.names, head = isOld ? OLD_BLOCK_HEAD : BLOCK_HEAD;
  const formulas: (Uint8Array | string)[] = [], objects: Uint8Array[] = [];
  for (let at = blocks; at + head < data.length;) {
    const length = isOld ? view.getUint16(at, true) : view.getUint32(at, true), end = at + length;
    if (length < head || end > data.length) break;
    const kind = data[at + head - 2], i = data[at + head - 1]!;
    if (kind === FORMULA) formulas[i] = reader.scale(view, at + head, end) ?? data.subarray(at + head, end);
    else if (kind === OBJECT) objects[i] = data.subarray(at + head, end);
    at = end;
  }
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (!field) continue;
    const block = formulas[i], tokens = typeof block === 'string' ? undefined : block, constant = tokens && constantIn(tokens, reader.names);
    const isOwn = block !== undefined || ((data[mask + (i >> 3)] ?? 0) >> (i & 7) & 1) === 1;
    // Visio 2010 used a spare bit in an existing record. Earlier menus
    // have neither the cell nor its ownership flag and need no v14 extension.
    if (field.cell === 'FlyoutChild' && !isOwn && !(data[field.at]! & 1 << field.bit)) continue;
    const own = typeof block === 'string' ? block : tokens && !constant ? readFormula(tokens, reader.names) : undefined;
    const stored = objectIn(objects[i]) ?? valueAt(field, view, texts, isOld, own), said = stored.value === undefined && constant ? (typeof constant.value === 'string' ? text(constant.value) : withUnit(constant.value, constant.unit)) : stored;
    const formula = !isOwn && reader.inherits ? INHERITED : own;
    const value = named(field.cell, said.value === undefined ? pictureIn(own) : said, reader, section);
    if (value.value !== undefined || (formula !== undefined && formula !== INHERITED)) setEntry(cells, field.cell, formula === undefined ? value : { ...value, formula });
  }
  return cells;
}

// ---- sections ----

export const GEOMETRY_LIST = 0x6c, EARLY_NAMES = 0x34, NAMED_POINTS = 0x72;
const CELL_GROUPS = 0x68, GEOMETRY_HEAD = 0x89, TABS = 0x6b, NAMES = 0xc9, TEXTS = 0x2c, TEXT = 0x2d, CURVES = 0xd1;
export const SECTIONS: Readonly<Record<number, string>> = {
  0x64: 'Scratch', 0x66: 'Field', 0x67: 'User', 0x69: 'Character', 0x6a: 'Paragraph', [TABS]: 'Tabs', 0x6d: 'Property', 0x6e: 'Actions', 0x6f: 'Layer', 0x70: 'Control', 0x71: 'Connection', [NAMED_POINTS]: 'Connection',
  0x73: 'Hyperlink', 0x74: 'Reviewer', 0x75: 'Annotation',
};
const NAMED: ReadonlySet<string> = new Set(['User', 'Property', 'Actions', 'Control', 'Hyperlink']);
// A named connection list (0x72) can override just one of its master's points, by name.
export const isNamed = (section: string, type: number): boolean => type === NAMED_POINTS || NAMED.has(section);

export interface NamedRow { readonly name: string; readonly local: string }

// Names of what a list holds: which name, which one in the language of whoever made the drawing, and of what.
export function namesIn(chunks: readonly Chunk[], names: Pick<Names, 'nameOf' | 'isOld'>): ReadonlyMap<number, NamedRow> {
  const found = new Map<number, NamedRow>(), list = chunks.find(({ type }) => type === NAMES) ?? (names.isOld ? chunks.find(({ type }) => type === EARLY_NAMES) : undefined), data = list?.data;
  if (!data || data.length < 4) return found;
  const view = viewOf(data), SIZE = 13;
  if (names.isOld) {
    // Before the counted name list, the pairs filled the whole record.
    const early = list?.type === EARLY_NAMES;
    for (let at = early ? 0 : 2, left = early ? data.length >> 2 : view.getUint16(0, true); left && at + 4 <= data.length; at += 4, left--) {
      const name = names.nameOf(view.getUint16(at, true));
      if (name !== undefined) found.set(view.getUint16(at + 2, true), { name, local: name });
    }
    return found;
  }
  for (let at = 4, left = view.getUint32(0, true); left && at + SIZE <= data.length; at += SIZE, left--) {
    const local = names.nameOf(view.getUint32(at, true)), name = names.nameOf(view.getUint32(at + 4, true)) ?? local;
    if (name !== undefined) found.set(view.getUint32(at + 8, true), { name, local: local ?? name });
  }
  return found;
}

// Where a row stands: the list has the order for those that are known by a number, also of those that only the master has.
export const placesIn = ({ order, children }: Chunk): ReadonlyMap<number | undefined, number> =>
  new Map((order.length ? order : children.flatMap(({ id }) => id ?? [])).map((id, i) => [id, i]));

export const geometryPlaces = (shape: Chunk): ReadonlyMap<number | undefined, number> => placesIn({ ...shape, children: shape.children.filter(({ type }) => type === GEOMETRY_LIST) });

export function textsIn(chunk: Chunk, isWide: boolean): Texts {
  const texts = new Map<number, string>();
  for (const { type, id, data } of chunk.children.find((one) => one.type === TEXTS)?.children ?? []) if (type === TEXT && id !== undefined) texts.set(id, wordsIn(data, isWide));
  return texts;
}

// Ends at the first letter that is none.
export const wordsIn = (data: Uint8Array, isWide: boolean): string => lettersIn(data, isWide).replace(/\0[^]*$/, '');

// The sheet that a record begins, of a shape, a style, a page or the document.
export function readSheet(chunk: Chunk, reader: SheetReader): Sheet {
  const texts = textsIn(chunk, reader.names.isWide), curves = curvesIn(chunk), cells: Record<string, Cell> = {}, sections: Record<string, Section> = {}, lists = new Map<string, Record<string, Row>>(), geometries = geometryPlaces(chunk);
  for (const list of chunk.children) {
    if (list.type === CELL_GROUPS) {
      for (const one of list.children) {
        const layout = reader.layouts.cells.get(one.type);
        if (layout) for (const [name, cell] of Object.entries(cellsOf(one, layout, texts, reader))) setEntry(cells, name, cell);
      }
    } else if (list.type === GEOMETRY_LIST) setEntry(sections, sectionKey('Geometry', geometries.get(list.id) ?? 0), readGeometry(list, curves, texts, reader));
    else {
      const name = SECTIONS[list.type];
      if (!name) continue;
      const rows = lists.get(name) ?? {};
      readRows(list, name, rows, texts, reader);
      lists.set(name, rows);
      setEntry(sections, name, { rows });
    }
  }
  return { cells, sections };
}

function readRows(list: Chunk, section: string, rows: Record<string, Row>, texts: Texts, reader: SheetReader): void {
  const names = namesIn(list.children, reader.names), places = placesIn(list), named = isNamed(section, list.type);
  for (const one of list.children) {
    const layout = reader.layouts.rows.get(one.type), known = one.id === undefined ? undefined : names.get(one.id);
    if (!layout && list.type !== TABS) continue;
    const key = named ? known?.name ?? `Row_${(places.get(one.id) ?? one.id ?? 0) + 1}` : String(places.get(one.id) ?? one.id ?? 0);
    setEntry(rows, key, {
      cells: layout ? cellsOf(one, layout, texts, reader, section) : readTabs(one, reader.names.isOld ? 2 : 4),
      ...(!named && known && { name: known.name }), ...(known && known.local !== known.name && { localName: known.local }),
    });
  }
}

// Tab stops are a row for the letters that they count for, however many there are.
const TAB = 11;
function readTabs({ data }: Chunk, countAt: number): Record<string, Cell> {
  const cells: Record<string, Cell> = {}, view = viewOf(data), first = countAt + 1;
  for (let i = 0; i < (data[countAt] ?? 0) && first + (i + 1) * TAB <= data.length; i++) {
    const at = first + i * TAB, position = number(view.getFloat64(at + 1, true)), unit = unitName(data[at]!);
    if (position.value === undefined) continue;
    setEntry(cells, `Position${i}`, { ...position, ...(unit !== undefined && { unit }) });
    setEntry(cells, `Alignment${i}`, { value: data[at + 9]! });
  }
  return cells;
}

// ---- geometry ----

function readGeometry(list: Chunk, curves: Curves, texts: Texts, reader: SheetReader): Section {
  const rows: Record<string, Row> = {}, places = placesIn(list);
  let whole: Cells = {};
  for (const one of list.children) {
    const type = GEOMETRY_TYPES[one.type], layout = reader.layouts.rows.get(one.type), cells = layout && cellsOf(one, layout, texts, reader);
    if (!cells) continue;
    if (one.type === GEOMETRY_HEAD) whole = cells;
    else if (type) setEntry(rows, String(places.get(one.id) ?? one.id ?? 0), { type, cells: withCurve(cells, one, curves) });
  }
  return { rows, ...(Object.keys(whole).length > 0 && { cells: whole }) };
}

// The numbers of a spline or a polyline are in its formula, or in a record of the shape that the cell has the number of, after 16
// bytes that say what they are. As a formula they are the same as their value.
const CURVES_AT: Readonly<Record<number, readonly [cell: string, kind: 'NURBS' | 'POLYLINE', at: number]>> = { 0xc3: ['E', 'NURBS', 55], 0xc1: ['A', 'POLYLINE', 23] };
const CURVE_HEAD = 16, POLYLINE_HEAD = 6;

type Curves = Map<number | undefined, Uint8Array>; // that no cell has taken yet: each is one cell's
const curvesIn = (sheet: Chunk): Curves => new Map((sheet.children.find(({ type }) => type === TEXTS)?.children ?? []).flatMap(({ type, id, data }) => (type === CURVES ? [[id, data] as const] : [])));

function withCurve(cells: Cells, { type, data }: Chunk, curves: Curves): Cells {
  const curve = CURVES_AT[type];
  if (!curve) return cells;
  const [name, kind, at] = curve, given = entryOf(cells, name)?.formula, wanted = data.length >= at + 4 ? viewOf(data).getInt32(at, true) : -1;
  const apart = given === undefined ? curves.get(wanted) : undefined;
  if (apart) curves.delete(wanted);
  const formula = given ?? (apart && curveAt(apart, kind === 'NURBS' ? CURVE_HEAD : POLYLINE_HEAD, kind === 'NURBS')?.text);
  if (formula === undefined) return cells;
  return { ...cells, [name]: formula.startsWith(`${kind}(`) ? { value: formula, unit: kind, formula } : { formula } };
}
