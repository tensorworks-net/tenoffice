// From the records of a drawing to our model. The application gives what only it knows, its colors, where shapes are and
// what their text is, and may change what comes out.
import { withBackdrop } from '../../drawing/backdrop.ts';
import { resolveColor } from '../../color.ts';
import { equal } from '../../equal.ts';
import { CONNECTORS } from '../../drawing/geometry/old-shapes.ts';
import { isSideways } from '../../drawing/geometry/transform.ts';
import type { Connector, Drawing, Fill, Frame, Group, ImageFill, Picture, Shape, ShapeLook } from '../../drawing/model.ts';
import type { XmlElement } from '../../package/xml.ts';
import { isParagraph } from '../../text/text.ts';
import { findRecord, records, type OleRecord } from '../records.ts';
import type { ArtPictures } from './blips.ts';
import { readDepth } from './depth.ts';
import type { LookContext } from './fill.ts';
import { BACKGROUND, readFill, readImage } from './fill.ts';
import { readGeometry } from './geometry.ts';
import { readLine, readShadow } from './line.ts';
import { readMetro } from './metro.ts';
import { PRIMARY, readProperties, TERTIARY, type ArtProps } from './properties.ts';
import { allShapes, CLIENT_TEXT, type ArtDrawing, type ArtRect, type ArtShape } from './shapes.ts';
import { isWordArt, readBody, toWordArt } from './text.ts';

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly isOwn?: boolean;               // of the shape before it is turned, even if it lies on its side: in a line there is no anchor
}

export interface ArtHost extends LookContext {
  readonly pictures: ArtPictures;
  readonly defaults?: ArtProps;                                // of the drawing group, see `readDefaults`
  // Where a shape is as the application's anchor says, in points; before it is turned or, if it lies on its side, after:
  // that is how the files have it, and is dealt with here. Children of groups have an anchor of their own instead.
  box(shape: ArtShape): Box | undefined;
  // The properties of the shape that this one was made from (hspMaster), if they are to be looked at.
  master?(shape: ArtShape): ArtProps | undefined;
  // Whether what the shape does not say is to be left open, for something else says it: a placeholder's.
  inherits?(shape: ArtShape): boolean;
  // Adds what the application's records say: text, links, what the picture stands for. Undefined leaves the shape out.
  finish?(drawing: Drawing, shape: ArtShape, known?: Drawing): Drawing | undefined; // `known`: what its DrawingML says by itself
  id?(shape: ArtShape): string;                                // default: the shape's number
  readonly plain?: boolean;                                    // looks at the old properties only, not at the DrawingML beside them
  readonly goesByOld?: boolean;                                // the DrawingML counts only as long as the old properties do not say otherwise
  readonly knows?: (root: XmlElement) => boolean;              // which DrawingML beside them the program reads: not all that another has put there
  // Whether text is turned over with a shape that is mirrored from top to bottom, as in PowerPoint and in DrawingML. In Word
  // and Excel it stayed as it was.
  readonly turnsText?: boolean;
}

// What the document says for all its shapes: the properties in the drawing group.
export const readDefaults = (group: OleRecord | undefined): ArtProps => (group
  ? Object.assign({}, ...[PRIMARY, TERTIARY].map((type) => findRecord(records(group), type)).map((record) => record && readProperties(record))) as ArtProps : {});

export function readDrawings(drawing: ArtDrawing, host: ArtHost): Drawing[] {
  const ids = numberShapes(drawing.shapes, host), connections = new Map(drawing.connections.map((rule) => [rule.connector, rule]));
  const nameOf = (id: number): string | undefined => ids.byNumber.get(id);
  const connector = (shape: ArtShape): Connector => {
    const rule = connections.get(shape.id), start = rule && nameOf(rule.start), end = rule && nameOf(rule.end);
    return { ...(start && { start: { shape: start, site: site(rule!.startSite) } }), ...(end && { end: { shape: end, site: site(rule!.endSite) } }) };
  };
  const reading: Reading = { host, connector, id: (shape) => ids.byShape.get(shape) ?? String(shape.id) };
  return drawing.shapes.flatMap((shape) => readOne(shape, host.box(shape), reading) ?? []);
}

const site = (index: number): number => (index < 0x10000 ? index : 0);

// One shape that stands alone, such as a picture in a line of text or a background.
export const readSingle = (shape: ArtShape, host: ArtHost): Drawing | undefined =>
  readOne(shape, host.box(shape), { host, connector: () => ({}), id: () => host.id?.(shape) ?? String(shape.id) });

