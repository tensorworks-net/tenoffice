// Pictures, shapes and embedded documents. Those in a line of text are in the Data stream, one by one; those with a place
// of their own are in two drawings, one of the text and one of the headers, and where each is, is in a table beside them
// ([MS-DOC] 2.4.3 PlcfSpa, 2.9.192 PICFAndOfficeArtData, 2.9.253 Spa).
import type { Chart } from '../../core/chart/model.ts';
import { sniff } from '../../core/image/sniff.ts';
import { Reader } from '../../core/image/reader.ts';
import type { Drawing, Frame, ImageFill, Line, ObjectFrame, Picture, ShapeLook } from '../../core/drawing/model.ts';
import { shownBy } from '../../core/drawing/object-charts.ts';
import { reachOf } from '../../core/drawing/paint/reach.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import {
  ArtPictures, CLIENT_TEXT, DG_CONTAINER, readDrawings, readLook, readShape, readShapes, readSingle, type ArtHost, type ArtProps, type ArtShape, artArray, type ArtArray,
} from '../../core/ole/art/index.ts';
import { withLink } from '../../core/ole/art/links.ts';
import { fitChart, readChartObject } from '../../core/ole/chart/object.ts';
import { Bytes } from './bytes.ts';
import { recordAt, records, type OleRecord } from '../../core/ole/records.ts';
import { DamagedError } from '../../core/error.ts';
import { findStorage, hasStream, isCfb, readCfb, readStream, writeCfb, type CfbStorage } from '../../core/package/cfb.ts';
import type { Room } from '../../core/package/room.ts';
import type { BorderLine } from '../../core/text/properties.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import { emu } from '../../core/units.ts';
import type { Anchor, AnchorPosition, InlineDrawing, WordDocument } from '../model.ts';
import { readRule } from '../rule.ts';
import { lastBefore, type Plc } from './plc.ts';
import { readBorder80 } from './values.ts';

export interface DrawingSources {
  readonly main: Uint8Array;               // pictures of floating shapes may be there
  readonly data: Uint8Array;
  readonly group: Uint8Array | undefined;
  readonly shapes: readonly [text: Plc, headers: Plc];
  readonly headersFrom: number;            // the characters that are headers
  readonly headersTo: number;
  readonly file: CfbStorage | undefined;
  readonly size: number;                   // of the whole file
  readonly text: (isHeader: boolean, index: number) => RichText | undefined; // of a text box
  readonly textOf: (isHeader: boolean, shape: number) => number | undefined; // which one a shape has
  readonly theme: () => Theme | undefined;
  readonly warn: (message: string) => void;
}

// Old formats do not say how far an object reaches beyond its box (.rtf neither). Word keeps no room for the shadows of old
// versions, but does for those with soft edges, which came with it.
export function withReach(embed: InlineDrawing, theme: Theme | undefined): InlineDrawing {
  const { style, effects = theme?.effects[(style?.effect?.index ?? 0) - 1] } = embed.drawing as Drawing & ShapeLook;
  const overhang = effects?.outerShadow?.blur || effects?.glow || effects?.reflection ? reachOf(embed.drawing, theme) : undefined;
  return overhang ? { ...embed, overhang } : embed;
}
// What a field SHAPE holds: an object with a place of its own that stands in the line all the same.
export const inLine = ({ anchor: _, margin: __, ...embed }: InlineDrawing): InlineDrawing => embed;

const DRAWN = 0x64, DRAWN_FROM_FILE = 0x66, RECTANGLE = 1;
type Four = readonly [number, number, number, number];
const BLIPS: ReadonlySet<number> = new Set([0xf007, 0xf01a, 0xf01b, 0xf01c, 0xf01d, 0xf01e, 0xf01f, 0xf029, 0xf02a]);
const LARGEST = 1584; // points: no page is larger

export class Drawings {
  readonly pictures: ArtPictures;
  readonly #sources: DrawingSources;
  readonly #ids = new Set<string>();
  readonly #inline = new Map<number, InlineDrawing | undefined>();
  readonly #floating: (ReadonlyMap<number, Placed> | undefined)[] = [];
  readonly #parts: ReadonlyMap<number, OleRecord>;

