// Writes drawings: pictures in the lines go into the Data stream one by one, all others into a drawing for the main text
// and one for the headers, with their places beside them ([MS-DOC] 2.9.190 PICF, 2.9.253 Spa, 2.9.104 FTXBXS).
import { paintAnyChart } from '../../core/chart/paint/complete.ts';
import type { ColorContext } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { Reader } from '../../core/image/reader.ts';
import type { Media } from '../../core/document/document.ts';
import { isCfb, readCfb, writeCfb, type CfbSource } from '../../core/package/cfb.ts';
import { PACKAGE, PACKAGES } from '../../core/package/embedded.ts';
import { sizeOf } from '../../core/drawing/edit/media.ts';
import { isSideways } from '../../core/drawing/geometry/transform.ts';
import type { Drawing, Fill, Frame, Shape } from '../../core/drawing/model.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { ArtNumbers, ArtPictureStore, CLIENT_ANCHOR, CLIENT_DATA, CLIENT_TEXT, fillOf, writeDrawings, writeGroupContainer, writeSingle, withoutTheme, writtenFonts, type ArtProps, type ArtWriteHost, type WrittenDrawing } from '../../core/ole/art/index.ts';
import { linkProps } from '../../core/ole/art/links.ts';
import { bytes, writeRecord } from '../../core/ole/records.ts';
import type { RichText } from '../../core/text/text.ts';
import type { InlineDrawing, WordDocument } from '../model.ts';
import { withLetters } from '../resolve/index.ts';
import { writeRule } from '../rule.ts';
import { Bytes } from './bytes.ts';
import { ACROSS, AT_X, AT_Y, DOWN, lineOf, polygonOf, SIDES, SIZES_X, SIZES_Y, TO_X, TO_Y, WRAPS } from './drawings.ts';
import type { Story } from './fib.ts';
import { writePlc } from './plc.ts';
import { readBorder80, writeBorder80 } from './values.ts';
import { asOlder, besideShape, isWordArt, lessInsets, withStyleColor } from './write-newer.ts';
import type { DrawingsWriter, Place, TextWriter } from './write-text.ts';

const HEADER = 68, DRAWN = 0x64, WHOLE = 1000, TWIPS = 20, EMU = 12700, LARGEST = 0x7fff, NONE = 0xffffffff, AT_CHARACTER = 3, THIN = 0.75;

interface Placed {
  readonly at: number;
  readonly drawing: InlineDrawing;
}
type Flow = Map<number, Shape>;
interface Part {
  readonly name: 'main' | 'headers';
  readonly boxes: 'textBoxes' | 'headerTextBoxes';
  readonly placed: Placed[];
  readonly texts: { readonly start: number; readonly of: Drawing }[];
  readonly flows: Map<string, Flow>; // the main text and headers have independent text box stories
}

export interface WrittenDrawings {
  readonly group?: Uint8Array;             // the drawings themselves
  readonly pictures: Uint8Array;           // for where `picturesAt` said
  readonly places: readonly (Uint8Array | undefined)[];      // of the main text and of the headers
  readonly boxes: readonly (Uint8Array | undefined)[];       // the texts in shapes
  readonly breaks: readonly (Uint8Array | undefined)[];
}

