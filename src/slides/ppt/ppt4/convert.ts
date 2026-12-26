// A presentation of PowerPoint 4 or 3 as the records of PowerPoint 95, whose numbers for shapes, looks, menus and texts are the
// same, so that the code for that version does the rest. Not read are the masters of handouts and of the outline, tabs,
// transitions and builds: no file is known that has any. Of PowerPoint 3 there is but one file to know it by.
import type { Warning } from '../../../core/document/document.ts';
import { sniff } from '../../../core/image/sniff.ts';
import { bytes, concat } from '../../../core/ole/records.ts';
import { O, record, type OldRecord } from '../ppt95/records.ts';
import { Parts, type Part, type Rect } from './parts.ts';
import { readFonts, readRulers, readStyles, textAt, untilZero, type Texts } from './text.ts';

// Where in the part with the document what stands.
const DOCUMENT = { slide: 8, notes: 16, slides: 34, handout: 38, master: 42, outline: 46, pictures: 74, rulers: 78, schemes: 82, colors: 86, styles: 94, fonts: 98 } as const;
const SLIDES = { list: 6, first: 16, entry: 16, page: 12 } as const, PAGE = { slide: 8, notes: 12, id: 24 } as const;
const SHEET = { texts: 0, shapes: 4, onTop: 10, title: 14, body: 16, follows: 18, scheme: 20, layout: 22, extras: 30, points: 34 } as const;
const MASTER_ID = 0x80000000, NONE = new Uint8Array(), LISTS = { slides: 10, masters: 11 } as const;

export function readPowerPoint4(stream: Uint8Array, warn: (warning: Warning) => void): OldRecord {
  const parts = new Parts(stream), { document } = parts, fonts = readFonts(parts, document.u32(DOCUMENT.fonts)), rulers = readRulers(parts, document.u32(DOCUMENT.rulers));
  const deck: Deck = {
    parts, colors: readColors(parts, document.u32(DOCUMENT.colors)), schemes: parts.list(document.u32(DOCUMENT.schemes)).map((entry) => parts.part(entry.u32(0))),
    pictures: parts.list(document.u32(DOCUMENT.pictures) && parts.part(document.u32(DOCUMENT.pictures)).u32(0)).map((entry) => readPicture(parts, entry.u32(0))),
    texts: { fonts, color: (index) => colorOf(deck, index) },
  };
  const master = parts.take(document.u32(DOCUMENT.master)), pages: OldRecord[] = [], list = parts.take(parts.part(document.u32(DOCUMENT.slides)).u32(SLIDES.list));
  for (let i = 0; i < Math.min(list.u16(0), Math.floor((list.length - SLIDES.first) / SLIDES.entry)); i++) {
    const page = parts.take(list.u32(SLIDES.first + i * SLIDES.entry + SLIDES.page)), notes = parts.take(page.u32(PAGE.notes)), slide = parts.take(page.u32(PAGE.slide));
    if (!page.length) continue;
    pages.push(record(O.Slide, NONE, [
      record(O.SlideAtom, bytes('u4 u4', page.u32(PAGE.id) || FIRST_ID + i, MASTER_ID)), ...sheetOf(slide, deck, slide.u16(SHEET.layout) === TITLE_SLIDE ? ON.titleSlide : ON.slide),
      ...(notes.length ? [record(O.Notes, NONE, sheetOf(notes, deck, ON.notes))] : []),
    ]));
  }
  const others = [DOCUMENT.handout, DOCUMENT.outline].map((at) => parts.take(document.u32(at))).map((page) => parts.part(parts.part(page.u32(PAGE.notes)).u32(SHEET.shapes)));
  if (others.some(({ length }) => length > 0)) warn({ message: 'What the masters of the handouts and of the outline show was not read' });
  if (parts.isCut) warn({ message: 'The end of the file is missing' });
  const [page, notes] = [document.rect(DOCUMENT.slide), document.rect(DOCUMENT.notes)];
  return record(O.Document, NONE, [
    record(O.DocumentAtom, bytes('i4 i4 i4 i4', ...[page, notes].flatMap(({ left, top, right, bottom }) => [right - left, bottom - top]))),
    record(O.Environment, NONE, [
      record(O.Styles, NONE, readStyles(parts.part(document.u32(DOCUMENT.styles)), deck.texts)), record(O.Pictures, NONE, deck.pictures.map((one) => one?.picture ?? record(O.Bitmap, NONE))),
      record(O.FontCollection, NONE, fonts.map(({ entry }) => entry)), record(O.Rulers, NONE, rulers),
    ]),
    record(O.List, NONE, pages, LISTS.slides),
    record(O.List, NONE, [record(O.MainMaster, NONE, [record(O.SlideAtom, bytes('u4 u4', MASTER_ID, 0)), ...sheetOf(parts.take(master.u32(PAGE.slide)), deck, ON.master)])], LISTS.masters),
    record(O.Notes, NONE, sheetOf(parts.take(master.u32(PAGE.notes)), deck, ON.notesMaster)),
  ]);
}
const FIRST_ID = 256, TITLE_SLIDE = 8;

