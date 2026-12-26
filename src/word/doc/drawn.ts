// The drawn objects of Word 6 and 95: lines, boxes and the like, from before there was Office Art. RTF has them in {\do},
// files in tables of their own, one for the text and one for the headers. No specification that is still to be had
// describes them. How they are laid out here is what the files of the corpus show, which have neither groups nor callouts.
import type { Drawing } from '../../core/drawing/model.ts';
import { Reader } from '../../core/image/reader.ts';
import { artArray, readDrawings, type ArtHost, type ArtProps, type ArtShape } from '../../core/ole/art/index.ts';
import { bytes } from '../../core/ole/records.ts';
import type { RichText } from '../../core/text/text.ts';
import type { InlineDrawing } from '../model.ts';
import { anchorOf } from './drawings.ts';
import type { Plc } from './plc.ts';
import type { Mutable } from './sprm.ts';

// ---- what there is ----

export const PRIMITIVES = { line: 20, rectangle: 1, textBox: 202, ellipse: 3, arc: 19, polyline: 0, group: 0 } as const; // as Office Art numbers them
export const ROUNDED = 2;
export type Color = [red: number, green: number, blue: number];

export interface Primitive {
  type: number;
  x: number; y: number; width: number; height: number; // in twips, from the place of the object or the group
  line: Color;
  fore: Color;
  back: Color;
  pattern: number;
  readonly points: [number, number][];
  isClosed: boolean;
  isFilled: boolean;
  readonly arcFlips: { h: boolean; v: boolean };
  readonly props: Mutable<ArtProps>;
  text?: RichText;
  children?: Primitive[];
}
export interface DrawnPlace {
  readonly across: number;                 // from what it is measured: 0 margin, 1 page, 2 column
  readonly down: number;                   // 0 margin, 1 page, 2 paragraph
  readonly z: number;
  readonly isLocked: boolean;
}

const CLEAR = 0, SOLID = 1, IN_FRONT = 0x2000, NO_WRAP = 3;
// How dark each pattern is, as far as there are only two colors to mix.
const PATTERNS = [0, 1, 0.05, 0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 0.5, 0.5, 0.5, 0.5, 0.75, 0.75, 0.25, 0.25, 0.25, 0.25, 0.44, 0.44];

export const newPrimitive = (type: number): Primitive => ({
  type, x: 0, y: 0, width: 0, height: 0, line: [0, 0, 0], fore: [0, 0, 0], back: [255, 255, 255], pattern: SOLID, points: [], isClosed: false, isFilled: false, arcFlips: { h: false, v: false }, props: {},
});

export function placeDrawn(shape: Primitive, { across, down, z, isLocked }: DrawnPlace, host: Omit<ArtHost, 'box' | 'finish'>): InlineDrawing | undefined {
  const texts = new Map<ArtShape, RichText>(), art = toArt(shape, texts);
  const [drawing] = readDrawings({ shapes: [art], connections: [] }, {
    ...host, box: () => ({ x: shape.x / 20, y: shape.y / 20, width: shape.width / 20, height: shape.height / 20 }),
    finish: (made, from) => (texts.has(from) && made.type === 'shape' ? { ...made, text: texts.get(from)! } : made),
  });
  if (!drawing) return undefined;
  // Text does not go around them, but may be above or below.
  const bits = (across << 1) | (down << 3) | (NO_WRAP << 5) | (z < IN_FRONT ? 0x4000 : 0) | (isLocked ? 0x8000 : 0);
  const frame = drawing.frame!, placed = { ...drawing, frame: { ...frame, x: 0, y: 0 } } as Drawing;
  return { type: 'drawing', drawing: placed, anchor: anchorOf({}, bits, frame.x, frame.y, z) };
}

const colorNumber = ([red, green, blue]: Color): number => red | (green << 8) | (blue << 16);

