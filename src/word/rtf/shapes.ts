// Shapes: {\shp}, whose properties are those of the binary drawings under the same names, and {\do}, which is what there was
// before Word 97. Both become the shapes that core/ole/art knows, and it makes drawings of them.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { Drawing, ObjectFrame } from '../../core/drawing/model.ts';
import { artArray, kindOf, readColor, readDrawings, readLook, type ArtHost, type ArtProps, type ArtRect, type ArtShape } from '../../core/ole/art/index.ts';
import { bytes } from '../../core/ole/records.ts';
import { anchorOf, marginOf } from '../doc/drawings.ts';
import type { InlineDrawing } from '../model.ts';
import type { Mutable } from './codec.ts';
import { capture, captureData, type Destination } from './destination.ts';
import { colorTable } from './header.ts';
import type { Reader } from './reader.ts';
import { newStory } from './text.ts';

// ---- properties ----

// As the file has them: text, the number of a picture or color, a link, or data.
export type ShapeProperties = Record<string, string | number | Hyperlink | Uint8Array>;
const THEMED = 0x01000000;                 // a color by its number in a list of our own

// {\sp{\sn fillColor}{\sv 255}{\*\hsv\caccentone\ctint255\cshade255}}
export function shapeProperty(reader: Reader, props: ShapeProperties): Destination {
  let name = '', value: string | undefined, special: ShapeProperties[string] | undefined, theme: number | undefined;
  return {
    word(word) {
      switch (word) {
        case 'sn': reader.enter(capture((text) => { name = text.trim(); })); break;
        case 'sv': {
          const outer = reader.takePicture;
          reader.takePicture = (media) => { special = reader.pictures.number(media); };
          reader.enter({
            ...capture((text) => { value = text; reader.takePicture = outer; }),
            word: (inner) => {
              if (inner === 'hl') reader.enter(shapeLink(reader, (link) => { special = link; }));
              else if (inner === 'svb') reader.enter(captureData((data) => { special = data; }));
              else return false;
              return true;
            },
          });
          break;
        }
        case 'hsv': {
          const colors = colorTable(reader, (color) => { theme = reader.themeColors.push(color) - 1; });
          reader.enter({ ...colors, close: () => colors.text!(';') });
          break;
        }
        default: return false;
      }
      return true;
    },
    close() {
      if (name) setEntry(props, name, theme !== undefined && reader.theme ? THEMED + theme : special ?? value ?? '');
    },
  };
}

function shapeLink(reader: Reader, done: (link: Hyperlink) => void): Destination {
  const link: Mutable<Hyperlink> = {}, parts = { hlsrc: 'url', hlloc: 'anchor', hlfr: undefined } as const;
  return {
    word(word) {
      if (!(Object.hasOwn(parts, word))) return false;
      const key = parts[word as keyof typeof parts];
      reader.enter(capture((text) => { if (key && text) link[key] = text; }));
      return true;
    },
    close: () => { if (link.url !== undefined || link.anchor !== undefined) done(link); },
  };
}

// What a click on a shape or a picture opens.
export function linkOn({ pihlShape: link, wzTooltip: tooltip }: ShapeProperties): Hyperlink | undefined {
  return typeof link === 'object' && !(link instanceof Uint8Array) ? { ...link, ...(tooltip && { tooltip: String(tooltip) }) } : undefined;
}

const ALIASES: Readonly<Record<string, string>> = {
  pVerticies: 'pVertices', fLockVerticies: 'fLockVertices', pictureGray: 'fPictureGray', pictureBiLevel: 'fPictureBiLevel', pictureActive: 'fPictureActive', wzEquationXML: 'equationXML',
  ShadowOriginY: 'shadowOriginY',
};
const FIXED = 65536;