// How a shape is filled and lined, for what is not a drawing: the background of a slide.
export function readLook(shape: ArtShape, host: ArtHost): ShapeLook {
  const props = allProperties(shape, host);
  return lookOf(shape, props, host, undefined, host.inherits?.(shape) ?? false);
}

interface Reading {
  readonly host: ArtHost;
  readonly connector: (shape: ArtShape) => Connector;
  readonly id: (shape: ArtShape) => string;
}

// Numbers are unique in sound files.
function numberShapes(shapes: readonly ArtShape[], host: ArtHost): { readonly byNumber: Map<number, string>; readonly byShape: Map<ArtShape, string> } {
  const byNumber = new Map<number, string>(), byShape = new Map<ArtShape, string>(), taken = new Set<string>();
  const all = [...allShapes(shapes)];
  let free = all.reduce((most, { id }) => Math.max(most, id), 0) + 1;
  for (const shape of all) {
    let id = host.id?.(shape) ?? String(shape.id);
    while (taken.has(id) || id === '0') id = String(free++);
    taken.add(id);
    byShape.set(shape, id);
    if (!byNumber.has(shape.id)) byNumber.set(shape.id, id);
  }
  return { byNumber, byShape };
}

const allProperties = (shape: ArtShape, host: ArtHost): ArtProps => ({ ...host.defaults, ...host.master?.(shape), ...shape.props });

// ---- frames ----

// A shape on its side has the box that it covers in its anchor, about the same middle: which it is on goes by the angle in
// the file. It is turned first and mirrored after that; in DrawingML it is the other way round.
function toFrame(box: Box, shape: ArtShape, props: ArtProps): Frame {
  const mirrored = shape.flags.has('flipH') !== shape.flags.has('flipV'), degrees = Math.round((props.rotation ?? 0) * 1000) / 1000;
  const rotation = (((mirrored ? -degrees : degrees) % 360) + 360) % 360, { x, y, width, height } = box;
  const own = !box.isOwn && isSideways(degrees) ? { x: x + (width - height) / 2, y: y + (height - width) / 2, width: height, height: width } : { x, y, width, height };
  return { ...own, ...(rotation && { rotation }), ...(shape.flags.has('flipH') && { flipH: true }), ...(shape.flags.has('flipV') && { flipV: true }) };
}

// Children are given in the size they are shown in, so the inner coordinates of a group are the outer ones.
function childBox({ childAnchor }: ArtShape, inner: ArtRect, frame: Frame): Box | undefined {
  if (!childAnchor) return undefined;
  const scaleX = frame.width / (inner.right - inner.left || 1), scaleY = frame.height / (inner.bottom - inner.top || 1);
  const [left, right] = [childAnchor.left, childAnchor.right].map((x) => frame.x + (x - inner.left) * scaleX) as [number, number];
  const [top, bottom] = [childAnchor.top, childAnchor.bottom].map((y) => frame.y + (y - inner.top) * scaleY) as [number, number];
  return { x: Math.min(left, right), y: Math.min(top, bottom), width: Math.abs(right - left), height: Math.abs(bottom - top) };
}

// ---- drawings ----

// `within`: what the DrawingML of the group around it says of it.
function readOne(shape: ArtShape, box: Box | undefined, reading: Reading, within?: Drawing): Drawing | undefined {
  const { host } = reading, props = allProperties(shape, host);
  const frame = box && toFrame(box, shape, props);
  const beside = !host.plain && shape.props.metroBlob ? readMetro(shape.props.metroBlob, host.pictures, undefined, host.knows) : within;
  const known = host.goesByOld && beside?.type === 'shape' && !shape.children && disagree(beside, readShape(shape, frame, props, reading)) ? undefined : beside;
  const drawing = known && known.type !== 'group' ? withKnown(withPicture(withLines(known, shape.props), props, host), shape, known.frame ? frame : readShape(shape, frame, props, reading).frame, reading)
    : shape.children ? readGroup(shape, frame, props, reading, known?.type === 'group' ? known : undefined) : readShape(shape, frame, props, reading);
  return host.finish ? host.finish(drawing, drawing.type === 'shape' && shape.children ? withTextOf(shape, shape.children) : shape, known) : drawing;
}

