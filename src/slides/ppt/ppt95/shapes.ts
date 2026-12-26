// The shapes of PowerPoint 95 as Office Art records. Places are counted from the middle of the page, in master units.
// What the numbers in their looks mean was read off PowerPoint's own picture of a slide that has one of each.
import { artArray, CLIENT_ANCHOR, CLIENT_DATA, CLIENT_TEXT, writeProperties, type ArtNumbers, type ArtProps } from '../../../core/ole/art/index.ts';
import { DG_CONTAINER, SP, SP_CONTAINER, SPGR, SPGR_CONTAINER } from '../../../core/ole/art/shapes.ts';
import { bytes, writeContainer, writeRecord } from '../../../core/ole/records.ts';
import { DASHES, ENDS } from '../../../core/ole/art/line.ts';
import { T } from '../names.ts';
import { MASTER, ON_SLIDE } from '../placeholders.ts';
import { buildOf } from './show.ts';
import { convertText, type OldTexts } from './text.ts';
import { i32, inside, O, u16, u8, type OldRecord } from './records.ts';

export interface OldDeck {
  readonly texts: OldTexts;
  readonly numbers: ArtNumbers;
  picture(index: number): number | undefined;                  // the number in the store of one in the document's collection
  pattern(preset: string): number | undefined;                 // the same for a pattern
  object(record: OldRecord): number | undefined;               // the number in the document's list of an embedded document
  readonly behind?: OldRecord;                                 // the look of the page's background
}

