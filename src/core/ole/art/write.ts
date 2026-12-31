// From our model to the records of the old drawings: the opposite of read.ts. What these cannot say (looks from the
// theme, newer shapes, effects) is there in the nearest way they have, and in full in the DrawingML beside it.
import type { Color, ColorContext } from '../../color.ts';
import { textApart, withBackdrop } from '../../drawing/backdrop.ts';
import type { Drawing, Fill, Frame, Group, TextBody } from '../../drawing/model.ts';
import type { FindDiagram } from '../../drawing/ooxml/diagrams.ts';
import type { Theme } from '../../drawing/theme.ts';
import { fromEmu } from '../../units.ts';
import { bytes, concat, writeContainer, writeRecord } from '../records.ts';
import type { ArtPictureStore } from './blips.ts';
import { isEnough } from './enough.ts';
import { toAnchor, turn, withText } from './frames.ts';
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
  // is as anchors want it: a shape on its side with the box it covers. The assigned shape number is unique even when
  // several children of a Word drawing group arrived with the same id.
  records(drawing: Drawing, frame: Frame, child: boolean, id: number): readonly Uint8Array[];
  replace?(drawing: Drawing): Drawing | undefined;             // what to write instead of tables, charts and the like
  props?(drawing: Drawing): ArtProps | undefined;              // more properties
  readonly turnsText?: boolean;                                // text is turned over with its shape, see `ArtHost`
  readonly theme?: Theme;                                      // for the looks that styles take from it
  // Puts DrawingML beside the shapes: that of the drawing it gives, or what it has written itself.
  metro?(drawing: Drawing): Drawing | Uint8Array | undefined;
  readonly diagram?: FindDiagram | undefined;                  // lays out diagrams that were edited, for the DrawingML
  // With this only beside those of which the old properties do not say everything: what the numbers of the scheme mean,
  // and whether the application's records say all of a shape's text, or of an object's data and what a picture plays, and, if
  // it is no child, its place. `body` is what its texts are like without anything saying so.
  readonly enough?: { scheme(index: number): Color | undefined; text(drawing: Drawing, child: boolean): boolean; readonly body?: (read?: TextBody) => TextBody };
}

// ---- numbers of shapes ----

const CLUSTER = 1024;
const members = (group: Group): Drawing[] => withBackdrop(group).flatMap(textApart);

// Shapes are numbered through the whole file, in clusters of 1024 of which each belongs to one drawing.
export class ArtNumbers {
  readonly #clusters: { readonly drawing: number; used: number }[] = [];
  #shapes = 0;
  #drawings = 0;