  constructor(sources: DrawingSources) {
    this.#sources = sources;
    const { group } = sources, first = group && recordAt(group, 0);
    this.pictures = new ArtPictures(first, sources.main, ({ message }) => sources.warn(message), undefined, sources.size);
    // After what holds for all come the drawings, each behind a byte that says whose it is.
    const parts = new Map<number, OleRecord>();
    for (let at = first ? 8 + first.data.length : Infinity; at + 9 <= (group?.length ?? 0);) {
      const drawing = recordAt(group!, at + 1);
      if (!drawing || drawing.type !== DG_CONTAINER) break;
      if (!parts.has(group![at]!)) parts.set(group![at]!, drawing);
      at += 9 + drawing.data.length;
    }
    this.#parts = parts;
  }

  // ---- in a line of text ----

  inline(at: number): InlineDrawing | undefined {
    if (!this.#inline.has(at)) this.#inline.set(at, this.#readInline(at));
    const known = this.#inline.get(at);
    return known && { ...known, drawing: { ...known.drawing, id: this.newId() } };
  }

  #readInline(at: number): InlineDrawing | undefined {
    const { data, warn } = this.#sources;
    try {
      const head = new Reader(data, at), length = head.u32(), header = head.u16(), kind = head.u16(), extent = [head.u16(), head.u16()] as const;
      const size = head.seek(28), [goalX, goalY, scaleX, scaleY] = size.list(4, 2, (reader) => reader.u16()) as [number, number, number, number];
      const isDrawn = kind === DRAWN || kind === DRAWN_FROM_FILE, crops: Four = isDrawn ? [0, 0, 0, 0] : size.list(4, 2, (reader) => reader.i16()) as [number, number, number, number];
      const box = boxOf([goalX, goalY, scaleX, scaleY], crops);
      const content = data.subarray(at + header, at + Math.max(header, length));
      const { drawing, rule } = isDrawn ? this.#drawn(content, kind === DRAWN_FROM_FILE, box) : { drawing: this.#old(content, extent, [goalX, goalY], crops, box) };
      if (!drawing) return undefined;
      if (rule) return { type: 'drawing', drawing, rule };
      const border = header >= 0x44 ? readBorder80(head.seek(46)) : undefined, isBare = drawing.type === 'picture' && (!drawing.line || drawing.line.fill?.type === 'none');
      return withReach({ type: 'drawing', drawing: border && border.style !== 'none' && isBare ? { ...drawing, line: lineOf(border) } : drawing }, this.#sources.theme());
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      warn('A picture is damaged');
      return undefined;
    }
  }

  // A shape, and after it the pictures that it refers to by their number.
  #drawn(content: Uint8Array, hasName: boolean, box: Frame): { readonly drawing?: Drawing | undefined; readonly rule?: InlineDrawing['rule'] } {
    const inside = hasName ? content.subarray(1 + (content[0] ?? 0)) : content, container = recordAt(inside, 0);
    if (!container) return {};
    const shape = readShape(container), line = shape.type === RECTANGLE ? readRule(shape.props) : undefined, after = 8 + container.data.length;
    const blips = records(inside.subarray(after)).filter(({ type }) => BLIPS.has(type)).map(({ at, data }) => inside.subarray(after + at, after + at + 8 + data.length));
    const { pib, fillBlip, lineFillBlip } = shape.props;
    // They still have the numbers of the document's store, but only their own pictures are here, in the order they are used.
    const numbers = [...new Set([pib, fillBlip, lineFillBlip].filter((blip) => typeof blip === 'number'))], isCounted = numbers.every((number) => number <= blips.length);
    const own = (blip: number | Uint8Array | undefined): number | Uint8Array | undefined => (typeof blip === 'number' ? blips[isCounted ? blip - 1 : numbers.indexOf(blip)] ?? blip : blip);
    const props = { ...shape.props, ...(pib !== undefined && { pib: own(pib) }), ...(fillBlip !== undefined && { fillBlip: own(fillBlip) }), ...(lineFillBlip !== undefined && { lineFillBlip: own(lineFillBlip) }) };
    return { drawing: readSingle({ ...shape, props: props as ArtProps }, this.#host(false, () => ({ ...box, ...(line && { width: line.width, height: line.height }), isOwn: true }))), rule: line?.rule };
  }

  // Before Word 97: a metafile, or the bytes of another picture file.
  #old(content: Uint8Array, [width, height]: readonly [number, number], [goalX, goalY]: readonly [number, number], [left, top, right, bottom]: Four, frame: Frame): Drawing | undefined {
    const known = sniff(content), media = known ? this.pictures.put({ type: known.type, data: content.slice() }) : this.pictures.add(metafile(content, goalX || width, goalY || height));
    if (media === undefined) return undefined;
    const crop = { left: left / goalX || 0, top: top / goalY || 0, right: right / goalX || 0, bottom: bottom / goalY || 0 };
    const image: ImageFill = { type: 'image', media, ...(Object.values(crop).some(Boolean) && { crop }) };
    return { type: 'picture', id: '', frame, image };
  }

  // The pages' own look, a shape that is nowhere.
  background(): Pick<WordDocument, 'background' | 'backgroundFill'> {
    const part = this.#parts.get(0), shape = part && readShapes(part).background, fill = shape && readLook(shape, this.#host(false, () => undefined)).fill;
    if (!fill || fill.type === 'none') return {};
    return fill.type === 'solid' ? { background: fill.color } : { backgroundFill: fill };
  }

  // ---- with a place of their own ----

  floating(position: number): InlineDrawing | undefined {
    const { shapes, headersFrom, headersTo } = this.#sources, isHeader = position >= headersFrom && position < headersTo;
    if (position >= headersTo) return undefined; // text boxes have none
    const { positions, entries } = shapes[isHeader ? 1 : 0], own = isHeader ? position - headersFrom : position;
    const index = lastBefore(entries.length, own, (i) => positions[i]!), entry = positions[index] === own ? entries[index] : undefined;
    if (!entry) return undefined;
    const spa = new Reader(entry), id = spa.u32(), [left, top] = spa.list(4, 4, (reader) => reader.i32()) as [number, number, number, number], bits = spa.u16();
    const placed = this.#placed(isHeader).get(id);
    if (!placed) return undefined;
    const { drawing, shape, z } = placed, frame = drawing.frame ?? { x: 0, y: 0, width: 0, height: 0 };
    const [dx, dy] = [frame.x - left / 20, frame.y - top / 20];
    return withReach({
      type: 'drawing', drawing: { ...drawing, frame: { ...frame, x: 0, y: 0 } } as Drawing,
      anchor: anchorOf(shape.props, bits, left / 20 + dx, top / 20 + dy, z), ...marginOf(shape.props, (bits >> 5) & 15),
    }, this.#sources.theme());
  }

  #placed(isHeader: boolean): ReadonlyMap<number, Placed> {
    const which = isHeader ? 1 : 0, part = this.#parts.get(which);
    const known = this.#floating[which];
    if (known || !part) return known ?? new Map();
    const placed = new Map<number, Placed>(), { positions: _, entries } = this.#sources.shapes[which];
    this.#floating[which] = placed;
    const boxes = new Map(entries.map((entry) => {
      const spa = new Reader(entry), id = spa.u32(), [left, top, right, bottom] = spa.list(4, 4, (reader) => reader.i32() / 20) as [number, number, number, number];
      return [id, { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }] as const;
    }));
    const { shapes, connections } = readShapes(part, ({ message }) => this.#sources.warn(message)), order = new Map(shapes.map((shape, i) => [shape, i + 1]));
    const host = this.#host(isHeader, (shape) => boxes.get(shape.id), ({ id }) => this.#sources.textOf(isHeader, id));
    readDrawings({ shapes: shapes.filter(({ id }) => boxes.has(id)), connections }, {
      ...host,
      finish: (drawing, shape) => {
        const finished = host.finish!(withLink(drawing, shape.props), shape); // in a line of text a field around it says the same
        if (finished && order.has(shape)) placed.set(shape.id, { drawing: finished, shape, z: order.get(shape)! });
        return finished;
      },
    });
    return placed;
  }

  // `textOf`: which text a shape has that does not say so itself.
  #host(isHeader: boolean, box: ArtHost['box'], textOf: (shape: ArtShape) => number | undefined = () => undefined): ArtHost {
    return {
      pictures: this.pictures, scheme: () => undefined, box, goesByOld: true,
      id: () => this.newId(),
      finish: (drawing, shape) => {
        if (drawing.type !== 'shape' && drawing.type !== 'picture') return drawing;
        const chained = shape.props.lTxid ?? idOf(shape), story = chained ? (chained >>> 16) - 1 : textOf(shape), part = (chained ?? 0) & 0xffff;
        if (story === undefined || story < 0) return drawing;
        const text = part === 0 ? this.#sources.text(isHeader, story) : undefined, next = shape.props.hspNext ?? 0, isChain = part > 0 || (next > 0 && next !== shape.id); // alone it is often its own next
        if (drawing.type === 'picture') return objectOf(drawing, text);
        const { textFlow: _, text: __, ...own } = drawing; // from the newer drawing, which has no text, and the same flow for boxes that were copied
        return { ...own, ...(text && { text }), ...(isChain && { textFlow: { id: `${isHeader ? 'header' : 'text'}${story}`, part } }) };
      },
    };
  }

  newId(): string {
    let id = this.#ids.size + 1;
    while (this.#ids.has(String(id))) id++;
    this.#ids.add(String(id));
    return String(id);
  }

  // ---- embedded documents ----

  // Each is a storage of its own, with a number for a name. What it looks like is the picture in the text, or before Word 97
  // in the storage.
  object(instruction: string, number: number, picture: InlineDrawing | undefined): InlineDrawing | undefined {
    const { file, data: stream } = this.#sources, storage = file && (findStorage(file, `ObjectPool/_${number}`) ?? lockedObject(stream, number, this.pictures.room));
    if (!storage) return undefined;
    const program = /^\w+\s+([^\s\\]\S*)/.exec(instruction)?.[1], info = readStream(storage, '\x03ObjInfo'), embedded = readStream(storage, 'Package');
    const type = PACKAGES.find(([name, , clsid]) => (program === undefined ? storage.clsid === clsid : program.startsWith(name)))?.[1];
    const content = embedded && hasStream(storage, 'Package') ? { type: type ?? PACKAGE, data: embedded }
      : { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: writeCfb(storage) };
    const drawing = picture?.drawing ?? this.#pictureIn(storage), image = drawing?.type === 'picture' ? drawing.image : undefined;
    const data = this.pictures.put(content, 'object'), chart = CHART.test(program ?? '') ? this.#chart(content.data, drawing?.frame) : undefined;
    const object: ObjectFrame = {
      type: 'object', id: picture?.drawing.id ?? this.newId(), ...(drawing?.frame && { frame: drawing.frame }), ...(program && { program }), data,
      ...(info && (info[0] ?? 0) & 0x40 && { icon: true }), ...(image && { image }), ...(chart && shownBy(chart)),
    };
    return { type: 'drawing', ...picture, drawing: object };
  }
  #pictureIn(storage: CfbStorage): Drawing | undefined {
    const picture = readStream(storage, '\x03META'), sizes = readStream(storage, '\x03PIC');
    if (!picture || picture.length <= 8 || !sizes || sizes.length < 52) return undefined;
    const [width, height, goalX, goalY, left, top, right, bottom, scaleX, scaleY] = new Reader(sizes, 12).list(10, 4, (reader) => reader.i32()) as [number, number, number, number, number, number, number, number, number, number];
    const crops: Four = [left, top, right, bottom];
    return this.#old(picture.subarray(8), [width, height], [goalX, goalY], crops, boxOf([goalX, goalY, scaleX, scaleY], crops));
  }
  #chart(file: Uint8Array, frame: Frame | undefined): Chart | undefined {
    try {
      const found = readChartObject(file, { media: this.pictures });
      return found && (frame ? fitChart(found, frame) : found.chart);
    } catch (error) {
      if (!(error instanceof DamagedError || error instanceof RangeError)) throw error;
      this.#sources.warn('The data of a chart is damaged');
      return undefined;
    }
  }
}