interface Deck {
  readonly parts: Parts;
  readonly colors: readonly number[];                          // red, green and blue in one number
  readonly schemes: readonly Part[];
  readonly pictures: readonly (Picture | undefined)[];         // by number; there is none for 0
  readonly texts: Texts;
}

// ---- colors ----

const OF_SCHEME = 8, RGB = 0xfe, COLOR = 8, HEAD = 8;

// Tables are those of the Macintosh, whose parts of a color have two bytes each, behind a number.
const colorAt = (table: Part, at: number): number => (table.u16(at + 2) >> 8) | ((table.u16(at + 4) >> 8) << 8) | ((table.u16(at + 6) >> 8) << 16);

function readColors(parts: Parts, number: number): readonly number[] {
  const list = parts.part(number), table = parts.part(list.u32(TABLE_AT));
  return Array.from({ length: Math.min(list.u16(0), Math.floor((table.length - HEAD) / COLOR)) }, (_, i) => colorAt(table, HEAD + i * COLOR));
}
const TABLE_AT = 4;

// The first eight are those of the scheme.
function colorOf({ colors }: Deck, index: number): Uint8Array {
  const color = index < OF_SCHEME ? undefined : colors[index];
  return color === undefined ? bytes('u1 u1 u1 u1', 0, 0, 0, Math.min(index, OF_SCHEME - 1)) : bytes('u1 u1 u1 u1', color & 255, (color >> 8) & 255, color >> 16, RGB);
}

// They are the last there is in it.
const schemeOf = (scheme: Part): OldRecord => record(O.SchemeOf, NONE, [record(O.Scheme, concat([bytes('u4', OF_SCHEME), ...Array.from({ length: OF_SCHEME }, (_, i) => bytes('u4', colorAt(scheme, scheme.length - (OF_SCHEME - i) * COLOR)))]))]);

// ---- pictures ----

interface Picture { readonly picture: OldRecord; readonly object?: OldRecord }

const OBJECT = { program: 30, data: 20, name: 62, storage: 126, length: 146 } as const, IMAGE = { width: 14, height: 16, data: 18 } as const, FIELD = 32;

// Each has a part for itself, which for an embedded document names its program and its storage, and one for its picture.
function readPicture(parts: Parts, number: number): Picture | undefined {
  const entry = parts.part(number), image = parts.part(entry.u32(OBJECT.data)), { data } = parts.part(image.u32(IMAGE.data));
  if (!number || !data.length) return undefined;
  const type = sniff(data), isBitmap = data[0] === BITMAP_HEAD && !data[1];
  const picture = isBitmap ? record(O.Bitmap, NONE, [record(O.Dib, data)]) : record(O.Metafile, NONE, [record(O.Metafile, NONE, [
    record(O.MetafileAtom, bytes('u4 i4 i4 i4 i4', 0, 0, 0, image.i16(IMAGE.width), image.i16(IMAGE.height))), record(O.MetafileData, data)])]);
  if (type === undefined && !isBitmap) return undefined;
  const names = entry.length < OBJECT.length ? [] : [OBJECT.storage, OBJECT.name, OBJECT.program].map((at) => entry.data.subarray(at, Math.min(at + FIELD, entry.length))).map(untilZero);
  return { picture, ...(names[0]?.length && { object: record(O.Ole, NONE, names.map((name) => record(O.String, name))) }) };
}
const BITMAP_HEAD = 40;

