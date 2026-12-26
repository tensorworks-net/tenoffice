// Whether the old properties say all there is of a shape. They do if the shape that is read from them is the same one;
// then it needs no DrawingML beside it, which takes more room than all the rest and most of the time.
import type { Color } from '../../color.ts';
import { PRESET_SHAPES } from '../../drawing/geometry/preset-shapes.ts';
import { parseDefinition } from '../../drawing/geometry/presets.ts';
import type { Drawing, Geometry, Picture, Shape, TextBody } from '../../drawing/model.ts';
import { entryOf } from '../../entries.ts';
import { ArtPictures } from './blips.ts';
import type { ArtProps } from './properties.ts';
import { readSingle, type Box } from './read.ts';
import { CLIENT_TEXT, type ArtShape, type ShapeFlag } from './shapes.ts';

export interface OldShape {
  readonly type: number;
  readonly flags: readonly ShapeFlag[];
  readonly props: ArtProps;
  readonly box: Box;                       // as in the anchor
  readonly turnsText?: boolean | undefined; // see `ArtHost`
}

const NO_PICTURES = new ArtPictures(undefined);

// `drawing` is as it was given, `old` what is written for it. Text and its list style, but for WordArt's, links and what a
// line joins are the application's. `body` adds how its texts are without anything saying so.
export function isEnough(drawing: Drawing, old: OldShape, scheme: (index: number) => Color | undefined, body?: (read?: TextBody) => TextBody): boolean {
  if ((drawing.type !== 'shape' && drawing.type !== 'picture') || drawing.placeholder || drawing.style || drawing.extra || drawing.fill?.type === 'image' || drawing.fill?.type === 'group') return false;
  const { type, flags, props, box, turnsText = false } = old, text = { type: CLIENT_TEXT, instance: 0, version: 0, data: new Uint8Array(), at: 0 };
  const shape: ArtShape = { id: 1, type, flags: new Set(flags), props, host: drawing.type === 'shape' && drawing.text ? [text] : [], at: 0 };
  const read = readSingle(shape, { pictures: NO_PICTURES, scheme, plain: true, turnsText, box: () => box });
  if (drawing.type === 'shape') return read?.type === 'shape' && isSame(whole(drawing), whole(drawing.text && body ? { ...read, body: body(read.body) } : read));
  return read?.type === 'picture' && props.pib !== undefined && isSame(wholePicture(drawing), wholePicture(read));
}

// What it means to say nothing, so that saying it is no difference.
const BODY = {
  insetLeft: 7.2, insetTop: 3.6, insetRight: 7.2, insetBottom: 3.6, anchor: 'top', anchorCenter: false, wrap: true, rotation: 0, direction: 'horizontal', fit: { type: 'none' },
  upright: false, columns: 1, columnGap: 0, columnsRtl: false, spaceFirstLast: false, horizontalOverflow: 'overflow', verticalOverflow: 'overflow', fromWordArt: false,
} as const;
const NOTHING = { type: 'none' } as const, LINE = { cap: 'flat', join: 'round', compound: 'single', align: 'center', miterLimit: 8 } as const;

function whole({ id: _, link: __, hoverLink: ___, listStyle: ____, text, connector, geometry = { preset: 'rect' }, fill = NOTHING, line, effects = {}, body, frame, locks, ...rest }: Shape): object {
  const { fill: lined = NOTHING } = line ?? {}, turns = fill.type === 'gradient' && { rotateWithShape: true };
  return {
    ...rest, ...(locks?.length && { locks: locks.toSorted() }), ...(body?.warp && { text }), connector: connector !== undefined, geometry: outline(geometry), fill: { ...turns, ...fill }, line: lined.type === 'none' ? NOTHING : { ...LINE, ...line }, effects,
    body: { ...BODY, ...body }, frame: { rotation: 0, flipH: false, flipV: false, ...frame },
  };
}

// Which picture it is has a number, so that is written; the rest of it may be lost.
function wholePicture({ image: { media: _, ...image }, ...rest }: Picture): object {
  return { ...whole({ ...rest, type: 'shape' }), image };
}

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