// An embedded document with a place of its own is a picture, whose text is the field with the document.
function objectOf(picture: Picture, text: RichText | undefined): Drawing {
  const [block] = text?.blocks ?? [], inside = block && isParagraph(block) ? block.content.find(({ embed }) => embed?.type === 'drawing')?.embed as InlineDrawing | undefined : undefined;
  return inside?.drawing.type === 'object' ? { ...picture, ...inside.drawing, id: picture.id, ...(picture.frame && { frame: picture.frame }), image: picture.image } : picture;
}

// FOBJH (2.9.94): in a file with a password, an object is a file in the Data stream.
function lockedObject(stream: Uint8Array, at: number, room: Room): CfbStorage | undefined {
  if (at < 0 || at + 8 > stream.length) return undefined;
  const reader = new Reader(stream, at), head = reader.u16(), isCompressed = (reader.u16() & 1) !== 0, size = reader.u32() - 8;
  if (head !== 8 || size <= 0 || size > reader.left) return undefined;
  try {
    const data = reader.bytes(size), file = isCompressed ? room.unzlib(data) : data;
    return isCfb(file) ? readCfb(file) : undefined;
  } catch (error) {
    if (error instanceof DamagedError) return undefined;
    throw error;
  }
}

interface Placed {
  readonly drawing: Drawing;
  readonly shape: ArtShape;
  readonly z: number;
}