// ---- pages ----

// What numbers of placeholders and the texts in them are, by the kind of page.
interface Kind { readonly places: Readonly<Record<number, number>>; readonly texts: Readonly<Record<number, number>> }
const TITLE = 1, BODY = 2, OTHER = 4;
const ON: Readonly<Record<'master' | 'slide' | 'titleSlide' | 'notes' | 'notesMaster', Kind>> = {
  master: { places: { 1: 1, 2: 2 }, texts: { [TITLE]: 0, [BODY]: 1 } }, slide: { places: { 1: 12, 2: 13, 3: 22 }, texts: { [TITLE]: 0, [BODY]: 1 } },
  titleSlide: { places: { 1: 15, 2: 16, 3: 22 }, texts: { [TITLE]: 6, [BODY]: 5 } },
  notes: { places: { 1: 19, 2: 14 }, texts: { [BODY]: 2 } }, notesMaster: { places: { 1: 4, 2: 5 }, texts: { [BODY]: 2 } },
};
const LAYOUTS = { titleSlide: 0, titleBody: 1, titleOnly: 7, twoColumns: 8, blank: 16 } as const, OBJECT_PLACE = 3, FOLLOW_AT = 16;

function layoutOf(places: ReadonlySet<number>, kind: Kind): number {
  if (kind === ON.titleSlide) return LAYOUTS.titleSlide;
  if (places.has(BODY) || places.has(OBJECT_PLACE)) return places.has(BODY) && places.has(OBJECT_PLACE) ? LAYOUTS.twoColumns : LAYOUTS.titleBody;
  return places.has(TITLE) ? LAYOUTS.titleOnly : LAYOUTS.blank;
}

// In PowerPoint 4 each shape says which placeholder it is, in PowerPoint 3 the page has the numbers of the two shapes that are one.
const placeOf = (sheet: Part, shapes: Part, i: number, version: number): number =>
  (version > 3 ? shapes.bits(i * SHAPE, 4, 12, 3) : i === sheet.u16(SHEET.title) ? TITLE : i === sheet.u16(SHEET.body) ? BODY : 0);

function sheetOf(sheet: Part, deck: Deck, kind: Kind): OldRecord[] {
  const shapes = deck.parts.take(sheet.u32(SHEET.shapes)), places = new Set(Array.from({ length: Math.floor(shapes.length / SHAPE) }, (_, i) => placeOf(sheet, shapes, i, deck.parts.version)));
  const layout = layoutOf(places, kind), scheme = deck.schemes[sheet.u16(SHEET.scheme)];
  const follows = [0, 1].map((bit) => sheet.bits(SHEET.follows, 2, bit, 1)) as [number, number];
  return [
    record(O.PageAtom, concat([new Uint8Array(FOLLOW_AT), bytes('u1 u1', ...follows)])),
    ...(kind === ON.slide || kind === ON.titleSlide ? [record(O.LayoutAtom, concat([bytes('u4', layout), new Uint8Array(8).map((_, i) => [...places].filter(Boolean).sort().map((place) => kind.places[place] ?? 0)[i] ?? 0)]))] : []),
    ...(scheme?.length ? [schemeOf(scheme)] : []), record(O.Shape, NONE, [record(O.ShapeAtom, atom(RECTANGLE, 0, { left: 0, top: 0, right: 0, bottom: 0 })), record(O.Look, look({ color: colorOf(deck, 0), fill: FILLED }))]),
    record(O.Shapes, NONE, shapesOf(sheet, shapes, deck, kind)),
  ];
}

// ---- shapes ----