export class DrawingWriter implements DrawingsWriter {
  readonly objects = new Map<string, CfbSource>();
  writer: TextWriter | undefined;          // of the text in shapes; the two need each other
  readonly #document: WordDocument;
  readonly #colors: ColorContext;
  readonly #environment: DrawingEnvironment;
  readonly #isLocked: boolean;             // the file gets a password
  readonly #pictures: ArtPictureStore;
  readonly #parts: readonly Part[] = [
    { name: 'main', boxes: 'textBoxes', placed: [], texts: [], flows: new Map() }, { name: 'headers', boxes: 'headerTextBoxes', placed: [], texts: [], flows: new Map() },
  ];
  readonly #texts = new Map<Drawing, number>(); // lTxid: which text a shape has (high word) and which part of it (low word)
  readonly #shapeNumbers = new Map<Drawing, number>(); // Word often gives every child in a group the same source id
  readonly #flowOf = new Map<Drawing, Flow>(); // two can have the same id, if a box was copied
  readonly #newer = new Map<Drawing, Drawing>(); // what shapes were drawn for
  readonly #ids = new Set<string>();
  #inline = 0;

  constructor(document: WordDocument, colors: ColorContext, isLocked: boolean) {
    const { media, theme } = document;
    this.#isLocked = isLocked;
    this.#document = document;
    this.#colors = colors;
    this.#environment = { fonts: writtenFonts, theme, colors, images: (id) => sizeOf(entryOf(media, id)), chart: paintAnyChart };
    this.#pictures = this.#store();
  }

  readonly #plain = (drawing: Drawing): Drawing => withoutTheme(drawing, this.#document.theme, this.#colors);

  #store(): ArtPictureStore {
    return new ArtPictureStore(this.#document.media, (type) => this.writer?.context.lost(`Pictures of the type ${type}`));
  }

  // Where in the Data stream a picture is. Other drawings are not possible in a line.
  inline({ drawing, rule }: InlineDrawing): number | undefined {
    if (rule) {
      const { width = 0, height = 1.5 } = drawing.frame ?? {}, frame = { x: 0, y: 0, width: width || this.writer!.room * (rule.percent ?? 1), height };
      return this.#picture({ ...drawing, frame } as Drawing, frame, writeRule(drawing, rule));
    }
    const picture = asPicture(drawing);
    if (picture.type !== 'picture' || !(picture.image.media || picture.image.url) || !picture.frame) return undefined;
    const { line } = picture, border = line?.fill?.type === 'solid' ? writeBorder80({ style: (line.dash ?? 'solid') === 'solid' ? 'single' : 'dashed', width: line.width ?? THIN, color: line.fill.color }, this.writer!.context) : undefined;
    const isExact = !line || line.fill?.type === 'none' || (border !== undefined && equal(line, lineOf(readBorder80(new Reader(Uint8Array.from(border))))));
    const beside = besideShape(drawing, this.#document.media, () => undefined, isExact, this.#plain);
    return this.#picture(picture, picture.frame, { ...(beside && { metroBlob: beside }), ...(border && { fLine: false }) }, border);
  }

  // What keeps the room for a shape that floats where it stands in the line: a picture without anything in it.
  room({ drawing: { id, frame } }: InlineDrawing): number | undefined {
    return frame && this.#picture({ type: 'picture', id, frame, image: { type: 'image' } }, frame, { cropFromTop: -1, cropFromBottom: 1, fPseudoInline: true });
  }

  #picture(picture: Drawing, frame: Frame, props: ArtProps, border: readonly number[] = [0, 0, 0, 0]): number {
    const host: ArtWriteHost = {
      pictures: this.#store(), numbers: new ArtNumbers(), colors: this.#colors, theme: this.#document.theme, props: () => props, records: () => [writeRecord(CLIENT_ANCHOR, bytes('u4', 0x80000000))],
    };
    const shape = writeSingle(picture, host, 1025 + this.#inline++), to = this.writer!.data, at = to.length;
    const size = [frame.width, frame.height].map((length) => Math.min(LARGEST, Math.round(length * TWIPS))) as [number, number];
    to.u32(HEADER + shape.length).u16(HEADER, DRAWN, 0, 0, 0).zeros(14).u16(...size, WHOLE, WHOLE).zeros(10).u8(...border, ...border, ...border, ...border).zeros(6).bytes(shape).align(4);
    return at;
  }

  object(drawing: Drawing): { readonly number: number; readonly program: string } | undefined {
    if (drawing.type !== 'object' || !drawing.data || !drawing.frame) return undefined;
    const { program = 'Package', icon } = drawing, media = entryOf(this.#document.media, drawing.data), storage = media && storageOf(media, program);
    if (!storage) return undefined;
    const number = FIRST_OBJECT + this.objects.size, entries = new Map(storage.entries), object = { ...storage, entries };
    if (!entries.has(OBJECT_INFO)) entries.set(OBJECT_INFO, new Bytes().u16(icon ? ICON : 0, METAFILE, 0).take());
    if (this.#isLocked) return { number: putObject(this.writer!.data, writeCfb(object)), program };
    this.objects.set(`_${number}`, object);
    return { number, program };
  }

  canFloat({ drawing }: InlineDrawing, story: Story): boolean { return drawing.frame !== undefined && this.#parts.some(({ name }) => name === story); }
  texts(drawing: Drawing): RichText[] {
    const older = drawing.type === 'chart' ? drawing : asOlder(drawing, this.#environment, this.#document.media, this.writer!.context.lost);
    return older.type === 'group' ? older.children.flatMap((child) => this.texts(child)) : older.type === 'shape' && older.text ? [older.text] : [];
  }
  floating(given: InlineDrawing, { story, at }: Place): void {
    const inline = lessInsets(given), part = this.#parts.find(({ name }) => name === story)!, { id } = inline.drawing;
    // A header may be that of several sections, and is written for each of them.
    const own = this.#ids.has(id) ? { ...inline.drawing, id: `${id} ${this.#ids.size}` } : inline.drawing;
    const older = asOlder(withLetters(this.#document, own), this.#environment, this.#document.media, this.writer!.context.lost), drawing = this.#write(part, older);
    this.#ids.add(drawing.id);
    if (older !== own) this.#newer.set(drawing, own);
    part.placed.push({ at, drawing: { ...inline, drawing } });
  }
  #write(part: Part, drawing: Drawing): Drawing {
    if (drawing.type === 'group') {
      const { children } = drawing, written = children.map((child) => this.#write(part, child));
      return written.some((child, i) => child !== children[i]) ? { ...drawing, children: written } : drawing;
    }
    // Even the very same shape used twice in a group gets a text record for each occurrence.
    if (this.#texts.has(drawing) || this.#flowOf.has(drawing)) drawing = { ...drawing };
    if (drawing.type === 'object' && drawing.data) this.#text(part, drawing, embedded(drawing));
    if (drawing.type !== 'shape') return drawing;
    const { textFlow: flow } = drawing;
    if (flow && flow.part >= 0) {
      const known = part.flows.get(flow.id), shapes = known && !known.has(flow.part) ? known : new Map<number, Shape>();
      shapes.set(flow.part, drawing);
      part.flows.set(flow.id, shapes);
      this.#flowOf.set(drawing, shapes);
    }
    const text = !flow?.part && !isWordArt(drawing) && withStyleColor(drawing, this.#document);
    if (text) this.#text(part, drawing, text);
    return drawing;
  }
  #text(part: Part, of: Drawing, text: RichText): void {
    part.texts.push({ start: this.writer!.stories[part.boxes].length, of });
    this.#texts.set(of, part.texts.length * 0x10000);
    this.writer!.write(part.boxes, text);
    this.writer!.guard(part.boxes);
  }

  finish(picturesAt: number, background?: Fill): WrittenDrawings {
    if (!background && this.#parts.every(({ placed }) => !placed.length)) return { pictures: new Uint8Array(), places: [], boxes: [], breaks: [] };
    const drawn = new Bytes(), places: (Uint8Array | undefined)[] = [], boxes: (Uint8Array | undefined)[] = [], breaks: (Uint8Array | undefined)[] = [];
    const numbers = new ArtNumbers();
    this.#parts.forEach((part, index) => {
      const { placed, texts, name } = part, { container, ids } = this.#draw(part, numbers, index === 0 ? background : undefined);
      drawn.u8(index).bytes(container);
      const idOf = (shape: Drawing): number => this.#shapeNumbers.get(shape) ?? ids.get(shape.id) ?? 0, story = this.writer!.stories[name];
      if (placed.length) places[index] = writePlc([...placed.map(({ at }) => at), story.length], placed.map(({ drawing }) => spa(drawing, idOf(drawing.drawing), index === 1)));
      if (!texts.length) return;
      const { length } = this.writer!.stories[part.boxes], positions = [...texts.map(({ start }) => start), length - 1, length];
      boxes[index] = writePlc(positions, [
        ...texts.map(({ of }) => new Bytes().u32(this.#flowOf.get(of)?.size ?? 1, 0).u16(0).u32(NONE, idOf(of), 0).take()), new Bytes().u32(0, 0).u16(1).u32(NONE, 0, 0).take(),
      ]);
      breaks[index] = writePlc(positions, [...texts.map((_, i) => new Bytes().u16(i, 0, 0).take()), new Bytes().u16(0xffff, 0, 0).take()]);
    });
    const { container, pictures } = writeGroupContainer({ numbers, pictures: this.#pictures }, { picturesAt });
    return { group: new Bytes().bytes(container).bytes(drawn.take()).take(), pictures: pictures ?? new Uint8Array(), places, boxes, breaks };
  }

  #draw({ placed, texts }: Part, numbers: ArtNumbers, background?: Fill): WrittenDrawing {
    // What is later in here is on top, wherever in the text it is anchored.
    const upwards = placed.map(({ drawing }) => drawing).sort((a, b) => (a.anchor?.z ?? 0) - (b.anchor?.z ?? 0)).map(({ drawing }) => drawing);
    const following = this.#following(texts, numbers, upwards);
    const anchors = new Map(placed.map(({ drawing }, index) => [drawing.drawing, { drawing, index }])), host: ArtWriteHost = {
      pictures: this.#pictures, numbers, colors: this.#colors, theme: this.#document.theme, replace: asPicture,
      records: (drawing, _, isChild, id) => {
        const text = this.#texts.get(drawing);
        if (!isChild || text !== undefined) this.#shapeNumbers.set(drawing, id);
        return [
          ...(isChild ? [] : [writeRecord(CLIENT_ANCHOR, bytes('u4', anchors.get(drawing)?.index ?? 0))]), writeRecord(CLIENT_DATA, bytes('u4', 1)),
          ...(text === undefined ? [] : [writeRecord(CLIENT_TEXT, bytes('u4', text))]),
        ];
      },
      props: (drawing) => {
        const text = this.#texts.get(drawing), own = anchors.get(drawing)?.drawing, next = following.get(drawing);
        const beside = own && besideShape(this.#newer.get(drawing) ?? drawing, this.#document.media, (shape) => this.#texts.get(shape), true, this.#plain);
        return { ...linkProps(drawing), ...(text !== undefined && { lTxid: text }), ...(next && { hspNext: next }), ...(own && anchorProps(own)), ...(beside && { metroBlob: beside }) };
      },
    };
    return writeDrawings(upwards, host, background && fillOf(background, host));
  }

  // Recover the order even if shapes were deleted or moved. Word counts the boxes consecutively from zero.
  #following(texts: Part['texts'], numbers: ArtNumbers, drawings: readonly Drawing[]): ReadonlyMap<Drawing, number> {
    const following = new Map<Drawing, number>();
    let ids: ReadonlyMap<Drawing, number> | undefined;
    for (const { of } of texts) {
      const flow = this.#flowOf.get(of);
      if (!flow || flow.size < 2) continue;
      ids ??= numbers.upcoming(drawings);
      let previous = of, text = this.#texts.get(of)!;
      for (const [part, next] of [...flow].sort(([a], [b]) => a - b)) {
        if (!part) continue;
        following.set(previous, ids.get(next)!);
        this.#texts.set(next, ++text);
        previous = next;
      }
    }
    return following;
  }
}

// ---- embedded documents ----

// One with a place of its own is a picture there, whose text is the field with the document.
const embedded = (drawing: Drawing): RichText => ({ blocks: [{ type: 'paragraph', props: {}, content: [{ embed: { type: 'drawing', drawing } as InlineDrawing, props: {} }] }] });

const FIRST_OBJECT = 1000000001, OBJECT_INFO = '\x03ObjInfo', ICON = 0x40, METAFILE = 3;
function storageOf({ type, data }: Media, program: string): CfbSource | undefined {
  if (isCfb(data)) {
    try {
      return readCfb(data);
    } catch {
      return undefined; // damaged: the picture is what remains
    }
  }
  // Those of Office since 2007 are packages, which are in a stream of a storage with the class of the program.
  const [, , clsid] = PACKAGES.find(([name]) => program.startsWith(name)) ?? PACKAGES.find(([, known]) => known === type) ?? [];
  return clsid === undefined && type !== PACKAGE ? undefined : { clsid, entries: [['Package', data]] };
}

// Objects, and what is newer than the format, show their picture.
function asPicture(drawing: Drawing): Drawing {
  if (drawing.type === 'picture' || drawing.type === 'shape' || drawing.type === 'group') return drawing;
  const { id, name, frame } = drawing, image = ('image' in drawing && drawing.image) || { type: 'image' };
  return { type: 'picture', id, ...(name !== undefined && { name }), ...(frame && { frame }), image };
}

// ---- where they are ----

const numberOf = (list: readonly (string | undefined)[], word: string | undefined): number => Math.max(0, list.indexOf(word));

function spa({ drawing, anchor }: InlineDrawing, id: number, isHeader: boolean): Uint8Array {
  const { width = 0, height = 0, rotation } = drawing.frame ?? {}, left = anchor?.x.offset ?? 0, top = anchor?.y.offset ?? 0;
  // The box of a shape that lies on its side is that of the shape before it was turned, laid on its side as well.
  const over = isSideways(rotation) ? (width - height) / 2 : 0, box = [left + over, top - over, left + width - over, top + height + over];
  // The margins at the sides are only known to newer versions, as the character and the line.
  const place = (known: readonly string[], to = 'column'): number => (known.includes(to) ? known.indexOf(to) : to.endsWith('Margin') ? 1 : 2);
  const across = place(ACROSS, anchor?.x.relativeTo), down = place(DOWN, anchor?.y.relativeTo);
  const bits = (isHeader ? 1 : 0) | (across << 1) | (down << 3) | ((anchor ? WRAPS.lastIndexOf(anchor.wrap) : 3) << 5)
    | (numberOf(SIDES, anchor?.wrapSide ?? 'both') << 9) | (anchor?.behind ? 0x4000 : 0) | (anchor?.locked ? 0x8000 : 0);
  return new Bytes().u32(id, ...box.map((length) => Math.round(length * TWIPS))).u16(bits).u32(0).take();
}

// FOBJH (2.9.94): storages are never encrypted, so in a file with a password an object is a file in the Data stream.
function putObject(to: Bytes, file: Uint8Array): number {
  const at = to.length;
  to.u16(8, 0).u32(8 + file.length).bytes(file).align(4);
  return at;
}

const NO_MARGIN = { top: 0, right: 0, bottom: 0, left: 0 };       // to be said: what is not is an eighth of an inch at the sides
function anchorProps({ anchor, margin = NO_MARGIN }: InlineDrawing): ArtProps {
  if (!anchor) return { posh: 0, posrelh: AT_CHARACTER, posv: 0, posrelv: AT_CHARACTER, fPseudoInline: true, fAllowOverlap: true };
  const { x, y, wrapPolygon, overlap, inCell, behind, width, height } = anchor;
  const { top, right, bottom, left } = margin, emu = (points: number): number => Math.round(points * EMU);
  return {
    posh: numberOf(AT_X, x.align), posrelh: numberOf(TO_X, x.relativeTo), posv: numberOf(AT_Y, y.align), posrelv: numberOf(TO_Y, y.relativeTo),
    ...(x.percent !== undefined && { pctHorizPos: Math.round(x.percent * WHOLE) }), ...(y.percent !== undefined && { pctVertPos: Math.round(y.percent * WHOLE) }),
    ...(width && { pctHoriz: Math.round(width.percent * WHOLE), sizerelh: numberOf(SIZES_X, width.relativeTo) }),
    ...(height && { pctVert: Math.round(height.percent * WHOLE), sizerelv: numberOf(SIZES_Y, height.relativeTo) }),
    dxWrapDistLeft: emu(left), dyWrapDistTop: emu(top), dxWrapDistRight: emu(right), dyWrapDistBottom: emu(bottom),
    ...(wrapPolygon && { pWrapPolygonVertices: polygonOf(wrapPolygon) }), fBehindDocument: behind ?? false, fAllowOverlap: overlap ?? true, fLayoutInCell: inCell ?? true,
  };
}
