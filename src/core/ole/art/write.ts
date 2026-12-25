// From our model to the records of the old drawings: the opposite of read.ts. What these cannot say (looks from the
// theme, newer shapes, effects) is there in the nearest way they have, and in full in the DrawingML beside it.
import { resolveColor, type Color, type ColorContext } from '../../color.ts';
import { isSideways } from '../../drawing/geometry/transform.ts';
import type { Drawing, Fill, Frame, Group, Shape } from '../../drawing/model.ts';
import type { Theme } from '../../drawing/theme.ts';
import { fromEmu } from '../../units.ts';
import { bytes, concat, writeContainer, writeRecord } from '../records.ts';
import type { ArtPictureStore } from './blips.ts';
import { isEnough } from './enough.ts';
import { writeMetro } from './metro-write.ts';
import { propertiesOf } from './properties-of.ts';
import { TERTIARY, writeProperties, type ArtProps } from './properties.ts';
import { withoutStyle } from './themed.ts';
import { CHILD_ANCHOR, CONNECTOR_RULE, DG, DG_CONTAINER, DGG, DGG_CONTAINER, SOLVER_CONTAINER, SP, SP_CONTAINER, SPGR, SPGR_CONTAINER, SPLIT_COLORS, type ArtRect, type ShapeFlag } from './shapes.ts';

export interface ArtWriteHost {
  readonly pictures: ArtPictureStore;
  readonly numbers: ArtNumbers;
  readonly colors: ColorContext;                               // what theme colors are, for those that have to be written out
  scheme?(color: Color): number | undefined;                   // the number of a color without changes in the application's scheme
  // The application's records for a shape: its anchor (not for children, which have one already), data and text. `frame`
  // is as anchors want it: a shape on its side with the box it covers.
  records(drawing: Drawing, frame: Frame, child: boolean): readonly Uint8Array[];
  replace?(drawing: Drawing): Drawing | undefined;             // what to write instead of tables, charts and the like
  props?(drawing: Drawing): ArtProps | undefined;              // more properties
  readonly theme?: Theme;                                      // for the looks that styles take from it
  metro?(drawing: Drawing): Drawing;                           // puts DrawingML beside the shapes, and says of what
  // With this only beside those of which the old properties do not say everything: what the numbers of the scheme mean,
  // and whether the application's records say all of a shape's text and, if it is no child, its place.
  readonly enough?: { scheme(index: number): Color | undefined; text(drawing: Drawing, child: boolean): boolean };
}

// ---- numbers of shapes ----

const CLUSTER = 1024;

// Shapes are numbered through the whole file, in clusters of 1024 of which each belongs to one drawing.
export class ArtNumbers {
  readonly #clusters: { readonly drawing: number; used: number }[] = [];
  #shapes = 0;
  #drawings = 0;

  // The numbers for a new drawing.
  drawing(): DrawingNumbers {
    const drawing = ++this.#drawings;
    let cluster: { readonly drawing: number; used: number } | undefined, base = 0, count = 0, last = 0;
    return {
      drawing,
      next: () => {
        if (!cluster || cluster.used >= CLUSTER) {
          this.#clusters.push(cluster = { drawing, used: 0 });
          base = this.#clusters.length * CLUSTER;
        }
        this.#shapes++;
        count++;
        return (last = base + cluster.used++);
      },
      record: () => writeRecord(DG, bytes('u4', count, last), { instance: drawing }),
    };
  }

