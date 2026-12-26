// Whether the old properties say all there is of a shape. They do if the shape that is read from them is the same one;
// then it needs no DrawingML beside it, which takes more room than all the rest and most of the time.
import type { Color } from '../../color.ts';
import { PRESET_SHAPES } from '../../drawing/geometry/preset-shapes.ts';
import { parseDefinition } from '../../drawing/geometry/presets.ts';
import type { Drawing, Fill, Geometry, ImageFill, Picture, Shape, TextBody } from '../../drawing/model.ts';
import { entryOf, setEntries } from '../../entries.ts';
import { ArtPictures, type ArtPictureStore } from './blips.ts';
import type { SchemeColor } from './color.ts';
import type { ArtProps } from './properties.ts';
import { readLook, readSingle, type Box } from './read.ts';
import { CLIENT_TEXT, type ArtShape, type ShapeFlag } from './shapes.ts';

export interface OldShape {
  readonly type: number;
  readonly flags: readonly ShapeFlag[];
  readonly props: ArtProps;
  readonly box: Box;                       // as in the anchor
  readonly turnsText?: boolean | undefined; // see `ArtHost`
}

// The pictures that were written, as if they had been read.
class Written extends ArtPictures {
  readonly #store: ArtPictureStore;

  constructor(store: ArtPictureStore) {
    super();
    this.#store = store;
    setEntries(this.media, store.media);
  }