// {\sv 8;4;(0,0);(100,0);(100,100);(0,100)}: the size of an element, how many there are, and their numbers.
function arrayOf(text: string): ArtProps['pVertices'] {
  const numbers = text.match(/-?\d+/g)?.map(Number) ?? [], [size = 0, , ...values] = numbers, each = values.length / Math.max(1, (text.match(/\(|\{/g) ?? []).length || values.length);
  if (![2, 4, 8, 12, 16, 36].includes(size) || !values.length) return undefined;
  const width = size / each, layout = width === 2 ? 'i2' : 'i4', items: Uint8Array[] = [];
  for (let i = 0; i + each <= values.length; i += each) items.push(bytes(layout, ...values.slice(i, i + each)));
  return items.every((item) => item.length === size) ? artArray(size, items) : undefined;
}

export function propertiesOf(props: ShapeProperties): { readonly type: number; readonly flags: ArtShape['flags']; readonly art: ArtProps } {
  const art: Record<string, unknown> = {}, flags = new Set<ArtShape['flags'] extends ReadonlySet<infer F> ? F : never>();
  for (const [given, value] of Object.entries(props)) {
    const name = entryOf(ALIASES, given) ?? given, kind = kindOf(name), number = Number(value);
    if (kind === 'bytes') setEntry(art, name, value instanceof Uint8Array ? value : undefined);
    else if (typeof value === 'object' || kind === undefined) continue;
    else if (kind === 'flag') setEntry(art, name, number !== 0);
    else if (kind === 'text') setEntry(art, name, String(value));
    else if (kind === 'array') setEntry(art, name, typeof value === 'string' ? arrayOf(value) : undefined);
    else if (kind === 'blip') setEntry(art, name, typeof value === 'number' ? value : undefined);
    else if (value !== '' && Number.isFinite(number)) setEntry(art, name, kind === 'fixed' ? number / FIXED : kind === 'uint' ? number >>> 0 : number);
    if (entryOf(art, name) === undefined) delete art[name];
  }
  const isOn = (...names: string[]): boolean => names.some((name) => Number(entryOf(props, name) ?? 0) !== 0);
  if (isOn('fFlipH', 'fRelFlipH')) flags.add('flipH');
  if (isOn('fFlipV', 'fRelFlipV')) flags.add('flipV');
  if (art['relRotation'] !== undefined) art['rotation'] ??= art['relRotation'];
  return { type: Number(props['shapeType'] ?? 1) || 0, flags, art: art as ArtProps };
}

export const hostOf = (reader: Reader): Omit<ArtHost, 'box'> => ({ pictures: reader.pictures, scheme: (index) => reader.themeColors[index], id: () => reader.nextDrawing() });

// ---- shapes ----

const HORIZONTAL = { shpbxmargin: 0, shpbxpage: 1, shpbxcolumn: 2 } as const, VERTICAL = { shpbymargin: 0, shpbypage: 1, shpbypara: 2 } as const;
const EDGES = { shpleft: 'left', shptop: 'top', shpright: 'right', shpbottom: 'bottom' } as const;

export interface RawShape {
  readonly props: ShapeProperties;
  readonly rect: Record<'left' | 'top' | 'right' | 'bottom', number>; // in twips
  readonly children?: RawShape[];
  readonly depth: number;                  // how many groups it is in
  id: number;
  z?: number;
  across: number;                          // from what it is measured
  down: number;
  ignoresAcross: boolean;
  ignoresDown: boolean;
  wrap: number;
  side: number;
  behind: boolean;
  locked: boolean;
  text?: RichText;
}
const DEEPEST = 60;                        // groups within groups, beyond which a file is not meant to be read
const newShape = (isGroup: boolean, depth: number): RawShape => ({
  props: {}, depth, rect: { left: 0, top: 0, right: 0, bottom: 0 }, ...(isGroup && { children: [] }), id: 0, across: 2, down: 2, ignoresAcross: false, ignoresDown: false, wrap: 3, side: 0, behind: false,
  locked: false,
});

export function shapeGroup(reader: Reader, isGroup: boolean): Destination {
  const outer = reader.shape, shape = newShape(isGroup, outer ? outer.depth + 1 : 0), { story } = reader.group, at = reader.look;
  if (shape.depth > DEEPEST) { reader.scanner.skipGroup(); return {}; }
  reader.shape = shape;
  return {
    word(name, value = 0) {
      if (Object.hasOwn(EDGES, name)) shape.rect[EDGES[name as keyof typeof EDGES]] = value;
      else if (Object.hasOwn(HORIZONTAL, name)) shape.across = HORIZONTAL[name as keyof typeof HORIZONTAL];
      else if (Object.hasOwn(VERTICAL, name)) shape.down = VERTICAL[name as keyof typeof VERTICAL];
      else {
        switch (name) {
          case 'shpinst': break;
          case 'sp': reader.enter(shapeProperty(reader, shape.props)); break;
          case 'shplid': shape.id = value; break;
          case 'shpz': shape.z = value; break;
          case 'shpbxignore': shape.ignoresAcross = true; break;
          case 'shpbyignore': shape.ignoresDown = true; break;
          case 'shpwr': shape.wrap = value; break;
          case 'shpwrk': shape.side = value; break;
          case 'shpfblwtxt': shape.behind = value !== 0; break;
          case 'shplockanchor': shape.locked = true; break;
          case 'shpfhdr': break;
          case 'shptxt': reader.enter(newStory(reader, (text) => { shape.text = text; })); break;
          default: return false;
        }
      }
      return true;
    },
    close() {
      reader.shape = outer;
      if (outer?.children) outer.children.push(shape);
      else if (!outer) {
        const drawing = placeShape(shape, reader);
        if (drawing) story.embed(drawing, at);
      }
    },
  };
}

const rectOf = ({ props }: RawShape, kind: 'group' | 'rel'): ArtRect | undefined => {
  const [left, top, right, bottom] = ['Left', 'Top', 'Right', 'Bottom'].map((side) => entryOf(props, kind + side));
  return right === undefined && bottom === undefined ? undefined : { left: Number(left ?? 0), top: Number(top ?? 0), right: Number(right ?? 0), bottom: Number(bottom ?? 0) };
};

function toArt(raw: RawShape, reader: Reader, known: Map<ArtShape, RawShape>, isChild = false): ArtShape {
  const { type, flags, art } = propertiesOf(raw.props), inner = rectOf(raw, 'group'), childAnchor = isChild ? rectOf(raw, 'rel') : undefined;
  const shape: ArtShape = {
    id: raw.id, type: raw.children ? 0 : type, flags, props: raw.text ? { ...art, lTxid: art.lTxid ?? 0 } : art, host: [], at: 0,
    ...(raw.children && { children: raw.children.map((child) => toArt(child, reader, known, true)), inner: inner ?? { left: 0, top: 0, right: 0, bottom: 0 } }), ...(childAnchor && { childAnchor }),
  };
  known.set(shape, raw);
  return shape;
}

function drawingsOf(raw: RawShape, reader: Reader): { readonly drawing: Drawing | undefined; readonly art: ArtShape } {
  const known = new Map<ArtShape, RawShape>(), art = toArt(raw, reader, known), { left, top, right, bottom } = raw.rect;
  const [drawing] = readDrawings({ shapes: [art], connections: [] }, {
    ...hostOf(reader),
    box: () => ({ x: Math.min(left, right) / 20, y: Math.min(top, bottom) / 20, width: Math.abs(right - left) / 20, height: Math.abs(bottom - top) / 20 }),
    finish(made, shape) {
      const { text, props, id } = known.get(shape)!, link = linkOn(props), next = Number(props['hspNext'] ?? 0);
      if (id && (text || next)) reader.chains.push({ drawing: made.id, id, next });
      const object = made.type === 'picture' && text ? objectIn(text) : undefined;
      if (object) return { ...object, id: made.id, ...(made.frame && { frame: made.frame }), ...(made.type === 'picture' && { image: made.image }), ...(link && { link }) };
      if (made.type !== 'shape') return { ...made, ...(link && { link }) };
      const { textFlow: _, text: said, ...own } = made, inside = own.body?.fromWordArt ? said ?? text : text; // of others it is from the DrawingML beside it, which only says that there is a text
      return { ...own, ...(inside && { text: inside }), ...(link && { link }) };
    },
  });
  return { drawing, art };
}

// An embedded document that floats is a picture, whose text is that document.
function objectIn({ blocks }: RichText): ObjectFrame | undefined {
  const [embed, ...others] = blocks.flatMap((block) => (isParagraph(block) ? block.content.map(({ embed }) => embed) : [undefined])), drawing = embed?.type === 'drawing' ? (embed as InlineDrawing).drawing : undefined;
  return !others.length && drawing?.type === 'object' ? drawing : undefined;
}

function placeShape(raw: RawShape, reader: Reader): InlineDrawing | undefined {
  const { drawing, art } = drawingsOf(raw, reader);
  if (!drawing) return undefined;
  const { across, down, ignoresAcross, ignoresDown, wrap, side, behind, locked, z = 0 } = raw, { frame = { x: 0, y: 0, width: 0, height: 0 } } = drawing, { posrelh, posrelv, ...rest } = art.props;
  const placed = { ...drawing, frame: { ...frame, x: 0, y: 0 } } as Drawing;
  if (art.props.fPseudoInline) return { type: 'drawing', drawing: placed };
  const props: ArtProps = { ...rest, ...(ignoresAcross && posrelh !== undefined && { posrelh }), ...(ignoresDown && posrelv !== undefined && { posrelv }) };
  const bits = (across << 1) | (down << 3) | ((wrap & 15) << 5) | ((side & 15) << 9) | (behind ? 0x4000 : 0) | (locked ? 0x8000 : 0);
  return { type: 'drawing', drawing: placed, anchor: { ...anchorOf(props, bits, frame.x, frame.y, z), ...(behind && { behind }) }, ...marginOf(props, wrap) };
}

// Boxes that share a text: which one goes on in which. By the ids of their drawings.
export function textFlows(chains: readonly { readonly drawing: string; readonly id: number; readonly next: number }[]): ReadonlyMap<string, { readonly id: string; readonly part: number }> {
  const byId = new Map(chains.map((one) => [one.id, one])), continued = new Set(chains.map(({ next }) => next)), result = new Map<string, { readonly id: string; readonly part: number }>();
  for (const first of chains) {
    if (!first.next || continued.has(first.id)) continue;
    for (let one: typeof first | undefined = first, part = 0; one && !result.has(one.drawing); one = byId.get(one.next), part++) result.set(one.drawing, { id: String(first.id), part });
  }
  return result;
}

// ---- the page's background ----

export function background(reader: Reader): Destination {
  const outer = reader.shape, holder = newShape(true, outer ? outer.depth + 1 : 0);
  reader.shape = holder;
  return {
    word: () => false,
    close() {
      reader.shape = outer;
      const [raw] = holder.children!;
      if (!raw) return;
      const host = { ...hostOf(reader), box: () => undefined }, shape = toArt(raw, reader, new Map()), { fill } = readLook(shape, host), { fillColor } = shape.props;
      // For those who know nothing but a color.
      const color = fill?.type === 'solid' ? fill.color : fillColor === undefined ? undefined : readColor(fillColor, host.scheme);
      if (fill && fill.type !== 'none') reader.background = { ...(color && { color }), ...(fill.type !== 'solid' && { fill }) };
    },
  };
}

// ---- drawing objects of Word 6 ----

const PRIMITIVES = { dpline: 20, dprect: 1, dptxbx: 202, dpellipse: 3, dparc: 19, dppolyline: 0, dpgroup: 0, dpcallout: 0 } as const;
const ROUNDED = 2, POLYLINE = 0;
const DASHES: Readonly<Record<string, number>> = { dplinesolid: 0, dplinedash: 6, dplinedot: 2, dplinedado: 8, dplinedadodo: 10 };
const FLOWS: Readonly<Record<string, number>> = { dptxtbrl: 1, dptxbtlr: 2, dptxlrtbv: 4, dptxtbrlv: 5 };
const CLEAR = 0, SOLID = 1, TRIANGLE = 1;
// How dark each pattern is, as far as there are only two colors to mix.
const PATTERNS = [0, 1, 0.05, 0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 0.5, 0.5, 0.5, 0.5, 0.75, 0.75, 0.25, 0.25, 0.25, 0.25, 0.44, 0.44];

interface Primitive {
  type: number;
  x: number; y: number; width: number; height: number;
  readonly line: [number, number, number];
  readonly fore: [number, number, number];
  readonly back: [number, number, number];
  pattern: number;
  readonly points: [number, number][];
  isClosed: boolean;
  isFilled: boolean;
  arcFlips: { h: boolean; v: boolean };
  props: Mutable<ArtProps>;
  text?: RichText;
  children?: Primitive[];
}
const newPrimitive = (type: number): Primitive => ({
  type, x: 0, y: 0, width: 0, height: 0, line: [0, 0, 0], fore: [0, 0, 0], back: [255, 255, 255], pattern: SOLID, points: [], isClosed: false, isFilled: false, arcFlips: { h: false, v: false }, props: {},
});

export function drawingObject(reader: Reader): Destination {
  const { story } = reader.group, at = reader.look, top: Primitive[] = [], open: Primitive[] = [];
  let now: Primitive | undefined, across = 2, down = 2, z = 0, isLocked = false;
  const begin = (type: number, isGroup: boolean): void => {
    now = { ...newPrimitive(type), ...(isGroup && { children: [] }) };
    (open.at(-1)?.children ?? top).push(now);
    if (isGroup && open.length < DEEPEST) open.push(now);
  };
  const channel = (color: [number, number, number], letter: string, value: number): void => { color['rgb'.indexOf(letter)] = value & 255; };
  const gray = (color: [number, number, number], value: number): void => { color.fill(Math.round(255 * (1 - Math.min(200, value) / 200))); };
  return {
    word(name, value = 0) {
      if (Object.hasOwn(PRIMITIVES, name)) begin(PRIMITIVES[name as keyof typeof PRIMITIVES], name === 'dpgroup' || name === 'dpcallout');
      else if (name === 'dptxbxtext') {
        const box = now;
        reader.enter(newStory(reader, (text) => { if (box) box.text = text; }));
      } else if (name === 'dobxpage') across = 1;
      else if (name === 'dobxcolumn') across = 2;
      else if (name === 'dobxmargin') across = 0;
      else if (name === 'dobypage') down = 1;
      else if (name === 'dobypara') down = 2;
      else if (name === 'dobymargin') down = 0;
      else if (name === 'dodhgt') z = value;
      else if (name === 'dolock') isLocked = true;
      else if (name === 'dpendgroup') now = open.pop();
      else if (now) return primitive(now, name, value, channel, gray);
      else return name.startsWith('d');
      return true;
    },
    close() {
      const shape = top[0];
      if (!shape) return;
      const texts = new Map<ArtShape, RichText>(), art = primitiveToArt(shape, texts);
      const [drawing] = readDrawings({ shapes: [art], connections: [] }, {
        ...hostOf(reader), box: () => ({ x: shape.x / 20, y: shape.y / 20, width: shape.width / 20, height: shape.height / 20 }),
        finish: (made, from) => (texts.has(from) && made.type === 'shape' ? { ...made, text: texts.get(from)! } : made),
      });
      if (!drawing) return;
      // Text goes around a text box and not around lines and the like, which may be below it.
      const inFront = z < 0x2000 ? 0x4000 : 0, wrap = 3, bits = (across << 1) | (down << 3) | (wrap << 5) | inFront | (isLocked ? 0x8000 : 0);
      const frame = drawing.frame!, placed = { ...drawing, frame: { ...frame, x: 0, y: 0 } } as Drawing;
      story.embed({ type: 'drawing', drawing: placed, anchor: anchorOf({}, bits, frame.x, frame.y, z) } as InlineDrawing, at);
    },
  };
}

type Channel = (color: [number, number, number], letter: string, value: number) => void;
function primitive(now: Primitive, name: string, value: number, channel: Channel, gray: (color: [number, number, number], value: number) => void): boolean {
  const color = /^dp(line|fillfg|fillbg)c(?:o([rgb])|([rgb]))$/.exec(name), of = { line: now.line, fillfg: now.fore, fillbg: now.back };
  if (color) {
    channel(of[color[1] as 'line'], color[2] ?? color[3]!, value);
    if (color[1] !== 'line') now.isFilled = true;
    return true;
  }
  if (Object.hasOwn(DASHES, name)) now.props.lineDashing = entryOf(DASHES, name)!;
  else if (Object.hasOwn(FLOWS, name)) now.props.txflTextFlow = entryOf(FLOWS, name)!;
  else {
    switch (name) {
      case 'dpx': now.x = value; break;
      case 'dpy': now.y = value; break;
      case 'dpxsize': now.width = value; break;
      case 'dpysize': now.height = value; break;
      case 'dppt': break;
      case 'dpptx': now.points.push([value, 0]); break;
      case 'dppty': if (now.points.length) now.points.at(-1)![1] = value; break;
      case 'dppolygon': now.isClosed = true; break;
      case 'dproundr': now.type = ROUNDED; break;
      case 'dparcflipx': now.arcFlips.h = true; break;
      case 'dparcflipy': now.arcFlips.v = true; break;
      case 'dplinehollow': now.props.fLine = false; break;
      case 'dplinew': now.props.lineWidth = value * 635; break;
      case 'dplinegray': gray(now.line, value); break;
      case 'dpfillfggray': gray(now.fore, value); now.isFilled = true; break;
      case 'dpfillbggray': gray(now.back, value); now.isFilled = true; break;
      case 'dpfillpat': now.pattern = value; break;
      case 'dptxbxmar': now.props.dxTextLeft = now.props.dxTextRight = now.props.dyTextTop = now.props.dyTextBottom = value * 635; break;
      case 'dpastartsol': case 'dpastarthol': now.props.lineStartArrowhead = TRIANGLE; break;
      case 'dpaendsol': case 'dpaendhol': now.props.lineEndArrowhead = TRIANGLE; break;
      case 'dpastartl': now.props.lineStartArrowLength = value - 1; break;
      case 'dpastartw': now.props.lineStartArrowWidth = value - 1; break;
      case 'dpaendl': now.props.lineEndArrowLength = value - 1; break;
      case 'dpaendw': now.props.lineEndArrowWidth = value - 1; break;
      case 'dpshadow': now.props.fShadow = true; break;
      case 'dpshadx': now.props.shadowOffsetX = value * 635; break;
      case 'dpshady': now.props.shadowOffsetY = value * 635; break;
      default: return name.startsWith('dp');
    }
  }
  return true;
}

const colorNumber = ([red, green, blue]: readonly [number, number, number]): number => red | (green << 8) | (blue << 16);

function primitiveToArt(from: Primitive, texts: Map<ArtShape, RichText>): ArtShape {
  const { x, y, width, height, line, fore, back, pattern, points, children, text } = from, flags = new Set<'flipH' | 'flipV'>();
  const dark = PATTERNS[pattern] ?? 0, mixed = fore.map((value, i) => Math.round(value * dark + back[i]! * (1 - dark))) as [number, number, number];
  const props: Mutable<ArtProps> = { ...from.props, lineColor: colorNumber(line) };
  if (from.type === PRIMITIVES.dpline) {
    props.fFilled = false;
    const [[x1, y1] = [0, 0], [x2, y2] = [width, height]] = points;
    if (x2 < x1) flags.add('flipH');
    if (y2 < y1) flags.add('flipV');
  } else {
    props.fFilled = from.isFilled && pattern !== CLEAR || pattern > SOLID;
    props.fillColor = colorNumber(mixed);
  }
  if (from.type === PRIMITIVES.dparc) {
    if (from.arcFlips.h) flags.add('flipH');
    if (from.arcFlips.v) flags.add('flipV');
  }
  if (from.type === POLYLINE && points.length > 1) {
    Object.assign(props, {
      geoLeft: 0, geoTop: 0, geoRight: Math.max(1, width), geoBottom: Math.max(1, height), pVertices: artArray(8, points.map((point) => bytes('i4', ...point))),
      pSegmentInfo: artArray(2, [0x4000, points.length - 1, ...(from.isClosed ? [0x6001] : []), 0x8000].map((segment) => bytes('u2', segment))), ...(!from.isClosed && { fFilled: false }),
    });
  }
  if (text) props.lTxid = 0;
  const shape: ArtShape = {
    id: 0, type: from.type, flags, props, host: [], at: 0, childAnchor: { left: x, top: y, right: x + width, bottom: y + height },
    ...(children && { children: children.map((child) => primitiveToArt(child, texts)), inner: { left: 0, top: 0, right: width, bottom: height } }),
  };
  if (text) texts.set(shape, text);
  return shape;
}
