// The shapes of a page or a master. They all stand beside one another there, with lists of who is in which group and in front of whom.
import type { ReadOptions } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { append, maxOf } from '../../core/lists.ts';
import { concat } from '../../core/package/bytes.ts';
import { serialize, xml } from '../../core/package/xml.ts';
import { INHERITED, type Connect, type Contents, type Row, type ShapeImage, type Sheet, type VisioShape } from '../model.ts';
import { asMetafile, type Pictures } from '../vdx/pictures.ts';
import type { Chunk } from './chunks.ts';
import { viewOf } from './container.ts';
import { withoutMissing } from './copies.ts';
import type { NamedPoints, Names, PointName } from './formulas.ts';
import { GUID, guidOf, NAMED_POINTS, namesIn, placesIn, readSheet, wordsIn, type SheetReader } from './records.ts';
import { readShapeText } from './text.ts';

export interface ShapeReader {
  readonly sheets: SheetReader;
  readonly pictures: Pictures;
  readonly masters: ReadonlyMap<string, ReadonlyMap<string, VisioShape>>; // that have been read so far, with all their shapes
  readonly warn: NonNullable<ReadOptions['onWarning']>;
  charsetOf(font: number): number;
}

const PAGE_SHEET = 0x46, TYPES: Readonly<Record<number, VisioShape['type']>> = { 0x47: 'group', 0x48: 'shape', 0x4d: 'guide', 0x4e: 'picture' };
const SHAPE_LIST = 0x65, LISTED = 0x83, UNIQUE_ID = 0x42, PICTURE = 0x0c, OBJECT = 0x0d, OBJECT_PART = 0x1f, NONE = -1, DEEPEST = 100, SHAPE = 200; // bytes, about

// Where a shape says by number what it is a copy of, and what its styles are. The first two have changed places since version 5: which is which
// can be seen where a style sets only lines, or only fills.
const HEADS = { usual: { master: 18, masterShape: 26, fillStyle: 34, lineStyle: 42, textStyle: 50 }, old: { master: 6, masterShape: 8, lineStyle: 10, fillStyle: 12, textStyle: 14 } } as const;

export type Sheets = Pick<Contents, 'sheet' | 'shapes' | 'connects'>;

// A connector can precede its target in the stream. Name tables include the points that only
// the master defines, so their positions survive a partial override on a copy.
function namedPoints(shapes: ReadonlyMap<number, Chunk>, names: Names): NamedPoints {
  const points = new Map<number, Map<string, PointName>>();
  for (const [id, shape] of shapes) {
    const list = shape.children.find(({ type }) => type === NAMED_POINTS);
    if (!list) continue;
    const rows = namesIn(list.children, names), index = new Map<string, PointName>();
    const positions = list.order.length ? placesIn(list) : undefined;
    let at = 0;
    for (const [row, { name, local }] of rows) {
      const point = { name, index: positions?.get(row) ?? at };
      index.set(name, point);
      if (local !== name && !index.has(local)) index.set(local, point);
      at++;
    }
    points.set(id, index);
  }
  return points;
}