const CHART = /^(MSGraph|Excel)\.Chart\b/i;
// Documents of Office since 2007 are packages in the storage of an object, which has the class of their program. The first
// that a program begins with counts.
const OPEN = 'application/vnd.openxmlformats-officedocument';
export const PACKAGES: readonly (readonly [program: string, type: string, clsid: string])[] = [
  ['Excel.SheetBinary', 'application/vnd.ms-excel.sheet.binary.macroEnabled.12', '00020833-0000-0000-c000-000000000046'],
  ['Excel.SheetMacro', 'application/vnd.ms-excel.sheet.macroEnabled.12', '00020832-0000-0000-c000-000000000046'],
  ['Excel.Sheet', `${OPEN}.spreadsheetml.sheet`, '00020830-0000-0000-c000-000000000046'],
  ['Word.DocumentMacro', 'application/vnd.ms-word.document.macroEnabled.12', '18a06b6b-2f3f-4e2b-a611-52be631b2d22'],
  ['Word.Document', `${OPEN}.wordprocessingml.document`, 'f4754c9b-64f5-4b40-8af4-679732ac0607'],
  ['PowerPoint.SlideMacro', 'application/vnd.ms-powerpoint.slide.macroEnabled.12', '3c18eae4-bc25-4134-b7df-1eca1337dddc'],
  ['PowerPoint.Slide', `${OPEN}.presentationml.slide`, '048eb43e-2059-422f-95e0-557da96038af'],
  ['PowerPoint.ShowMacro', 'application/vnd.ms-powerpoint.presentation.macroEnabled.12', 'dc020317-e6e2-4a62-b9fa-b3efe16626f4'],
  ['PowerPoint.Show', `${OPEN}.presentationml.presentation`, 'cf4f55f4-8f87-4d47-80bb-5808164bb3f8'],
];
// One of a program that is not known.
export const PACKAGE = `${OPEN}.package`;