  // Word links text boxes by the number of the next shape, even if it lies further up in the drawing. Where the
  // host's replacements keep the same tree, the numbers follow the patriarch in order through all groups.
  upcoming(drawings: readonly Drawing[]): ReadonlyMap<Drawing, number> {
    const ids = new Map<Drawing, number>();
    let last = (this.#clusters.length + 1) * CLUSTER;
    const visit = (drawing: Drawing): void => {
      ids.set(drawing, ++last);
      if (drawing.type === 'group') members(drawing).forEach(visit);
    };
    drawings.forEach(visit);
    return ids;
  }

  // The numbers for a new drawing.
  drawing(): DrawingNumbers {
    const drawing = ++this.#drawings;
    let cluster: { readonly drawing: number; used: number } | undefined, base = 0, count = 0, last = 0;
    return {
      drawing,
      next: (isCounted = true) => {
        if (!cluster || cluster.used >= CLUSTER) {
          this.#clusters.push(cluster = { drawing, used: 0 });
          base = this.#clusters.length * CLUSTER;
        }
        this.#shapes++;
        if (isCounted) count++;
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
  next(isCounted?: boolean): number;       // the background is not counted among a drawing's shapes
  record(): Uint8Array<ArrayBuffer>;
}

const MENU_COLORS = [0x0800000d, 0x0800000c, 0x08000017, 0x100000f7]; // of fills, lines, shadows and depth, as Word and Excel have them

// The drawing group: what the document says for all its drawings. To be made last. The pictures are in it, or, if they
// are to go into another stream at the offset `picturesAt`, given beside it.
export function writeGroupContainer(host: Pick<ArtWriteHost, 'numbers' | 'pictures'>, options: { readonly defaults?: ArtProps; readonly picturesAt?: number; readonly menuColors?: readonly number[] } = {}): { readonly container: Uint8Array; readonly pictures: Uint8Array } {
  const { store, pictures } = host.pictures.write(options.picturesAt);
  const colors = writeRecord(SPLIT_COLORS, bytes('u4', ...options.menuColors ?? MENU_COLORS), { instance: 4 });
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
    shapeRecord(numbers.next(false), 1, ['background', 'typed']), ...writeTables({ ...background, fBackground: true }),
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
  if (drawing.type === 'group') return writeGroup(drawing, given, drawing.frame ?? NOWHERE, id, writing, child);
  const { type, props, upsideDown = false } = propertiesOf(drawing, host, writing.groupFill);
  const { frame, props: lies } = withText(drawing, drawing.frame ?? NOWHERE, host.turnsText ? upsideDown : undefined);
  const flipV = upsideDown ? !frame.flipV : frame.flipV, turned = turn(frame, flipV), anchor = toAnchor(frame, turned);
  const connector = drawing.type === 'shape' ? drawing.connector : undefined;
  if (connector) writing.joined.push({ connector: id, ...connector });
  const flags = ([child && 'child', frame.flipH && 'flipH', flipV && 'flipV', connector && 'connector', 'anchored', 'typed', drawing.type === 'object' && 'ole'] as const).filter((flag) => flag !== false && flag !== undefined);
  const all = { ...turned, ...props, ...lies, ...host.props?.(given) };
  const needed = host.metro && !writing.described && !(host.enough?.text(given, child) && isEnough(given, { type, flags, props: all, box: anchor, turnsText: host.turnsText }, { ...host.enough, pictures: host.pictures }));
  const metro = needed ? metroOf(host, given, (known) => writeMetro(filled(known, writing.groupFill), host.pictures.media, all)) : undefined;
  return writeContainer(SP_CONTAINER, [
    shapeRecord(id, type, flags), ...writeTables({ ...all, ...(metro && { metroBlob: metro }) }),
    child && writeAnchor(anchor), ...host.records(given, anchor, child, id),
  ]);
}

function metroOf(host: ArtWriteHost, drawing: Drawing, write: (known: Drawing) => Uint8Array | undefined): Uint8Array | undefined {
  const known = host.metro?.(drawing);
  return known instanceof Uint8Array || !known ? known : write(known);
}

// The DrawingML of a shape stands alone: there is no group around it whose fill it could take.
const filled = (drawing: Drawing, fill: Fill | undefined): Drawing =>
  (fill && (drawing.type === 'shape' || drawing.type === 'picture') && drawing.fill?.type === 'group' ? { ...drawing, fill } : drawing);

// `given` is what is shown as a group, when that is something else.
function writeGroup(group: Group, given: Drawing, frame: Frame, id: number, writing: Writing, child: boolean): Uint8Array {
  const { host } = writing, { type: _, props } = propertiesOf(group, host), turned = turn(frame, frame.flipV), anchor = toAnchor(frame, turned), { inner } = group;
  const metro = given.type !== 'group' ? metroOf(host, given, (known) => writeMetro(known, host.pictures.media, undefined, host.diagram)) : undefined;
  const own = writeContainer(SP_CONTAINER, [
    writeRecord(SPGR, bytes('i4', ...sides(inner.width && inner.height ? inner : frame)), { version: 1 }),
    shapeRecord(id, 0, ['group', child && 'child', frame.flipH && 'flipH', frame.flipV && 'flipV', 'anchored']),
    ...writeTables({ ...turned, ...props, ...host.props?.(given), ...(metro && { metroBlob: metro }) }),
    child && writeAnchor(anchor), ...host.records(given, anchor, child, id),
  ]);
  const within: Writing = { ...writing, ...(metro && { described: true }), ...(group.fill && group.fill.type !== 'group' && { groupFill: group.fill }) };
  return writeContainer(SPGR_CONTAINER, [own, ...members(group).map((each) => writeOne(each, within, true))]);
}

// What came after Office 97 goes into a table of its own, for older versions stop at properties they do not know. Word has
// where a drawing is there, too, and LibreOffice sees it nowhere else.
const NEWER: ReadonlySet<string> = new Set<keyof ArtProps>([
  'fillColorExt', 'fillColorExtMod', 'fillBackColorExt', 'fillBackColorExtMod', 'lineColorExt', 'lineColorExtMod', 'lineBackColorExt', 'lineBackColorExtMod',
  'shadowColorExt', 'shadowColorExtMod', 'shadowHighlightExt', 'shadowHighlightExtMod', 'shadowSoftness', 'metroBlob', 'tableProperties', 'tableRowProperties',
  'pctHoriz', 'pctVert', 'pctHorizPos', 'pctVertPos', 'sizerelh', 'sizerelv', 'posh', 'posrelh', 'posv', 'posrelv',
  'fScriptAnchor', 'fReallyHidden', 'fAllowOverlap', 'fUserDrawn', 'fHorizRule', 'fNoshadeHR', 'fStandardHR', 'fIsBullet', 'fLayoutInCell', 'fPseudoInline',
]);

function writeTables(props: ArtProps): Uint8Array[] {
  const entries = Object.entries(props), newer = entries.filter(([name]) => NEWER.has(name));
  return [writeProperties(Object.fromEntries(entries.filter(([name]) => !NEWER.has(name)))), ...(newer.length ? [writeProperties(Object.fromEntries(newer), TERTIARY)] : [])];
}

// ---- frames ----

const sides = ({ x, y, width, height }: Frame): [number, number, number, number] => [fromEmu(x), fromEmu(y), fromEmu(x + width), fromEmu(y + height)];
const writeAnchor = (frame: Frame): Uint8Array => writeRecord(CHILD_ANCHOR, bytes('i4', ...sides(frame)));

export const rectOf = (frame: Frame): ArtRect => {
  const [left, top, right, bottom] = sides(frame);
  return { left, top, right, bottom };
};