function toArt(from: Primitive, texts: Map<ArtShape, RichText>): ArtShape {
  const { x, y, width, height, line, fore, back, pattern, points, children, text } = from, flags = new Set<'flipH' | 'flipV'>();
  const dark = PATTERNS[pattern] ?? 0, mixed = fore.map((value, i) => Math.round(value * dark + back[i]! * (1 - dark))) as Color;
  const props: Mutable<ArtProps> = { ...from.props, lineColor: colorNumber(line) };
  if (from.type === PRIMITIVES.line) {
    props.fFilled = false;
    const [[x1, y1] = [0, 0], [x2, y2] = [width, height]] = points;
    if (x2 < x1) flags.add('flipH');
    if (y2 < y1) flags.add('flipV');
  } else {
    props.fFilled = from.isFilled && pattern !== CLEAR || pattern > SOLID;
    props.fillColor = colorNumber(mixed);
  }
  if (from.type === PRIMITIVES.arc) {
    if (from.arcFlips.h) flags.add('flipH');
    if (from.arcFlips.v) flags.add('flipV');
  }
  if (from.type === PRIMITIVES.polyline && points.length > 1) {
    Object.assign(props, {
      geoLeft: 0, geoTop: 0, geoRight: Math.max(1, width), geoBottom: Math.max(1, height), pVertices: artArray(8, points.map((point) => bytes('i4', ...point))),
      pSegmentInfo: artArray(2, [0x4000, points.length - 1, ...(from.isClosed ? [0x6001] : []), 0x8000].map((segment) => bytes('u2', segment))), ...(!from.isClosed && { fFilled: false }),
    });
  }
  if (text) props.lTxid = 0;
  const shape: ArtShape = {
    id: 0, type: from.type, flags, props, host: [], at: 0, childAnchor: { left: x, top: y, right: x + width, bottom: y + height },
    ...(children && { children: children.map((child) => toArt(child, texts)), inner: { left: 0, top: 0, right: width, bottom: height } }),
  };
  if (text) texts.set(shape, text);
  return shape;
}

// ---- as files have them ----

const KINDS: Readonly<Record<number, number>> = {
  1: PRIMITIVES.line, 2: PRIMITIVES.textBox, 3: PRIMITIVES.rectangle, 4: PRIMITIVES.ellipse, 5: PRIMITIVES.arc, 6: PRIMITIVES.polyline,
};
const GROUP = 0, CALLOUT = 7, END = 8, OBJECT_HEAD = 10, HEAD = 12, GROUP_HEAD = 14, CALLOUT_HEAD = 20, DEEPEST = 60;
// How long each is without the points of a polyline.
const LEAST: Readonly<Record<number, number>> = { [PRIMITIVES.line]: 38, [PRIMITIVES.textBox]: 40, [PRIMITIVES.rectangle]: 38, [PRIMITIVES.ellipse]: 36, [PRIMITIVES.arc]: 38, [PRIMITIVES.polyline]: 42 };
const DASHES = [0, 6, 2, 8, 10], NO_LINE = 5, EMU = 635;

export interface DrawnSources {
  readonly main: Uint8Array;               // where the objects are
  readonly tables: readonly [text: Plc, headers: Plc]; // of ten bytes: a position, where the object is, how many text boxes are in it
  readonly text: (isHeader: boolean, index: number) => RichText | undefined;
  readonly host: Omit<ArtHost, 'box' | 'finish'>;
}

// The object at a position of the text or of the headers.
export function readDrawn({ main, tables, text, host }: DrawnSources): (isHeader: boolean, position: number) => InlineDrawing | undefined {
  const found = tables.map(({ positions, entries }) => {
    let boxes = 0;
    return new Map(entries.map((entry, i) => {
      const reader = new Reader(entry), at = reader.u32(), firstBox = boxes;
      boxes += reader.u16();
      return [positions[i]!, { at, firstBox }] as const;
    }));
  });
  return (isHeader, position) => {
    const object = found[isHeader ? 1 : 0]!.get(position);
    if (!object || object.at + OBJECT_HEAD > main.length) return undefined;
    const head = new Reader(main, object.at).skip(2), size = head.u16(), across = head.u8(), down = head.u8(), z = head.u16(), isLocked = (head.u16() & 1) !== 0;
    let box = object.firstBox;
    const [shape] = readPrimitives(main.subarray(object.at + OBJECT_HEAD, object.at + size), () => text(isHeader, box++));
    return shape && placeDrawn(shape, { across, down, z, isLocked }, host);
  };
}