// The text box of a shape is said in its properties, or in a record of Word's.
function idOf({ host }: ArtShape): number | undefined {
  const text = host.find(({ type }) => type === CLIENT_TEXT);
  return text && text.data.length >= 4 ? new Reader(text.data).u32() : undefined;
}

// The line around a picture in the text, which is a border as text has it.
export function lineOf({ width, color }: BorderLine): Line {
  return { ...(width && { width }), ...(color && { fill: { type: 'solid', color } }) };
}

// How large a picture is, in points: what is left of it in twips, in thousandths.
function boxOf([width, height, scaleX, scaleY]: Four, [left, top, right, bottom]: Four): Frame {
  const points = (length: number, scale: number): number => Math.min(LARGEST, Math.max(0, length) * (scale || 1000) / 20000);
  return { x: 0, y: 0, width: points(width - left - right, scaleX), height: points(height - top - bottom, scaleY) };
}

// A metafile as Office Art has it, which knows what to put in front of it.
function metafile(content: Uint8Array, width: number, height: number): OleRecord {
  const data = new Uint8Array(50 + content.length), view = new DataView(data.buffer);
  [content.length, 0, 0, width, height, width * 635, height * 635, content.length].forEach((value, i) => view.setInt32(16 + i * 4, value, true));
  data[48] = 0xfe; // not compressed
  data[49] = 0xfe;
  data.set(content, 50);
  return { type: 0xf01b, instance: 0x216, version: 0, data, at: 0 };
}

// ---- places ----