// In the first four bytes of a shape, by version: where the bits begin that say something, and how many there are. PowerPoint 3
// has a half byte for each; which one is for shadows is not known.
type Bits = readonly [first: number, count: number];
const BITS: Readonly<Record<3 | 4, Readonly<Record<'type' | 'fill' | 'dash' | 'shadow', Bits>>>> = {
  4: { type: [0, 3], fill: [3, 3], dash: [6, 4], shadow: [10, 2] }, 3: { type: [0, 4], fill: [4, 4], dash: [8, 4], shadow: [0, 0] },
};
const SHAPE = 32, EXTRA = 26, TYPE = { line: 0, shape: 1, freeform: 2, arc: 3, group: 4 } as const, RECTANGLE = -3;
const FILL = { none: 0, solid: 1, behind: 2, pattern: 3, shade: 4 } as const, FILLED = 1, DEEPEST = 30;
// The same by their numbers in PowerPoint 95. Dashes begin with two kinds of dots; shades with horizontal bands, as the
// pictures show that PowerPoint 4 itself stored of its slides.
const FILLS: Readonly<Record<number, number>> = { [FILL.solid]: 1, [FILL.behind]: 2, [FILL.pattern]: 4, [FILL.shade]: 5 };
const DASHES: Readonly<Record<number, number>> = { 3: 5, 4: 2, 5: 1, 6: 3 }, SHADES: Readonly<Record<number, number>> = { 1: 2, 2: 1 };
const SHADOW = 48;                         // master units, what the menu gives

const atom = (type: number, adjust: number, { left, top, right, bottom }: Rect): Uint8Array => bytes('i4 u2 u2 u4 i4 i4 i4 i4', type, adjust, 0, 0, left, top, right, bottom);

interface Looks {
  readonly line?: { readonly dash: number; readonly style: number; readonly color: Uint8Array };
  readonly fill?: number;
  readonly color?: Uint8Array;
  readonly other?: Uint8Array;
  readonly first?: number;
  readonly second?: number;
  readonly shade?: number;
  readonly shadow?: { readonly kind: number; readonly color: Uint8Array; readonly x: number; readonly y: number };
  readonly angle?: number;
}
const NO_COLOR = new Uint8Array(4);
const look = ({ line, fill = 0, color = NO_COLOR, other = NO_COLOR, first = 0, second = 0, shade = 0, shadow, angle = 0 }: Looks): Uint8Array => concat([
  bytes('u1 u1 u1 u1', line ? 0 : 1, line?.dash ?? 0, 0, line?.style ?? 0), line?.color ?? NO_COLOR, bytes('u4', 0), bytes('u1 u1 u1 u1 u1 u1 i1 u1', fill ? 0 : 1, fill, 0, 0, first, second, shade, 0), color, other,
  bytes('u1 u1', shadow ? 0 : 1, shadow?.kind ?? 0), shadow?.color ?? NO_COLOR, bytes('u2 i4 i4 u4 i4 i4', 0, shadow?.x ?? 0, shadow?.y ?? 0, 0, angle, 0),
]);