// `chunks` are the sheet of the page and its shapes.
export function readContents(chunks: readonly Chunk[], reader: ShapeReader): Sheets {
  const page = chunks.find(({ type }) => type === PAGE_SHEET), names = namesIn(page?.children ?? [], reader.sheets.names), known = new Map<number, Chunk>(), connects: Connect[] = [];
  for (const chunk of chunks) if (TYPES[chunk.type] && chunk.id !== undefined && !known.has(chunk.id)) known.set(chunk.id, chunk);
  const points = namedPoints(known, reader.sheets.names), sheetNames = { ...reader.sheets.names, points };
  const sheet: Sheet = page ? { ...stylesOf(page, sheetNames.isOld), ...readSheet(page, { ...reader.sheets, names: sheetNames, inherits: false }) } : { cells: {}, sections: {} }, units = unitsOf(sheet);
  let free = maxOf(known.keys(), 0);

  // Each stands in one place, whatever the lists say.
  const take = (list: Chunk | undefined): Chunk[] => (list ? idsIn(list, reader.sheets.names.isOld) : []).flatMap((id) => {
    const found = known.get(id);
    return known.delete(id) && found ? [found] : [];
  });
  const read = (chunk: Chunk, above: string | undefined, depth = 0): VisioShape => {
    const { id = 0, data, children } = chunk, type = TYPES[chunk.type]!, name = names.get(id), { isOld } = reader.sheets.names, head = isOld ? HEADS.old : HEADS.usual;
    const master = idAt(data, head.master, isOld), masterShape = idAt(data, head.masterShape, isOld), isWithin = master === undefined || master === above, copied = original(reader, isWithin ? above : master, masterShape);
    const sheet = withPages(withoutMissing(chunk, readSheet(chunk, { ...reader.sheets, names: { ...sheetNames, sheet: id } }), copied, reader.sheets), units), text = readShapeText(chunk, sheet, reader.sheets.names, reader.charsetOf);
    const image = type === 'picture' ? readImage(chunk, reader) : undefined, uniqueId = children.find((one) => one.type === UNIQUE_ID)?.data, extra = dataIn(children, reader.sheets.names);
    append(connects, connectsOf(String(id), sheet, points));
    const inner = type === 'group' && depth < DEEPEST ? take(children.find((one) => one.type === SHAPE_LIST)).map((one) => read(one, master ?? above, depth + 1)) : undefined, mentioned = new Set(inner?.map((one) => one.masterShape));
    if (inner) reader.sheets.spend((copied?.shapes?.length ?? 0) * SHAPE);
    for (const one of inner ? copied?.shapes ?? [] : []) if (!mentioned.has(one.id)) inner!.push({ id: String(++free), type: one.type, masterShape: one.id, deleted: true, cells: {}, sections: {} });
    return {
      id: String(id), type, ...(name && { name: name.local, ...(name.name !== name.local && { universalName: name.name }) }), ...(uniqueId?.length === GUID && { uniqueId: guidOf(uniqueId) }),
      ...(!isWithin ? { master } : masterShape !== undefined && above !== undefined ? { masterShape } : {}),
      ...stylesOf(chunk, isOld), ...sheet, ...(extra && { extra }), ...(text && { text }), ...(image && { image }), ...(inner && { shapes: inner }),
    };
  };
  const shapes = take(page?.children.find(({ type }) => type === SHAPE_LIST)).map((one) => read(one, undefined));
  for (const [id, chunk] of known) if (known.has(id)) { known.delete(id); shapes.push(read(chunk, undefined)); } // that no list has
  return { sheet, shapes, ...(connects.length > 0 && { connects }) };
}

// From the back to the front.
function idsIn(list: Chunk, isOld: boolean): number[] {
  const places = placesIn(list);
  return list.children.filter(({ type, id, data }) => type === LISTED && places.has(id) && data.length >= (isOld ? 2 : 4)).sort((a, b) => places.get(a.id)! - places.get(b.id)!).map(({ data }) => (isOld ? viewOf(data).getUint16(0, true) : viewOf(data).getUint32(0, true)));
}

function idAt(data: Uint8Array, at: number, isOld: boolean): string | undefined {
  const id = at + (isOld ? 2 : 4) > data.length ? NONE : isOld ? viewOf(data).getInt16(at, true) : viewOf(data).getInt32(at, true);
  return id < 0 ? undefined : String(id);
}

const STYLES = ['lineStyle', 'fillStyle', 'textStyle'] as const;

export function stylesOf({ data }: Chunk, isOld: boolean): Pick<Sheet, 'lineStyle' | 'fillStyle' | 'textStyle'> {
  const head = isOld ? HEADS.old : HEADS.usual;
  return Object.fromEntries(STYLES.flatMap((name) => { const id = idAt(data, head[name], isOld); return id === undefined ? [] : [[name, id]]; }));
}