  override id(picture: number | Uint8Array | undefined): string | undefined { return typeof picture === 'number' ? this.#store.id(picture) : undefined; }
}
const WRITTEN = new WeakMap<ArtPictureStore, Written>();
function writtenIn(store: ArtPictureStore): Written {
  let written = WRITTEN.get(store);
  if (!written) WRITTEN.set(store, written = new Written(store));
  return written;
}

export interface Reading {
  readonly pictures: ArtPictureStore;      // where those that `props` have the numbers of are
  scheme(index: number): Color | undefined;
  body?(read?: TextBody): TextBody;        // adds how the application's texts are without anything saying so
}

// `drawing` is as it was given, `old` what is written for it. Text and its list style, but for WordArt's, links, what a
// line joins, the data of an embedded document and what a picture plays are the application's.
export function isEnough(drawing: Drawing, old: OldShape, { pictures, scheme, body }: Reading): boolean {
  const shown = asShown(drawing);
  if (!shown || shown.style || shown.fill?.type === 'group' || (shown.type === 'shape' ? shown.placeholder || shown.extra : !isNote(shown.extra))) return false;
  const { type, flags, props, box, turnsText = false } = old, text = { type: CLIENT_TEXT, instance: 0, version: 0, data: new Uint8Array(), at: 0 };
  const shape: ArtShape = { id: 1, type, flags: new Set(flags), props, host: shown.type === 'shape' && shown.text ? [text] : [], at: 0 };
  // What a picture in a placeholder leaves out is the layout's to say, so it has to be left out by what is read as well.
  const isOpen = drawing.type === 'picture' && drawing.placeholder !== undefined;
  const read = readSingle(shape, { pictures: writtenIn(pictures), scheme, plain: true, turnsText, box: () => box, inherits: () => isOpen });
  if (shown.type === 'shape') return read?.type === 'shape' && isSame(whole(shown), whole(shown.text && body ? { ...read, body: body(read.body) } : read));
  if (read?.type !== 'picture' || props.pib === undefined) return false;
  return isOpen ? isSame(bare(shown), bare(read)) : isSame(whole(asShape(shown)), whole(asShape(read)));
}

// What Office notes in pictures for itself: their ids, how far they were made smaller, what their fill and line would look
// like if they had them. It is not worth a second copy of the picture, as it would be in the DrawingML. PowerPoint has one
// beside few of its pictures, those with two tones, soft edges, a turn in space and other things that can be seen.
const NOTES = new RegExp(`<a:ext uri="\\{(${[
  '28A0092B-C50C-407E-A947-70E740481C1C', '909E8E84-426E-40DD-AFC4-6F175D3DCCD1', '91240B29-F687-4F45-9708-019B960494DF', 'AF507438-7753-43E0-B8FC-AC1667EBCBE1', 'FF2B5EF4-FFF2-40B4-BE49-F238E27FC236',
].join('|')})\\}">.*?</a:ext>| (cstate|preferRelativeResize|isPhoto|userDrawn)="[^"]*"`, 'gs');
const EMPTY = /<([\w:]+)(\/>|><\/\1>)/g, DEPTH = 6; // of what is around them
function isNote(extra = ''): boolean {
  let rest = extra.replace(NOTES, '');
  for (let i = 0; i < DEPTH && rest; i++) rest = rest.replace(EMPTY, '');
  return rest === '';
}

// Whether they say it of what a page is filled with.
export function isFillEnough(fill: Fill, props: ArtProps, { pictures, scheme }: Reading): boolean {
  const shape: ArtShape = { id: 1, type: 1, flags: new Set(['background', 'typed']), props, host: [], at: 0 };
  return isSame(fill, readLook(shape, { pictures: writtenIn(pictures), scheme, plain: true, box: () => undefined }).fill);
}

// An embedded document is its picture.
function asShown(drawing: Drawing): Shape | Picture | undefined {
  if (drawing.type === 'shape' || drawing.type === 'picture') return drawing;
  if (drawing.type !== 'object' || !drawing.image) return undefined;
  const { program, label, data, url, icon, follows, instead, chart, chartMark, look, image, ...rest } = drawing;
  return { ...rest, ...look, type: 'picture', image };
}

// What it means to say nothing, so that saying it is no difference.
const BODY = {
  insetLeft: 7.2, insetTop: 3.6, insetRight: 7.2, insetBottom: 3.6, anchor: 'top', anchorCenter: false, wrap: true, rotation: 0, direction: 'horizontal', fit: { type: 'none' },
  upright: false, columns: 1, columnGap: 0, columnsRtl: false, spaceFirstLast: false, horizontalOverflow: 'overflow', verticalOverflow: 'overflow', fromWordArt: false,
} as const;
const NOTHING = { type: 'none' } as const, LINE = { cap: 'flat', join: 'round', compound: 'single', align: 'center', miterLimit: 8 } as const;

function whole({ id: _, link: __, hoverLink: ___, listStyle: ____, text, connector, geometry = { preset: 'rect' }, fill = NOTHING, line, effects = {}, body, frame, locks, blackWhite = 'auto', ...rest }: Shape): object {
  const { fill: lined = NOTHING } = line ?? {}, turns = fill.type === 'gradient' && { rotateWithShape: true };
  return {
    ...rest, blackWhite, ...(locks?.length && { locks: locks.toSorted() }), ...(body?.warp && { text }), connector: connector !== undefined, geometry: outline(geometry), fill: { ...turns, ...fill }, line: lined.type === 'none' ? NOTHING : { ...LINE, ...line }, effects,
    body: { ...BODY, ...body }, frame: { rotation: 0, flipH: false, flipV: false, ...frame },
  };
}

const withoutNotes = ({ extra, rotateWithShape: _, ...image }: ImageFill): ImageFill => ({ ...image, ...(extra && !isNote(extra) && { extra }) });
const locked = (locks: readonly string[] = []): readonly string[] => locks.filter((lock) => lock !== 'arrowheads').toSorted(); // which PowerPoint locks on whatever comes from an old file
const asShape = ({ media: _, placeholder: __, extra: ___, image, locks, ...rest }: Picture): Shape & Pick<Picture, 'image'> => ({ ...rest, type: 'shape', image: withoutNotes(image), locks: locked(locks) });
const bare = ({ id: _, link: __, hoverLink: ___, media: ____, placeholder: _____, extra: ______, image, locks, blackWhite = 'auto', ...rest }: Picture): object =>
  ({ ...rest, blackWhite, image: withoutNotes(image), locks: locked(locks) });

function outline(geometry: Geometry): object {
  if (!('preset' in geometry)) return geometry;
  const definition = entryOf(PRESET_SHAPES, geometry.preset);
  return { preset: geometry.preset, adjust: { ...(definition && parseDefinition(definition).adjust), ...geometry.adjust } };
}

const CLOSE = 1e-4;                        // of a number, or of 1: what is lost when it is written as a whole one

function isSame(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= CLOSE * Math.max(1, Math.abs(a));
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((each, i) => isSame(each, b[i]));
  const [left, right] = [a, b].map((value) => new Map(Object.entries(value).filter(([, each]) => each !== undefined))) as [Map<string, unknown>, Map<string, unknown>];
  return left.size === right.size && [...left].every(([name, value]) => right.has(name) && isSame(value, right.get(name)));
}