// Word shows shapes in .doc and .rtf by their old properties alone, also in files of its own. What it puts beside a text box of an old
// document is often what any new one looks like: white, with a thin black line, as high as its text (asked of Word 2021 with 14
// documents). Here the DrawingML counts, or glows and the like would be lost, but not where both can say something and do not agree.
function disagree(known: Shape, old: Shape | Picture): boolean {
  if (old.type !== 'shape') return false;
  const [fill, line] = [{ known: known.fill, old: old.fill }, { known: known.line?.fill, old: old.line?.fill }], hasStyle = known.style !== undefined;
  if (!(hasStyle && !fill.known) && (isSeen(fill.known) !== isSeen(fill.old) || areOther(fill.known, fill.old) || (fill.known?.type === 'gradient' && fill.old?.type === 'solid'))) return true;
  if (!(hasStyle && !line.known) && (isSeen(line.known) !== isSeen(line.old) || areOther(line.known, line.old))) return true;
  if (isSeen(line.known) && known.line?.width !== undefined && Math.abs(known.line.width - (old.line?.width ?? USUAL_LINE)) > 0.05) return true;
  return (known.body?.fit?.type === 'shape') !== (old.body?.fit?.type === 'shape');
}
const USUAL_LINE = 0.75, SAME = 8;
const isSeen = (fill: Fill | undefined): boolean => fill !== undefined && fill.type !== 'none';
function areOther(one: Fill | undefined, other: Fill | undefined): boolean {
  if (one?.type !== 'solid' || other?.type !== 'solid' || !('rgb' in one.color) || !('rgb' in other.color)) return false;
  const [a, b] = [resolveColor(one.color), resolveColor(other.color)];
  return [0, 1, 2].some((i) => Math.abs(a[i]! - b[i]!) > SAME);
}

// DrawingML has no word for WordArt whose form is filled by whole lines. The old properties beside it say so.
function withLines(known: Drawing, { gtextUNICODE, gtextFShrinkFit }: ArtProps): Drawing {
  if (known.type !== 'shape' || !known.body?.warp || !known.text || gtextUNICODE === undefined || gtextFShrinkFit !== false) return known;
  return { ...known, body: { ...known.body, fullLines: true }, text: { blocks: known.text.blocks.map((block) => (isParagraph(block) ? { ...block, props: { ...block.props, lineHeight: 'fonts' } } : block)) } };
}

// PowerPoint leaves a picture out of the DrawingML if the old properties have it just as it is.
function withPicture(known: Drawing, props: ArtProps, host: ArtHost): Drawing {
  const isMissing = (image: ImageFill | undefined): boolean => image?.media === undefined && image?.url === undefined;
  if (known.type === 'picture' && isMissing(known.image)) {
    const { media, url } = readImage(props, host);
    return { ...known, image: { ...known.image, ...(media !== undefined && { media }), ...(url !== undefined && { url }) } };
  }
  return known.type === 'shape' && known.fill?.type === 'image' && isMissing(known.fill) ? { ...known, fill: withFillOf(known.fill, readFill(props, host)) } : known;
}
const withFillOf = (known: ImageFill, old: Fill): ImageFill => (old.type === 'image' && old.media !== undefined ? { ...known, media: old.media } : known);

// A shape that older versions could not draw is a group for them, of a picture of it and a text box with its text.
function withTextOf(shape: ArtShape, children: readonly ArtShape[]): ArtShape {
  const box = children.find(({ host, props: { lTxid } }) => lTxid !== undefined || host.some(({ type }) => type === CLIENT_TEXT));
  if (!box) return shape;
  const { lTxid } = box.props, { children: _, ...alone } = shape;
  return { ...alone, props: { ...shape.props, ...(lTxid !== undefined && { lTxid }) }, host: [...shape.host.filter(({ type }) => type !== CLIENT_TEXT), ...box.host.filter(({ type }) => type === CLIENT_TEXT)] };
}

const CLOSE = 0.2; // points: how much the whole numbers of an anchor may be off
const SLACK = 0.5, ASIDE = 5, OUTSIDE = 50; // points too

// What older versions cannot draw is a picture for them, or a group of them. Lines, shadows and what else stands out are in its box, which is
// larger for that than the one in the DrawingML, and it need not be turned. So the size is the one there. The place is too, unless an older
// version has moved the shape, or it is in a group: the box of that is larger as well, and its children are aside by a few points.
function frameInside(box: Frame, known: Drawing & { readonly frame: Frame }, { type, children, childAnchor }: ArtShape): Frame | undefined {
  const { frame } = known, isPicture = type === PICTURE, right = box.width - frame.width, below = box.height - frame.height;
  if (known.type === 'group' || (known.type === 'table' && !isPicture) || (known.type === 'shape' && !isPicture && !children)) return undefined;
  const middle = { ...frame, x: box.x + right / 2, y: box.y + below / 2 };
  if (((box.rotation ?? 0) - (frame.rotation ?? 0)) % 360) return Math.abs(middle.x - frame.x) < ASIDE && Math.abs(middle.y - frame.y) < ASIDE ? frame : undefined;
  const isInside = Math.min(frame.x - box.x, frame.y - box.y, right - frame.x + box.x, below - frame.y + box.y) > (known.type === 'picture' ? CLOSE : -SLACK);
  if (Math.min(right, below) < -SLACK || Math.max(right, below) > OUTSIDE) return undefined;
  if (isInside && !childAnchor) return frame;
  return known.type === 'picture' ? undefined : middle; // a picture may be one for them as well, and made larger
}