  // The record for the document, when all drawings are written.
  record(): Uint8Array<ArrayBuffer> {
    const clusters = this.#clusters.flatMap(({ drawing, used }) => [drawing, used]);
    return writeRecord(DGG, bytes('u4', (this.#clusters.length + 1) * CLUSTER, this.#clusters.length + 1, this.#shapes, this.#drawings, ...clusters));
  }
}

export interface DrawingNumbers {
  readonly drawing: number;                // the drawing's own, from 1
  next(): number;
  record(): Uint8Array<ArrayBuffer>;
}

// The drawing group: what the document says for all its drawings. To be made last. The pictures are in it, or, if they
// are to go into another stream at the offset `picturesAt`, given beside it.
export function writeGroupContainer(host: Pick<ArtWriteHost, 'numbers' | 'pictures'>, options: { readonly defaults?: ArtProps; readonly picturesAt?: number } = {}): { readonly container: Uint8Array; readonly pictures: Uint8Array } {
  const { store, pictures } = host.pictures.write(options.picturesAt);
  const colors = writeRecord(SPLIT_COLORS, bytes('u4', 0x0800000d, 0x0800000c, 0x08000017, 0x100000f7), { instance: 4 });
  return { container: writeContainer(DGG_CONTAINER, [host.numbers.record(), store, writeProperties(options.defaults ?? {}), colors]), pictures };
}

// ---- drawings ----

const BITS: Readonly<Record<ShapeFlag, number>> = {
  group: 1, child: 2, patriarch: 4, deleted: 8, ole: 0x10, master: 0x20, flipH: 0x40, flipV: 0x80, connector: 0x100, anchored: 0x200, background: 0x400, typed: 0x800,
};
const shapeRecord = (id: number, type: number, flags: readonly (ShapeFlag | false | undefined)[]): Uint8Array =>
  writeRecord(SP, bytes('u4', id, flags.reduce((bits, flag) => bits | (flag ? BITS[flag] : 0), 0)), { instance: type, version: 2 });

export interface WrittenDrawing {
  readonly container: Uint8Array;
  readonly ids: ReadonlyMap<string, number>;                   // the numbers that the drawings have got
}

export function writeDrawings(drawings: readonly Drawing[], host: ArtWriteHost, background?: ArtProps): WrittenDrawing {
  const numbers = host.numbers.drawing(), ids = new Map<string, number>(), joined: Joined[] = [];
  const patriarch = writeContainer(SP_CONTAINER, [writeRecord(SPGR, new Uint8Array(16), { version: 1 }), shapeRecord(numbers.next(), 0, ['group', 'patriarch'])]);
  const writing: Writing = { host, numbers, ids, joined };
  const shapes = drawings.flatMap((drawing) => writeOne(drawing, writing, false) ?? []);
  const behind = background && writeContainer(SP_CONTAINER, [
    shapeRecord(numbers.next(), 1, ['background', 'typed']), writeProperties({ ...background, fBackground: true }),
  ]);
  const rules = joined.flatMap(({ connector, start, end }, i) => {
    const [from, to] = [start && ids.get(start.shape), end && ids.get(end.shape)];
    return from === undefined && to === undefined ? []
      : [writeRecord(CONNECTOR_RULE, bytes('u4', (i + 1) * 2, from ?? 0, to ?? 0, connector, start && from ? start.site : 0xffffffff, end && to ? end.site : 0xffffffff), { version: 1 })];
  });
  const container = writeContainer(DG_CONTAINER, [
    numbers.record(), writeContainer(SPGR_CONTAINER, [patriarch, ...shapes]), behind, rules.length > 0 && writeContainer(SOLVER_CONTAINER, rules, rules.length),
  ]);
  return { container, ids };
}

// One shape alone, as pictures in the lines of a Word document are: its container, with its picture's entry behind it.
// `host.pictures` has to be a store that is new.
export function writeSingle(drawing: Drawing, host: ArtWriteHost, id: number): Uint8Array {
  const numbers: DrawingNumbers = { drawing: 0, next: () => id, record: () => new Uint8Array() };
  const container = writeOne(drawing, { host, numbers, ids: new Map(), joined: [] }, false) ?? new Uint8Array();
  return concat([container, ...host.pictures.entries()]);
}

interface Joined { readonly connector: number; readonly start?: { readonly shape: string; readonly site: number }; readonly end?: { readonly shape: string; readonly site: number } }
interface Writing {
  readonly host: ArtWriteHost;
  readonly numbers: DrawingNumbers;
  readonly ids: Map<string, number>;
  readonly joined: Joined[];
  readonly groupFill?: Fill;
  readonly described?: boolean;            // the DrawingML beside the group says what is in it: a table, a chart
}

const NOWHERE: Frame = { x: 0, y: 0, width: 0, height: 0 };

function writeOne(given: Drawing, writing: Writing, child: boolean): Uint8Array | undefined {
  const { host, numbers, ids } = writing;
  const shown = host.replace ? host.replace(given) : given;
  if (!shown) return undefined;
  const drawing = host.theme ? withoutStyle(shown, host.theme) : shown;
  const id = numbers.next();
  ids.set(given.id, id);
  const frame = withText(drawing, drawing.frame ?? NOWHERE);
  if (drawing.type === 'group') return writeGroup(drawing, given, frame, id, writing, child);
  const { type, props, upsideDown } = propertiesOf(drawing, host, writing.groupFill);
  const flipV = upsideDown ? !frame.flipV : frame.flipV, turned = turn(frame, flipV), anchor = toAnchor(frame, turned);
  const connector = drawing.type === 'shape' ? drawing.connector : undefined;
  if (connector) writing.joined.push({ connector: id, ...connector });
  const flags = ([child && 'child', frame.flipH && 'flipH', flipV && 'flipV', connector && 'connector', 'anchored', 'typed', drawing.type === 'object' && 'ole'] as const).filter((flag) => flag !== false && flag !== undefined);
  const all = { ...turned, ...props, ...host.props?.(given) };
  const needed = host.metro && !writing.described && !(host.enough?.text(given, child) && isEnough(given, { type, flags, props: all, box: anchor }, host.enough.scheme));
  const metro = needed && writeMetro(filled(host.metro!(given), writing.groupFill), host.pictures.media);
  return writeContainer(SP_CONTAINER, [
    shapeRecord(id, type, flags), ...writeTables({ ...all, ...(metro && { metroBlob: metro }) }),
    child && writeAnchor(anchor), ...host.records(given, anchor, child),
  ]);
}

// The DrawingML of a shape stands alone: there is no group around it whose fill it could take.
const filled = (drawing: Drawing, fill: Fill | undefined): Drawing =>
  (fill && (drawing.type === 'shape' || drawing.type === 'picture') && drawing.fill?.type === 'group' ? { ...drawing, fill } : drawing);

// `given` is what is shown as a group, when that is something else.
function writeGroup(group: Group, given: Drawing, frame: Frame, id: number, writing: Writing, child: boolean): Uint8Array {
  const { host } = writing, { type: _, props } = propertiesOf(group, host), turned = turn(frame, frame.flipV), anchor = toAnchor(frame, turned), { inner } = group;
  const metro = given.type !== 'group' && host.metro && writeMetro(host.metro(given), host.pictures.media);
  const own = writeContainer(SP_CONTAINER, [
    writeRecord(SPGR, bytes('i4', ...sides(inner.width && inner.height ? inner : frame)), { version: 1 }),
    shapeRecord(id, 0, ['group', child && 'child', frame.flipH && 'flipH', frame.flipV && 'flipV', 'anchored']),
    ...writeTables({ ...turned, ...props, ...host.props?.(given), ...(metro && { metroBlob: metro }) }),
    child && writeAnchor(anchor), ...host.records(given, anchor, child),
  ]);
  const within: Writing = { ...writing, ...(metro && { described: true }), ...(group.fill && group.fill.type !== 'group' && { groupFill: group.fill }) };
  return writeContainer(SPGR_CONTAINER, [own, ...group.children.flatMap(textApart).map((each) => writeOne(each, within, true))]);
}

// In diagrams text has a place that is not that of its shape. Old shapes know no such thing: it gets a box of its own.
function textApart(drawing: Drawing): Drawing[] {
  if (drawing.type !== 'shape' || !drawing.textFrame || !drawing.text) return [drawing];
  const { text, body, listStyle, textFrame, ...shape } = drawing, { style, frame } = shape, { rotation = 0, ...place } = textFrame;
  const box: Shape = {
    type: 'shape', id: `${drawing.id}:text`, textBox: true, frame: { ...place, rotation: (rotation + (frame?.rotation ?? 0)) % 360 }, geometry: { preset: 'rect' },
    fill: { type: 'none' }, line: { fill: { type: 'none' } }, effects: {}, text, ...(body && { body }), ...(listStyle && { listStyle }), ...(style && { style }),
  };
  return [shape, box];
}

// What came with Office 2007 goes into a table of its own, for older versions stop at properties they do not know.
const NEWER: ReadonlySet<string> = new Set<keyof ArtProps>([
  'fillColorExt', 'fillColorExtMod', 'fillBackColorExt', 'fillBackColorExtMod', 'lineColorExt', 'lineColorExtMod', 'lineBackColorExt', 'lineBackColorExtMod',
  'shadowColorExt', 'shadowColorExtMod', 'shadowHighlightExt', 'shadowHighlightExtMod', 'shadowSoftness', 'metroBlob', 'tableProperties', 'tableRowProperties',
  'pctHoriz', 'pctVert', 'pctHorizPos', 'pctVertPos', 'sizerelh', 'sizerelv',
]);

function writeTables(props: ArtProps): Uint8Array[] {
  const entries = Object.entries(props), newer = entries.filter(([name]) => NEWER.has(name));
  return [writeProperties(Object.fromEntries(entries.filter(([name]) => !NEWER.has(name)))), ...(newer.length ? [writeProperties(Object.fromEntries(newer), TERTIARY)] : [])];
}

// ---- frames ----

const turn = ({ rotation = 0, flipH }: Frame, flipV: boolean | undefined): ArtProps => (rotation ? { rotation: !flipH !== !flipV ? 360 - rotation : rotation } : {});

// `turned` is the angle in the file.
function toAnchor(frame: Frame, turned: ArtProps): Frame {
  if (!isSideways(turned.rotation)) return frame;
  const { x, y, width, height } = frame;
  return { ...frame, x: x + (width - height) / 2, y: y + (height - width) / 2, width: height, height: width };
}

// Mirrored from top to bottom, a shape takes its text with it in DrawingML, but not in the old drawings. As this is the same
// as to mirror it sideways and turn it by half, there is always a way in which the text comes out as it should.
function withText(drawing: Drawing, frame: Frame): Frame {
  if (drawing.type !== 'shape' || !drawing.text) return frame;
  const { rotation = 0, flipH = false, flipV = false } = frame, isUpright = drawing.body?.rotation === 180;
  return flipV === isUpright ? frame : { ...frame, rotation: (rotation + 180) % 360, flipH: !flipH, flipV: !flipV };
}

const sides = ({ x, y, width, height }: Frame): [number, number, number, number] => [fromEmu(x), fromEmu(y), fromEmu(x + width), fromEmu(y + height)];
const writeAnchor = (frame: Frame): Uint8Array => writeRecord(CHILD_ANCHOR, bytes('i4', ...sides(frame)));

export const rectOf = (frame: Frame): ArtRect => {
  const [left, top, right, bottom] = sides(frame);
  return { left, top, right, bottom };
};

export const rgbOf = (color: Color, { colors }: Pick<ArtWriteHost, 'colors'>): readonly number[] => resolveColor(color, colors);