const original = ({ masters }: ShapeReader, master: string | undefined, shape: string | undefined): VisioShape | undefined => (master === undefined || shape === undefined ? undefined : masters.get(master)?.get(shape));

// Three texts that a shape can have for whatever a program wants to keep there. The model has no place for them but that of what is kept as it was.
const DATA: Readonly<Record<number, string>> = { 0x10: 'vis:Data1', 0x11: 'vis:Data2', 0x12: 'vis:Data3' }, TEXT_AT = 2;
const dataIn = (children: readonly Chunk[], { isWide, charset }: SheetReader['names']): string =>
  children.map(({ type, data }) => (DATA[type] ? serialize(xml(DATA[type], null, wordsIn(data.subarray(TEXT_AT), isWide, charset))) : '')).join('');

// ---- pictures ----

const WHAT = 0x98, KIND_AT = 36, ENHANCED = 'image/x-emf', PLAIN = 'image/x-wmf';

// The rest of the image record, after its four ShapeSheet cells, depends on the kind of file.
function imageProperties(info: DataView | undefined): Readonly<Record<string, string>> {
  if (!info || info.byteLength < 8) return {};
  const kind = info.getUint16(0, true);
  if (kind === 4) return { MappingMode: String(info.getUint16(2, true)), ExtentX: String(info.getUint16(4, true)), ExtentY: String(info.getUint16(6, true)) };
  if (kind === 1 && info.byteLength >= 13) {
    const level = info.getFloat64(5, true);
    if (Number.isFinite(level) && level >= 0) return { CompressionLevel: String(level) };
  }
  if (kind === 2 && info.byteLength >= 23) {
    // Named and OLE2 use the same bits in XML. Embedded objects and controls have their own lower bits here.
    const flags = info.getUint16(2, true), type = (flags & 0xc000) | (flags & 8 ? 0x400 : flags & 2 ? 0x200 : flags & 1 ? 0x100 : 0);
    const width = info.getFloat64(7, true), height = info.getFloat64(15, true);
    return {
      ...(type && { ObjectType: String(type) }),
      ...(Number.isFinite(width) && width > 0 && { ObjectWidth: String(width) }),
      ...(Number.isFinite(height) && height > 0 && { ObjectHeight: String(height) }),
    };
  }
  return {};
}

// The bytes of a picture are in a record, those of an embedded file in some that follow one another.
function readImage(chunk: Chunk, { pictures, warn }: ShapeReader): ShapeImage | undefined {
  const picture = chunk.children.find(({ type }) => type === PICTURE)?.data, parts = chunk.children.find(({ type }) => type === OBJECT)?.children.filter(({ type }) => type === OBJECT_PART).map(({ data }) => data) ?? [];
  const what = chunk.children.flatMap(({ children }) => children).find(({ type }) => type === WHAT)?.data;
  const info = what && viewOf(what.subarray(KIND_AT)), fields = imageProperties(info);
  if (parts.length) {
    const attributes = { ForeignType: 'Object', ...fields };
    return { ...pictures.object(concat(parts), attributes), attributes };
  }
  if (!picture) return undefined;
  const media = pictures.picture(picture) ?? (info && info.byteLength >= 8 && info.getUint16(0, true) === 4
    ? pictures.picture(asMetafile(picture, info.getUint16(4, true), info.getUint16(6, true))) : undefined);
  if (media === undefined) { warn({ message: 'A picture could not be read' }); return undefined; }
  const { type = '' } = entryOf(pictures.media, media) ?? {}, compression = entryOf(COMPRESSIONS, type);
  const ForeignType = type === ENHANCED ? 'EnhMetaFile' : type === PLAIN ? 'MetaFile' : 'Bitmap';
  return { media, attributes: { ForeignType, ...fields, ...(compression && { CompressionType: compression }) } };
}
const COMPRESSIONS: Readonly<Record<string, string>> = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/gif': 'GIF', 'image/tiff': 'TIFF' };