export const ACROSS = ['margin', 'page', 'column'] as const, DOWN = ['margin', 'page', 'paragraph'] as const;
// The numbers of posrelh and posrelv. [MS-ODRAW] 2.3.4.20 and 2.3.4.22 have them one higher, and none of the margins, but in all
// files of Word they are these: where a shape says 0, its Spa says the margin, and with 1 the page.
export const TO_X = ['margin', 'page', 'column', 'character', 'leftMargin', 'rightMargin', 'insideMargin', 'outsideMargin'] as const;
export const TO_Y = ['margin', 'page', 'paragraph', 'line', 'topMargin', 'bottomMargin', 'insideMargin', 'outsideMargin'] as const;
export const AT_X = [undefined, 'left', 'center', 'right', 'inside', 'outside'] as const, AT_Y = [undefined, 'top', 'center', 'bottom', 'inside', 'outside'] as const;
export const SIZES_X = ['margin', 'page', 'leftMargin', 'rightMargin', 'insideMargin', 'outsideMargin'], SIZES_Y = ['margin', 'page', 'topMargin', 'bottomMargin', 'insideMargin', 'outsideMargin'];
export const WRAPS = ['square', 'topAndBottom', 'square', 'none', 'tight', 'through'] as const, SIDES = ['both', 'left', 'right', 'largest'] as const;
const NOT_IN_PERCENT = -10001, POLYGON = 21600;

export function anchorOf(props: ArtProps, bits: number, left: number, top: number, z: number): Anchor {
  const { posh, posv, posrelh, posrelv, pctHorizPos = NOT_IN_PERCENT, pctVertPos = NOT_IN_PERCENT, pctHoriz, pctVert, sizerelh = 1, sizerelv = 1, pWrapPolygonVertices: polygon } = props;
  // Which part of the page, the newer properties know better; the number itself is relative to what the older ones say.
  const place = (aligned: AnchorPosition['align'], percent: number, to: AnchorPosition['relativeTo'], offset: number): AnchorPosition =>
    ({ relativeTo: to, ...(aligned ? { align: aligned } : percent !== NOT_IN_PERCENT ? { percent: percent / 1000 } : offset && { offset }) });
  const wrap = WRAPS[(bits >> 5) & 15] ?? 'square', side = SIDES[(bits >> 9) & 15] ?? 'both', points = polygon && wrapPolygon(polygon);
  return {
    x: place(AT_X[posh ?? 0], pctHorizPos, TO_X[posrelh ?? -1] ?? ACROSS[(bits >> 1) & 3] ?? 'column', left),
    y: place(AT_Y[posv ?? 0], pctVertPos, TO_Y[posrelv ?? -1] ?? DOWN[(bits >> 3) & 3] ?? 'paragraph', top),
    wrap, ...(side !== 'both' && wrap !== 'none' && wrap !== 'topAndBottom' && { wrapSide: side }),
    ...(points && (wrap === 'tight' || wrap === 'through') && { wrapPolygon: points }),
    ...(wrap === 'none' && (bits & 0x4000 || props.fBehindDocument) && { behind: true }), z,
    ...(bits & 0x8000 && { locked: true }), ...(props.fAllowOverlap === false && { overlap: false }), ...(props.fLayoutInCell === false && { inCell: false }),
    ...(pctHoriz && { width: { relativeTo: SIZES_X[sizerelh] ?? 'page', percent: pctHoriz / 1000 } }),
    ...(pctVert && { height: { relativeTo: SIZES_Y[sizerelv] ?? 'page', percent: pctVert / 1000 } }),
  };
}

function wrapPolygon({ size, count, data }: { readonly size: number; readonly count: number; readonly data: Uint8Array }): readonly (readonly [number, number])[] | undefined {
  const view = new DataView(data.buffer, data.byteOffset, data.length), number = (at: number): number => (size === 8 ? view.getInt32(at, true) : view.getInt16(at, true));
  if ((size !== 8 && size !== 4) || count < 3 || count * size > data.length) return undefined;
  return Array.from({ length: count }, (_, i) => [number(i * size) / POLYGON, number(i * size + size / 2) / POLYGON] as const);
}

export const polygonOf = (points: readonly (readonly [number, number])[]): ArtArray =>
  artArray(8, points.map((point) => new Bytes().u32(...point.map((place) => Math.round(place * POLYGON))).take()));

// Kept free around it, unless otherwise said an eighth of an inch at the sides.
const USUAL_SIDE = 114300, NO_WRAP = 3;
export function marginOf({ dxWrapDistLeft = USUAL_SIDE, dyWrapDistTop = 0, dxWrapDistRight = USUAL_SIDE, dyWrapDistBottom = 0 }: ArtProps, wrap: number): Pick<InlineDrawing, 'margin'> {
  if (wrap === NO_WRAP) return {};
  return { margin: { top: emu(dyWrapDistTop), right: emu(dxWrapDistRight), bottom: emu(dyWrapDistBottom), left: emu(dxWrapDistLeft) } };
}