function readPrimitives(data: Uint8Array, nextText: () => RichText | undefined): Primitive[] {
  const top: Primitive[] = [], open: Primitive[] = [];
  for (let at = 0; at + HEAD <= data.length;) {
    const reader = new Reader(data, at), kind = reader.u16() & 0xff, size = reader.u16(), [x, y, width, height] = reader.list(4, 2, (one) => one.i16()) as [number, number, number, number];
    const isGroup = kind === GROUP || kind === CALLOUT, type = isGroup ? PRIMITIVES.group : KINDS[kind];
    if (size < HEAD || at + size > data.length) break;
    if (type !== undefined && (isGroup || size >= LEAST[type]!)) {
      const made: Primitive = { ...newPrimitive(type), x, y, width, height, ...(isGroup && { children: [] }) };
      (open.at(-1)?.children ?? top).push(made);
      if (kind === GROUP && open.length < DEEPEST) open.push(made);
      else if (kind === CALLOUT) made.children = readPrimitives(data.subarray(at + CALLOUT_HEAD, at + size), nextText);
      else if (!isGroup) readLook(made, reader, nextText);
    } else if (kind === END) open.pop();
    at += kind === GROUP ? GROUP_HEAD : size;
  }
  return top;
}

function readLook(made: Primitive, reader: Reader, nextText: () => RichText | undefined): void {
  const { type, props } = made, color = (): Color => { const [red, green, blue] = reader.list(4, 1, (one) => one.u8()) as [number, number, number, number]; return [red, green, blue]; };
  const point = (): [number, number] => [reader.i16(), reader.i16()];
  const line = (): void => {
    props.lineWidth = reader.u16() * EMU;
    const style = reader.u16();
    if (style === NO_LINE) props.fLine = false;
    else props.lineDashing = DASHES[style] ?? 0;
  };
  const arrows = (): void => {
    const [start, end] = [reader.u16(), reader.u16()];
    if (start & 3) Object.assign(props, { lineStartArrowhead: 1, lineStartArrowWidth: (start >> 2) & 3, lineStartArrowLength: (start >> 4) & 3 });
    if (end & 3) Object.assign(props, { lineEndArrowhead: 1, lineEndArrowWidth: (end >> 2) & 3, lineEndArrowLength: (end >> 4) & 3 });
  };
  made.line = color();
  if (type === PRIMITIVES.line) {
    made.points.push(point(), point());
    line();
    arrows();
  } else {
    line();
    made.fore = color();
    made.back = color();
    made.pattern = reader.u16();
    made.isFilled = made.pattern !== CLEAR;
    if (type === PRIMITIVES.polyline) arrows();
  }
  if (reader.u16()) Object.assign(props, { fShadow: true, shadowOffsetX: reader.i16() * EMU, shadowOffsetY: reader.i16() * EMU });
  else reader.skip(4);
  if (type === PRIMITIVES.arc) Object.assign(made.arcFlips, { h: reader.u8() !== 0, v: reader.u8() !== 0 });
  else if (type === PRIMITIVES.polyline) {
    const bits = reader.u16();
    made.isClosed = (bits & 1) !== 0;
    for (let left = Math.min(bits >> 1, reader.left >> 2); left > 0; left--) made.points.push(point());
  } else if ((type === PRIMITIVES.rectangle || type === PRIMITIVES.textBox) && reader.u16() & 1) made.type = ROUNDED;
  if (type !== PRIMITIVES.textBox) return;
  props.dxTextLeft = props.dxTextRight = props.dyTextTop = props.dyTextBottom = reader.u16() * EMU;
  const text = nextText();
  if (text) made.text = text;
}