// ---- what holds on to what ----

const HELD: readonly (readonly [cell: string, part: number, trigger: string])[] = [['BeginX', 9, 'BegTrigger'], ['EndX', 12, 'EndTrigger']];
const WHOLE = 3, FIRST_POINT = 100, FIRST_CONTROL = 100;

// Only the formulas say it here: `PAR(PNT(Sheet.5!Connections.X1,Sheet.5!Connections.Y1))` in a cell, or `_WALKGLUE(…)`, and the shape in
// the trigger beside it.
function connectsOf(from: string, { cells, sections }: Sheet, named: NamedPoints): Connect[] {
  const points = HELD.flatMap(([cell, part, trigger]) => connectOf(named, from, cell, part, entryOf(cells, cell)?.formula, entryOf(cells, trigger)?.formula) ?? []);
  const controls = Object.values(entryOf(sections, 'Control')?.rows ?? {}).flatMap((row, i) => connectOf(named, from, `Controls.X${i + 1}`, FIRST_CONTROL + i, entryOf(row.cells, 'X')?.formula) ?? []);
  return [...points, ...controls];
}

function connectOf(named: NamedPoints, from: string, fromCell: string, fromPart: number, formula = '', trigger = ''): Connect | undefined {
  const [, to, name, point, number] = /\bSheet\.(\d+)!Connections\.(([\p{L}\p{M}\p{N}_]+)\.X|X(\d+))/u.exec(formula) ?? [];
  if (to !== undefined) {
    const index = point ? named.get(Number(to))?.get(point)?.index ?? 0 : Number(number) - 1;
    return { from, fromCell, fromPart, to, toCell: `Connections.${name}`, toPart: FIRST_POINT + index };
  }
  const whole = /^_WALKGLUE\(/.test(formula) ? /\bSheet\.(\d+)!EventXFMod/.exec(trigger)?.[1] : undefined;
  return whole === undefined ? undefined : { from, fromCell, fromPart, to: whole, toCell: 'PinX', toPart: WHOLE };
}

// ---- fields ----

type Units = ReadonlyMap<string, string>;
function unitsOf({ cells }: Sheet): Units {
  const units = new Map([['DT', 'PT']]);
  for (const [name, cell] of [['DL', 'DrawingScale'], ['DP', 'PageScale']] as const) { const unit = entryOf(cells, cell)?.unit; if (unit && !/^D[LPT]$/.test(unit)) units.set(name, unit); }
  return units;
}

// What a field about the page shows is told by two numbers as well, where its formula cannot be read.
const ABOUT_PAGE = 5, OF_PAGE: Readonly<Record<number, string>> = { 1: 'PAGENAME()', 2: 'PAGECOUNT()', 3: 'PAGENUMBER()' };

// A length can be said to be in the unit of the drawing, of the paper or of texts, whatever that is on its page. What a field shows needs its name.
function withPages(sheet: Sheet, units: Units): Sheet {
  const field = entryOf(sheet.sections, 'Field');
  if (!field) return sheet;
  const rows = Object.fromEntries(Object.entries(field.rows).map(([key, row]): [string, Row] => {
    const said = entryOf(row.cells, 'Value');
    if (!said) return [key, row];
    const about = entryOf(row.cells, 'UICat')?.value === ABOUT_PAGE ? OF_PAGE[Number(entryOf(row.cells, 'UICod')?.value)] : undefined, unit = said.unit && (units.get(said.unit) ?? said.unit);
    const value = { ...said, ...(unit && { unit }), ...(about && (said.formula === undefined || said.formula === INHERITED) && { formula: about }) };
    return [key, { ...row, cells: { ...row.cells, Value: value } }];
  }));
  return { ...sheet, sections: { ...sheet.sections, Field: { ...field, rows } } };
}