// The shapes of groups are in the same list, behind those that are in none, and a group says which are its own. What does not
// fit into a shape's 32 bytes is in parts for the page, one after the other in the order of the shapes: the points of
// freeforms, more about shades and shadows, and the texts.
function shapesOf(sheet: Part, shapes: Part, deck: Deck, kind: Kind): OldRecord[] {
  const { parts } = deck, known = BITS[parts.version > 3 ? 4 : 3], count = Math.floor(shapes.length / SHAPE), texts = parts.take(sheet.u32(SHEET.texts)), points = parts.take(sheet.u32(SHEET.points)), extras = parts.take(sheet.u32(SHEET.extras));
  const places = { points: 0, extra: 0, text: FIRST_TEXT };
  const made = Array.from({ length: count }, (_, i): OldRecord | undefined => {
    const at = i * SHAPE, bits = (first: number, length: number): number => shapes.bits(at, 4, first, length), type = bits(...known.type), place = placeOf(sheet, shapes, i, parts.version), rect = shapes.rect(at + 4);
    const [pattern, fore, back, style, , stroke, , shade] = Array.from({ length: 8 }, (_, k) => shapes.u8(at + 12 + k)) as [number, number, number, number, number, number, number, number];
    const extra = parts.version > 3 && bits(18, 1) ? extras.from(EXTRA * places.extra++, EXTRA) : undefined, fill = bits(...known.fill), dash = bits(...known.dash), shadow = bits(...known.shadow), isShade = fill === FILL.shade;
    const number = shapes.i16(at + 24), turns = type === TYPE.shape && number > 0 ? (number >> 12) & 3 : 0, [x, y] = extra?.point(16) ?? [SHADOW, SHADOW];
    const looks = record(O.Look, look({
      ...(dash && { line: { dash: DASHES[dash] ?? 0, style: Math.max(0, style - 1), color: colorOf(deck, stroke) } }), fill: FILLS[fill] ?? 0, color: colorOf(deck, fore), other: colorOf(deck, back),
      // In seven steps to white, or to black if it is below zero, which is the other way round later.
      // The numbers of patterns are one higher than later: LibreOffice shows bricks for 21.
      ...(isShade ? { first: SHADES[pattern >> 4] ?? pattern >> 4, second: pattern & 15, shade: Math.max(-STEPS, Math.min(STEPS, -(extra?.i16(10) ?? 0))) } : { first: fill === FILL.pattern ? pattern - 1 : pattern }),
      ...(shadow && { shadow: { kind: shadow, color: colorOf(deck, shade), x, y } }), angle: turns * QUARTER,
    }));
    let text: OldRecord | undefined;
    if (bits(16, 1)) {
      const isOwn = place === TITLE || place === BODY, from = isOwn && kind.texts[place] !== undefined ? texts.u32((place - 1) * 4) : places.text < texts.u32(OTHERS_END) ? places.text : 0, read = from ? textAt(texts, from, kind.texts[place] ?? OTHER, deck.texts) : undefined;
      if (from === places.text) places.text = read?.end ?? texts.length;
      text = read?.text;
    }
    const picture = bits(17, 1) ? shapes.u16(at + 28) : 0, more = [
      looks, ...(text ? [text] : []), ...(kind.places[place] ? [record(O.Placeholder, bytes('u4 i4', kind.places[place]!, place - 1))] : []),
      ...(picture ? [record(O.ObjectOf, NONE, [record(O.Number, NONE, [record(O.PictureNumber, bytes('u4', picture))]), ...(deck.pictures[picture]?.object ? [deck.pictures[picture].object] : [])])] : []),
    ];
    switch (type) {
      case TYPE.line: return record(O.Line, NONE, [record(O.LineAtom, bytes('i4 i4 i4 i4', rect.left, rect.top, rect.right, rect.bottom)), record(O.Arrowheads, bytes('u1 u1', bits(19, 1), bits(20, 1))), ...more]);
      case TYPE.shape: return record(O.Shape, NONE, [record(O.ShapeAtom, atom(number, shapes.u16(at + 26), turns & 1 ? onItsSide(rect) : rect)), ...more]);
      case TYPE.arc: return record(O.Arc, NONE, [record(O.ArcAtom, bytes('i4 i4 i4 i4 i4 i4 i4', rect.left, rect.top, rect.right, rect.bottom, number, shapes.i16(at + 26), 0)), ...more]);
      case TYPE.freeform: {
        const from = places.points + POINTS_HEAD, length = Math.min(points.u32(places.points), Math.max(0, Math.floor((points.length - from) / 4)));
        places.points = from + length * 4;
        return record(O.Freeform, NONE, [record(O.Points, concat([bytes('u2', length), ...Array.from({ length }, (_, k) => bytes('i4 i4', ...points.point(from + k * 4)))])), ...more]);
      }
      default: return undefined;
    }
  });
  const used = new Set<number>(), range = (from: number, to: number, depth: number): OldRecord[] => {
    const found: OldRecord[] = [];
    for (let i = from; i < Math.min(to, count); i++) {
      if (used.has(i)) continue;
      used.add(i);
      const first = shapes.u32(i * SHAPE + 24), one = made[i];
      if (one) found.push(one);
      else if (shapes.bits(i * SHAPE, 4, ...known.type) === TYPE.group && first > i && depth < DEEPEST) found.push(record(O.Group, NONE, [record(O.Shapes, NONE, range(first, shapes.u32(i * SHAPE + 28) + 1, depth + 1))]));
    }
    return found;
  };
  return [...range(0, sheet.u16(SHEET.onTop), 0), ...range(0, count, 0)];
}

// The rectangle is where the shape is seen. Later it is where the shape would be if it was not turned.
function onItsSide({ left, top, right, bottom }: Rect): Rect {
  const [x, y, width, height] = [(left + right) / 2, (top + bottom) / 2, right - left, bottom - top];
  return { left: x - height / 2, right: x + height / 2, top: y - width / 2, bottom: y + width / 2 };
}
const QUARTER = 90 * 16, STEPS = 7, POINTS_HEAD = 12, FIRST_TEXT = 14, OTHERS_END = 10;