function withKnown(known: Drawing, shape: ArtShape, frame: Frame | undefined, { id, connector }: Reading): Drawing {
  const { wzName: name, wzDescription: description, metroBlob } = shape.props; // which Word's DrawingML leaves to them
  const isExact = known.frame && frame && !shape.childAnchor && (['x', 'y', 'width', 'height'] as const).every((side) => Math.abs(known.frame![side] - frame[side]) < CLOSE);
  const inside = !isExact && frame && metroBlob && known.frame && frameInside(frame, { ...known, frame: known.frame }, shape);
  const placed = isExact || !frame ? known
    : { ...known, frame: inside || (known.frame ? { ...known.frame, x: frame.x, y: frame.y, width: frame.width, height: frame.height } : frame) } as Drawing;
  return { ...(name && { name }), ...(description && { description }), ...placed, id: id(shape), ...(placed.type === 'shape' && placed.connector && { connector: connector(shape) }), ...(shape.props.fHidden && { hidden: true }) } as Drawing;
}

function readGroup(shape: ArtShape, frame: Frame | undefined, props: ArtProps, reading: Reading, known: Group | undefined): Group {
  const { inner } = shape, { rotation: _, flipH: __, flipV: ___, ...outer } = frame ?? { x: 0, y: 0, width: 0, height: 0 };
  // Without inner coordinates those of the children are taken to be the page's. A group of one straight line has them, though not across.
  const coordinates = inner && (inner.right !== inner.left || inner.bottom !== inner.top) ? inner
    : { left: outer.x, top: outer.y, right: outer.x + (outer.width || 1), bottom: outer.y + (outer.height || 1) };
  // The first may be what is behind the others (`withBackdrop`), or only keep the room around them (`fillGroup`).
  const all = shape.children!, isBehind = known !== undefined && (withBackdrop(known) !== known.children || (all[0] !== undefined && isRoom(all[0], inner)));
  const shown = isBehind && known.children.length === all.length - 1 ? all.slice(1) : all, same = known?.children.length === shown.length ? known.children : [];
  // Some writers give children the anchor that shapes on the page have, and that is where they are.
  const children = shown.flatMap((child, i) => readOne(child, childBox(child, coordinates, outer) ?? reading.host.box(child), reading, same[i]) ?? []);
  return {
    type: 'group', ...describe(shape, props, reading), ...(frame && { frame }), inner: outer,
    ...(known?.fill && { fill: known.fill }), ...(known?.effects && { effects: known.effects }), ...(known?.background && { background: known.background }), children,
  };
}

const isRoom = ({ props, childAnchor, children }: ArtShape, inner: ArtRect | undefined): boolean => !children && props.fFilled === false && props.fLine === false && props.lTxid === undefined && equal(childAnchor, inner);

const PICTURE = 75, LINE = 20, CONTROL = 201, TEXT_BOX = 202;

function readShape(shape: ArtShape, frame: Frame | undefined, props: ArtProps, reading: Reading): Shape | Picture {
  const { host } = reading, inherits = host.inherits?.(shape) ?? false;
  const common = describe(shape, props, reading), look = lookOf(shape, props, host, frame, inherits);
  if (shape.type === PICTURE || (props.pib !== undefined && props.pib !== 0)) {
    const image = readImage(props, host);
    if (shape.type === PICTURE || image.media !== undefined || image.url !== undefined) {
      const { geometry, fill, line, ...rest } = look, plain = geometry && 'preset' in geometry && geometry.preset === 'rect';
      const seen = { ...(fill && (inherits || fill.type !== 'none') && { fill }), ...(line && (inherits || line.fill?.type !== 'none') && { line }) }; // by itself a picture has neither
      return { type: 'picture', ...common, ...(frame && { frame }), image, ...rest, ...seen, ...(!plain && geometry && { geometry }) };
    }
  }
  const { upsideDown, ...looks } = look;
  const turned = upsideDown ? !frame?.flipV : frame?.flipV;
  const { flipV: _, ...unturned } = frame ?? { x: 0, y: 0, width: 0, height: 0 };
  const lettered = isWordArt(shape.type, props), written = !lettered && (props.lTxid !== undefined || shape.host.some(({ type }) => type === CLIENT_TEXT));
  const isOver = written && (turned ?? false) !== (host.turnsText === true && shape.flags.has('flipV')); // it would be in DrawingML, but is not here
  const { rotation: lies = 0, ...place } = readBody(inherits ? shape.props : props), rotation = isOver ? 180 - lies : written || lettered ? lies : 0;
  const body = { ...place, ...(rotation && { rotation }) };
  const result: Shape = {
    type: 'shape', ...common, ...(frame && { frame: { ...unturned, ...(turned && { flipV: true }) } }), ...looks,
    ...((CONNECTORS.has(shape.type) || shape.flags.has('connector')) && { connector: reading.connector(shape) }),
    ...(shape.type === TEXT_BOX && { textBox: true }),
    // What it is filled with otherwise stays, for tables and documents that have no such background.
    ...(props.fillType === BACKGROUND && looks.fill && looks.fill.type !== 'none' && { backgroundFill: true }),
    ...(Object.keys(body).length && { body }),
  };
  return lettered ? toWordArt(result, shape.type, props, frame) : result;
}