export interface Middle { readonly x: number; readonly y: number }
interface Rect { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

const EMU = 1587.5, POINT = 12700;         // in a master unit, and in a point
const FLAG = { group: 1, child: 2, patriarch: 4, flipH: 0x40, flipV: 0x80, anchored: 0x200, background: 0x400, typed: 0x800 } as const;

// ---- looks ----

// Where in the atom with the look what stands.
const AT = { noLine: 0, dash: 1, lineStyle: 3, lineColor: 4, noFill: 12, fillKind: 13, first: 16, second: 17, shade: 18, shadeKind: 19, foreground: 20, background: 24, noShadow: 28, shadowKind: 29, shadowColor: 30,
  shadowX: 36, shadowY: 40, rotation: 48, flips: 52 } as const;

// A color of text and one of a shape name the scheme differently.
const RGB = 0xfe, OF_SCHEME = 0x08000000;
const colorAt = (look: OldRecord, at: number): number => {
  const value = i32(look, at) >>> 0, index = value >>> 24;
  return index === RGB ? value & 0xffffff : OF_SCHEME | (index & 7);
};

// The width in points and the kind of double line, by number, as the menu had them.
const LINES: readonly (readonly [width: number, compound?: number])[] = [[0.75], [1.5], [2.25], [3], [4.5], [6], [3, 1], [4.5, 3], [4.5, 2], [6, 4]];
const DASH = ['solid', 'dash', 'dot', 'dashDot', 'lgDashDotDot', 'sysDot'] as const; // the last only from PowerPoint 4
// Arrowheads with their width and length: 1 is medium, 2 is large.
const END = [['none'], ['triangle', 1, 2], ['oval', 1, 1], ['diamond', 1, 1], ['triangle', 2, 2]] as const;

function lineProps(look: OldRecord): ArtProps {
  const [width, compound] = LINES[u8(look, AT.lineStyle)] ?? LINES[0]!, dash = DASHES.indexOf(DASH[u8(look, AT.dash)] ?? 'solid');
  return u8(look, AT.noLine) ? { fLine: false } : { fLine: true, lineColor: colorAt(look, AT.lineColor), lineWidth: width * POINT, ...(compound && { lineStyle: compound }), ...(dash > 0 && { lineDashing: dash }) };
}

const FILL = { solid: 1, background: 2, translucent: 3, pattern: 4, shade: 5, texture: 6, picture: 7 } as const;
const ART = { solid: 0, pattern: 1, texture: 2, picture: 3, shade: 7, center: 5, background: 9 } as const;
// From the menu: the angle of the shades from one color to the other, and from the corner or the middle.
const ANGLES: Readonly<Record<number, number>> = { 1: -90, 2: 0, 3: -45, 4: -135 }, CORNER = 5;

const SHADES = { one: 0, two: 1, preset: 2 } as const;
// The amount is their number then. Only one is known: "Mahogany". Others are drawn with the two colors that they come with.
const SHADE_PRESETS: Readonly<Record<number, readonly (readonly [at: number, color: readonly [number, number, number]])[]>> = {
  5: [[0, [0xd6, 0xb1, 0x9c]], [0.3, [0xd4, 0x9e, 0x6c]], [0.7, [0xa6, 0x55, 0x28]], [1, [0x66, 0x30, 0x12]]],
};

function shadeProps(look: OldRecord): ArtProps {
  const style = u8(look, AT.first), variant = u8(look, AT.second), colors = { fillColor: colorAt(look, AT.foreground), fillBackColor: colorAt(look, AT.background) };
  const amount = (u8(look, AT.shade) << 24) >> 24, kind = u8(look, AT.shadeKind), angle = ANGLES[style];
  // With one color the other is the same made darker, or lighter if the amount is below zero. Seven steps are all the way.
  const share = Math.max(0, 1 - Math.abs(amount) / 7), changed = 0x100000f0 | (amount < 0 ? 0x0200 : 0x0100) | (Math.round(share * 255) << 16);
  const preset = kind === SHADES.preset ? SHADE_PRESETS[amount] : undefined;
  const other = kind === SHADES.one ? { ...colors, fillBackColor: changed } : { ...colors, ...(preset && { fillShadeColors: artArray(8, preset.map(([at, color]) => bytes('u1 u1 u1 u1 u4', ...color, 0, at * 65536))) }) };
  if (angle !== undefined) return { ...other, fillType: ART.shade, fillAngle: angle, fillFocus: [100, 0, 50, -50][variant & 3]! };
  const corner = style === CORNER ? [[0, 0], [1, 0], [0, 1], [1, 1]][variant & 3]! : [0.5, 0.5];
  return { ...other, fillType: ART.center, fillToLeft: corner[0]!, fillToRight: corner[0]!, fillToTop: corner[1]!, fillToBottom: corner[1]!, fillFocus: style !== CORNER && variant & 1 ? 0 : 100 };
}

// The patterns by number, as LibreOffice has them too; PowerPoint's picture confirms the 30th. Three were a little different.
const FIRST_PATTERN = 2, PATTERNS = ('pct75 pct10 pct70 pct20 pct50 pct25 ltDnDiag ltUpDiag narVert narHorz dnDiag upDiag ltVert ltHorz lgConfetti smConfetti lgGrid smGrid '
  + 'horzBrick dkUpDiag pct90 dashDnDiag dashUpDiag dashVert dashHorz zigZag dotDmnd solidDmnd diagBrick wdDnDiag wdUpDiag dkVert dkHorz lgCheck smCheck diagCross').split(' ');

function fillProps(look: OldRecord, record: OldRecord, deck: OldDeck): ArtProps {
  if (u8(look, AT.noFill)) return { fFilled: false };
  const color = { fFilled: true, fillColor: colorAt(look, AT.foreground), fillBackColor: colorAt(look, AT.background) };
  const image = (index: number, type: number): ArtProps => { const fillBlip = deck.picture(index); return fillBlip ? { ...color, fillType: type, fillBlip } : color; };
  switch (u8(look, AT.fillKind)) {
    // A picture behind the slide does not show through: it is the background's color then.
    case FILL.background: return deck.behind && u8(deck.behind, AT.fillKind) === FILL.picture ? { fFilled: true, fillColor: OF_SCHEME } : { fFilled: true, fillType: ART.background };
    case FILL.translucent: return { ...color, fillOpacity: 0.5 };
    case FILL.shade: return { ...color, ...shadeProps(look) };
    case FILL.texture: return image(u16(look, AT.first), ART.texture);
    case FILL.picture: return image(pictureOf(record) ?? -1, ART.picture);
    case FILL.pattern: {
      const preset = PATTERNS[u8(look, AT.first) - FIRST_PATTERN], fillBlip = preset && deck.pattern(preset);
      return fillBlip ? { ...color, fillType: ART.pattern, fillBlip } : color;
    }
    default: return color;
  }
}

const TRANSLUCENT = 2;
const shadowProps = (look: OldRecord): ArtProps => (u8(look, AT.noShadow) ? {}
  : { fShadow: true, ...(u8(look, AT.shadowKind) === TRANSLUCENT && { shadowOpacity: 0.5 }), shadowColor: colorAt(look, AT.shadowColor), shadowOffsetX: i32(look, AT.shadowX) * EMU, shadowOffsetY: i32(look, AT.shadowY) * EMU });

// ---- pictures and objects ----

const pictureOf = (record: OldRecord): number | undefined => {
  for (const reference of inside(record, O.ObjectOf)?.children ?? []) {
    const number = inside(reference, O.PictureNumber);
    if (number) return i32(number, 0);
  }
  return undefined;
};

// ---- shapes ----

// The kinds of later versions: rectangles, ellipses and rounded rectangles have negative numbers, the rest is in the
// same order as there.
const ROUND_RECT = -2, TYPES: Readonly<Record<number, number>> = { [-3]: 1, [ROUND_RECT]: 2, [-1]: 3 }, FIRST = 4, LAST = 14, TEXT_BOX = 202, PICTURE = 75, LINE = 20, FREE = 0;
const ADJUSTABLE: ReadonlySet<number> = new Set([2, 5, 7, 8, 9, 10, 11, 13, 16]), BALLOON = 17;

const PLACES: Readonly<Record<number, number>> = {
  1: MASTER.title, 2: MASTER.body, 3: MASTER.centeredTitle, 4: MASTER.slideImage, 5: MASTER.notes, 6: MASTER.date, 7: MASTER.slideNumber, 8: MASTER.footer, 9: MASTER.header, 10: MASTER.subtitle,
  12: ON_SLIDE.title, 13: ON_SLIDE.body, 14: ON_SLIDE.notes, 15: ON_SLIDE.centeredTitle, 16: ON_SLIDE.subtitle, 19: ON_SLIDE.slideImage,
  20: ON_SLIDE.chart, 21: ON_SLIDE.table, 22: ON_SLIDE.object, 23: ON_SLIDE.clipArt, 24: ON_SLIDE.diagram, 25: ON_SLIDE.media,
};
export const placeOf = (kind: number): number => PLACES[kind] ?? (kind ? ON_SLIDE.object : 0);

const rectAt = (record: OldRecord, at: number, { x, y }: Middle): Rect => {
  const [left, top, right, bottom] = [i32(record, at) + x, i32(record, at + 4) + y, i32(record, at + 8) + x, i32(record, at + 12) + y] as [number, number, number, number];
  return { left: Math.min(left, right), top: Math.min(top, bottom), right: Math.max(left, right), bottom: Math.max(top, bottom) };
};
const clamp = (value: number): number => Math.max(-32768, Math.min(32767, Math.round(value)));

// A shape turned to lie on its side is placed as if it stood.
function standing({ left, top, right, bottom }: Rect, rotation: number): Rect {
  const turn = ((rotation % 180) + 180) % 180;
  if (turn < 45 || turn >= 135) return { left, top, right, bottom };
  const [x, y, width, height] = [(left + right) / 2, (top + bottom) / 2, right - left, bottom - top];
  return { left: x - height / 2, right: x + height / 2, top: y - width / 2, bottom: y + width / 2 };
}

// The box of a balloon has its tail in it, a sixth of the height. Later versions count from the box without it.
const withoutTail = ({ top, bottom, ...rect }: Rect, isUpsideDown: boolean): Rect => {
  const tail = (bottom - top) / 6;
  return { ...rect, top: isUpsideDown ? top + tail : top, bottom: isUpsideDown ? bottom : bottom - tail };
};

// What has points of its own has them where they are on the page: the angle and the flips of its look were applied already.
interface Made { readonly type: number; readonly rect: Rect; readonly props?: ArtProps; readonly flags?: number; readonly isPlaced?: boolean; readonly angle?: number }

function shapeOf(record: OldRecord, middle: Middle, deck: OldDeck): Made | undefined {
  const atom = inside(record, O.ShapeAtom), line = inside(record, O.LineAtom), arc = inside(record, O.ArcAtom), points = inside(record, O.Points);
  if (atom) {
    const number = i32(atom, 0), own = number < 0 ? number : number & 31, rect = rectAt(atom, 12, middle), type = own >= 0 ? (own <= LAST ? own + FIRST : 1) : TYPES[own] ?? 1;
    const index = pictureOf(record), pib = index === undefined || u8(inside(record, O.Look) ?? atom, AT.fillKind) === FILL.picture ? undefined : deck.picture(index);
    if (pib !== undefined) return { type: PICTURE, rect, props: { pib } };
    if (type === BALLOON) return { type, rect: withoutTail(rect, (i32(inside(record, O.Look) ?? atom, AT.flips) & 2) !== 0) };
    return { type, rect, ...(ADJUSTABLE.has(type) && { props: { adjustValue: u16(atom, 4) } }) };
  }
  if (line) {
    const [fromX, fromY, toX, toY] = [0, 4, 8, 12].map((at) => i32(line, at)) as [number, number, number, number];
    return { type: LINE, isPlaced: true, rect: rectAt(line, 0, middle), flags: (fromX > toX ? FLAG.flipH : 0) | (fromY > toY ? FLAG.flipV : 0), props: arrowProps(record) };
  }
  if (arc) {
    const rect = rectAt(arc, 0, middle), [start, sweep] = [i32(arc, 16) / DEGREE, i32(arc, 20) / DEGREE] as [number, number];
    return { type: FREE, isPlaced: true, angle: i32(arc, 24), rect, props: { ...arcProps(rect, start, sweep), ...arrowProps(record) } };
  }
  if (points) {
    const count = Math.min(u16(points, 0), Math.floor((points.data.length - 2) / 8)), all = Array.from({ length: count }, (_, i) => [i32(points, 2 + i * 8) + middle.x, i32(points, 6 + i * 8) + middle.y] as const);
    if (count < 2) return undefined;
    const [xs, ys] = [0, 1].map((axis) => all.map((point) => point[axis as 0 | 1])) as [number[], number[]];
    const rect = { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }, isClosed = all[0]!.join() === all.at(-1)!.join();
    return { type: FREE, isPlaced: true, rect, props: { ...pathProps(rect, all, [MOVE, count - 1, ...(isClosed ? [CLOSE] : []), END_OF_PATH]), ...arrowProps(record) } };
  }
  return undefined;
}

const DEGREE = 16;                         // of an angle
const MOVE = 0x4000, CURVE = 0x2000, CLOSE = 0x6001, END_OF_PATH = 0x8000, COMPLEX = 4;

const pathProps = ({ left, top, right, bottom }: Rect, points: readonly (readonly [number, number])[], segments: readonly number[]): ArtProps => ({
  geoLeft: 0, geoTop: 0, geoRight: right - left, geoBottom: bottom - top, shapePath: COMPLEX,
  pVertices: artArray(8, points.map(([x, y]) => bytes('i4', x - left, y - top))), pSegmentInfo: artArray(2, segments.map((segment) => bytes('u2', segment))),
});

// A piece of an ellipse, from an angle counted against the clock from the right.
function arcProps(rect: Rect, start: number, sweep: number): ArtProps {
  const turn = Math.max(-360, Math.min(360, sweep)), pieces = Math.max(1, Math.ceil(Math.abs(turn) / 90 - 1e-6)), step = ((turn / pieces) * Math.PI) / 180, from = (start * Math.PI) / 180, bend = (4 / 3) * Math.tan(step / 4);
  const [x, y, a, b] = [(rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2, (rect.right - rect.left) / 2, (rect.bottom - rect.top) / 2];
  const at = (angle: number, along = 0): readonly [number, number] => [x + a * (Math.cos(angle) - along * Math.sin(angle)), y - b * (Math.sin(angle) + along * Math.cos(angle))];
  const points = [at(from), ...Array.from({ length: pieces }, (_, i) => { const first = from + i * step; return [at(first, bend), at(first + step, -bend), at(first + step)]; }).flat()];
  return pathProps(rect, points, [MOVE, CURVE | pieces, END_OF_PATH]);
}

function arrowProps(record: OldRecord): ArtProps {
  const ends = inside(record, O.Arrowheads), [start, end] = [0, 1].map((at) => END[ends ? u8(ends, at) : 0] ?? END[1]) as [typeof END[number], typeof END[number]];
  return {
    ...(start[1] && { lineStartArrowhead: ENDS.indexOf(start[0]), lineStartArrowWidth: start[1], lineStartArrowLength: start[2] }),
    ...(end[1] && { lineEndArrowhead: ENDS.indexOf(end[0]), lineEndArrowWidth: end[1], lineEndArrowLength: end[2] }),
  };
}

const FULL = 0, MARGIN_KIND = { wrap: 0, none: 2 } as const;

function writeShape(record: OldRecord, middle: Middle, deck: OldDeck, id: number, child: boolean): Uint8Array | undefined {
  const made = shapeOf(record, middle, deck), look = inside(record, O.Look);
  if (!made) return undefined;
  const place = inside(record, O.Placeholder), content = inside(record, O.Text), text = content && convertText(content, deck.texts), shown = text && (!text.isEmpty || place) ? text : undefined;
  // Angles are counted against the clock.
  const rotation = -(made.isPlaced ? made.angle ?? 0 : look ? i32(look, AT.rotation) : 0) / DEGREE || 0, flips = look && !made.isPlaced ? i32(look, AT.flips) : 0, isBare = look && u8(look, AT.noLine) !== 0 && u8(look, AT.noFill) !== 0;
  const { left, top, right, bottom } = standing(made.rect, rotation), type = made.type === 1 && shown && isBare && !place ? TEXT_BOX : made.type;
  const props: ArtProps = {
    ...(look && { ...lineProps(look), ...(made.type === LINE ? {} : fillProps(look, record, deck)), ...shadowProps(look) }), ...made.props, ...(rotation && { rotation }),
    ...(shown && { anchorText: shown.anchor, WrapText: shown.wraps ? MARGIN_KIND.wrap : MARGIN_KIND.none, fFitShapeToText: shown.grows }),
  };
  const object = pictureOf(record) === undefined ? undefined : deck.object(record), build = child ? undefined : buildOf(record);
  const flags = (made.flags ?? 0) ^ ((flips & 1 ? FLAG.flipH : 0) | (flips & 2 ? FLAG.flipV : 0));
  return writeContainer(SP_CONTAINER, [
    writeRecord(SP, bytes('u4', id, FLAG.anchored | FLAG.typed | flags | (child ? FLAG.child : 0)), { instance: type, version: 2 }), writeProperties(props),
    writeRecord(child ? CHILD_ANCHOR : CLIENT_ANCHOR, child ? bytes('i4', left, top, right, bottom) : bytes('i2', ...[top, left, right, bottom].map(clamp))),
    (place || object !== undefined || build) && writeContainer(CLIENT_DATA, [
      object !== undefined && writeRecord(T.ExObjRef, bytes('u4', object)), build, place && writeRecord(T.Placeholder, bytes('i4 u1 u1 u2', i32(place, 4), placeOf(u8(place, 0)), FULL, 0)),
    ]),
    shown && writeContainer(CLIENT_TEXT, shown.records),
  ]);
}
const CHILD_ANCHOR = 0xf00f;

const KINDS: ReadonlySet<number> = new Set([O.Shape, O.PlaceholderShape, O.Line, O.Freeform, O.Arc]);
const DEEPEST = 30;

const union = (rects: readonly Rect[]): Rect => ({
  left: Math.min(...rects.map(({ left }) => left)), top: Math.min(...rects.map(({ top }) => top)), right: Math.max(...rects.map(({ right }) => right)), bottom: Math.max(...rects.map(({ bottom }) => bottom)),
});

// The shapes of a group are in a list, of one kind or the other.
const membersOf = (group: OldRecord): readonly OldRecord[] => (inside(group, O.Shapes) ?? inside(group, O.List))?.children ?? [];

function boundsOf(record: OldRecord, middle: Middle, deck: OldDeck, depth = 0): Rect[] {
  if (record.type === O.Group) return depth < DEEPEST ? membersOf(record).flatMap((one) => boundsOf(one, middle, deck, depth + 1)) : [];
  const rect = KINDS.has(record.type) ? shapeOf(record, middle, deck)?.rect : undefined;
  return rect ? [rect] : [];
}

function writeAll(list: readonly OldRecord[], middle: Middle, deck: OldDeck, next: () => number, depth: number): Uint8Array[] {
  return list.flatMap((record) => {
    if (KINDS.has(record.type)) return writeShape(record, middle, deck, next(), depth > 0) ?? [];
    if (record.type !== O.Group || depth >= DEEPEST) return [];
    const rects = boundsOf(record, middle, deck);
    if (!rects.length) return [];
    const { left, top, right, bottom } = union(rects), id = next(), build = depth ? undefined : buildOf(record);
    return writeContainer(SPGR_CONTAINER, [
      writeContainer(SP_CONTAINER, [
        writeRecord(SPGR, bytes('i4', left, top, right, bottom), { version: 1 }), writeRecord(SP, bytes('u4', id, FLAG.group | FLAG.anchored | (depth ? FLAG.child : 0)), { version: 2 }),
        writeRecord(depth ? CHILD_ANCHOR : CLIENT_ANCHOR, depth ? bytes('i4', left, top, right, bottom) : bytes('i2', ...[top, left, right, bottom].map(clamp))),
        build && writeContainer(CLIENT_DATA, [build]),
      ]),
      ...writeAll(membersOf(record), middle, deck, next, depth + 1),
    ]);
  });
}

// The drawing of a page: its shapes and its background.
export function writeDrawing(page: OldRecord, middle: Middle, deck: OldDeck): Uint8Array {
  const numbers = deck.numbers.drawing(), next = () => numbers.next(), patriarch = next();
  const behind = inside(page, O.Shape), look = inside(behind, O.Look), shapes = writeAll(inside(page, O.Shapes)?.children ?? [], middle, look ? { ...deck, behind: look } : deck, next, 0);
  const background = behind && look && writeContainer(SP_CONTAINER, [
    writeRecord(SP, bytes('u4', next(), FLAG.background | FLAG.typed), { instance: 1, version: 2 }), writeProperties({ ...fillProps(look, behind, deck), fLine: false, fBackground: true }),
  ]);
  return writeContainer(T.Drawing, [writeContainer(DG_CONTAINER, [
    numbers.record(),
    writeContainer(SPGR_CONTAINER, [
      writeContainer(SP_CONTAINER, [writeRecord(SPGR, new Uint8Array(16), { version: 1 }), writeRecord(SP, bytes('u4', patriarch, FLAG.group | FLAG.patriarch), { version: 2 })]), ...shapes,
    ]),
    background,
  ])]);
}

// Whether a page has the same background as its master: no flag says so. What a solid color has no use for is not cleared.
export function sameBackground(page: OldRecord, master: OldRecord | undefined): boolean {
  const [own, other] = [inside(page, O.Shape), inside(master, O.Shape)] as const, [look, under] = [inside(own, O.Look), inside(other, O.Look)] as const;
  if (!own || !look || !other || !under) return true;
  const kind = u8(look, AT.fillKind), same = (at: number): boolean => i32(look, at) === i32(under, at);
  if (kind !== u8(under, AT.fillKind) || !u8(look, AT.noFill) !== !u8(under, AT.noFill)) return false;
  return kind === FILL.picture ? pictureOf(own) === pictureOf(other) : same(AT.foreground) && (kind === FILL.solid || (same(AT.first) && same(AT.background)));
}