const LOCKS = {
  fLockAgainstGrouping: 'group', fLockAspectRatio: 'aspect', fLockPosition: 'move', fLockRotation: 'rotate', fLockAgainstSelect: 'select', fLockText: 'text',
  fLockVertices: 'points', fLockAdjustHandles: 'adjust', fLockShapeType: 'shapeType', fLockCropping: 'crop', fLockAgainstUngrouping: 'ungroup',
} as const;

const WITHOUT_TEXT = new Set([PICTURE, LINE]);

function describe(shape: ArtShape, props: ArtProps, { id }: Reading): Pick<Drawing, 'id' | 'name' | 'description' | 'hidden' | 'locks'> {
  const textless = shape.children !== undefined || WITHOUT_TEXT.has(shape.type) || CONNECTORS.has(shape.type) || shape.flags.has('ole');
  const locks = Object.entries(LOCKS).flatMap(([name, lock]) => (props[name as keyof typeof LOCKS] && !(lock === 'text' && textless) ? [lock] : []));
  return {
    id: id(shape), ...(shape.props.wzName && { name: shape.props.wzName }), ...(shape.props.wzDescription && { description: shape.props.wzDescription }),
    ...(shape.props.fHidden && { hidden: true }), ...(locks.length && { locks }),
  };
}

// ---- looks ----

const BLACK_WHITE = ['clr', 'auto', 'gray', 'ltGray', 'invGray', 'grayWhite', 'blackGray', 'blackWhite', 'black', 'white', 'hidden'];
const UNFILLED: ReadonlySet<number> = new Set([19, LINE, ...CONNECTORS, PICTURE, 85, 86, 87, 88, 185, 186]);
const NO_SHADOW = {};

const says = (props: ArtProps, words: RegExp): boolean => Object.keys(props).some((name) => words.test(name));

function lookOf(shape: ArtShape, props: ArtProps, host: ArtHost, frame: Frame | undefined, inherits: boolean): ShapeLook & { readonly upsideDown?: true } {
  const found = !inherits || shape.type > 1 || shape.props.pVertices ? readGeometry(shape.type, props, frame) : undefined;
  const said = (words: RegExp): boolean => !inherits || says(shape.props, words);
  // Pictures are bare unless they say otherwise themselves, whatever holds for the other shapes.
  const own = shape.type === PICTURE ? { ...host.master?.(shape), ...shape.props } : props;
  // Whatever they say, some shapes may not be filled or have a line: controls by their type, which mostly say that they have one.
  const may = shape.type !== CONTROL, filled = (own.fFilled ?? !UNFILLED.has(shape.type)) && (own.fFillOK ?? may), lined = (own.fLine ?? shape.type !== PICTURE) && (own.fLineOK ?? may);
  const mode = props.bWMode === undefined ? undefined : BLACK_WHITE[props.bWMode];
  const shadow = said(/^f?shadow/i) && (own.fShadow ? readShadow(props, host) : props.fShadow === false && shape.props.fShadow === false && inherits ? NO_SHADOW : undefined);
  const depth = said(/^f?c?3D/) && readDepth(props, host.scheme);
  return {
    ...found,
    ...(said(/^f(ill|Filled)/) && { fill: filled ? readFill(props, host) : { type: 'none' } }),
    ...(said(/^(line|fLine|fInsetPen$)/) && { line: lined ? readLine(props, host) : { fill: { type: 'none' } } }),
    ...(shadow && { effects: shadow }), ...(depth && { scene3d: depth }),
    ...(mode && mode !== 'auto' && { blackWhite: mode }),
  };
}
