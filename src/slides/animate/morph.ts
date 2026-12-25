// The morph transition: things that are on both slides go from where they were to where they are, all else fades.
import type { Drawing, Frame, Shape } from '../../core/drawing/model.ts';
import { frameMatrix } from '../../core/drawing/geometry/transform.ts';
import { invertMatrix, multiply, type GroupItem, type Item, type Matrix, type Scene } from '../../core/paint/scene.ts';
import { plainText } from '../../core/text/text.ts';
import type { Presentation, Slide } from '../model.ts';
import type { SlideEnvironment } from '../layout/environment.ts';
import { ownShapes, paintBackground, paintOn } from '../layout/paint.ts';
import { placeOf } from '../layout/text.ts';
import { behind, sheetOf, type Sheet } from '../resolve/index.ts';

export function paintMorph(presentation: Presentation, from: Slide, to: Slide, share: number, environment: SlideEnvironment): Scene {
  const before = sheetOf(presentation, from), after = sheetOf(presentation, to), at = (1 - Math.cos(Math.PI * share)) / 2;
  const pairs = matched(ownShapes(before), ownShapes(after)), staying = new Set(pairs.values());
  const standing = (sheet: Sheet): Scene => [...paintBackground(sheet, environment), ...behind(sheet).flatMap(({ of, shapes }) => shapes.flatMap((shape) => paintOn(sheet, of, shape, environment)))];
  const faded = (items: Scene, opacity: number): Item[] => (items.length && opacity > 0 ? [{ type: 'group', items, ...(opacity < 1 && { opacity }) }] : []);
  return [
    ...standing(before),
    ...(before.layout === after.layout && from.background === to.background ? [] : faded(standing(after), at)),
    ...ownShapes(before).flatMap((shape) => (staying.has(shape) ? [] : faded(paintOn(before, 'slide', shape, environment), 1 - at))),
    ...ownShapes(after).flatMap((shape): Scene => {
      const old = pairs.get(shape);
      if (!old) return faded(paintOn(after, 'slide', shape, environment), at);
      const start = placeOf({ drawing: old }, before), end = placeOf({ drawing: shape }, after);
      const fresh = paintOn(after, 'slide', shape, environment);
      if (!start || !end) return fresh;
      const frame = between(start, end, at), stale = paintOn(before, 'slide', old, environment);
      if (old === shape || sameLook(old, shape)) return carried(fresh, end, frame, 1);
      return [...carried(stale, start, frame, 1), ...carried(fresh, end, frame, at)]; // one over the other, so that they are never both half seen
    }),
  ];
}

// ---- what is the same on both ----

const textOf = (drawing: Drawing): string => (drawing.type === 'shape' && drawing.text ? plainText(drawing.text).trim() : '');
const pictureOf = (drawing: Drawing): string | undefined => (drawing.type === 'picture' ? drawing.image.media : undefined);
const presetOf = (drawing: Drawing): unknown => (drawing.type === 'shape' && drawing.geometry && 'preset' in drawing.geometry ? drawing.geometry.preset : undefined);

// From the best sign to the weakest. A name that begins with !! is how somebody says that two things are one.
const SIGNS: readonly ((a: Drawing, b: Drawing) => boolean)[] = [
  (a, b) => (a.name?.startsWith('!!') ?? false) && a.name === b.name,
  (a, b) => a === b,
  (a, b) => a.id === b.id && a.name === b.name && textOf(a) === textOf(b) && pictureOf(a) === pictureOf(b),
  (a, b) => (pictureOf(a) !== undefined && pictureOf(a) === pictureOf(b)) || (textOf(a) !== '' && textOf(a) === textOf(b)),
  (a, b) => a.type === 'shape' && textOf(a) === '' && textOf(b) === '' && a.name === b.name && presetOf(a) === presetOf(b),
  (a, b) => a.placeholder?.type === 'title' && b.placeholder?.type === 'title',
];

function matched(before: readonly Drawing[], after: readonly Drawing[]): Map<Drawing, Drawing> {
  const pairs = new Map<Drawing, Drawing>(), left = new Set(before);
  for (const sign of SIGNS) {
    for (const shape of after) {
      if (pairs.has(shape)) continue;
      const old = [...left].find((candidate) => candidate.type === shape.type && sign(candidate, shape));
      if (old) { pairs.set(shape, old); left.delete(old); }
    }
  }
  return pairs;
}

const LOOKS = ['fill', 'line', 'effects', 'text', 'style', 'geometry', 'body', 'image'] as const;
const sameLook = (a: Drawing, b: Drawing): boolean => LOOKS.every((key) => JSON.stringify((a as Partial<Shape>)[key as keyof Shape]) === JSON.stringify((b as Partial<Shape>)[key as keyof Shape]));

// ---- the way ----

function between(a: Frame, b: Frame, share: number): Frame {
  const mix = (from: number, to: number): number => from + (to - from) * share;
  const turn = ((((b.rotation ?? 0) - (a.rotation ?? 0)) % 360) + 540) % 360 - 180; // the shorter way round
  return { ...b, x: mix(a.x, b.x), y: mix(a.y, b.y), width: mix(a.width, b.width), height: mix(a.height, b.height), rotation: (a.rotation ?? 0) + turn * share };
}

// What was painted in one frame, shown in another.
function carried(items: Scene, from: Frame, to: Frame, opacity: number): GroupItem[] {
  if (!items.length || opacity <= 0) return [];
  const sized = ({ width, height }: Frame): Matrix => [width || 1, 0, 0, height || 1, 0, 0];
  const flips = { flipH: from.flipH, flipV: from.flipV } as Pick<Frame, 'flipH' | 'flipV'>;
  const transform = multiply(multiply(frameMatrix({ ...to, ...flips }), sized(to)), invertMatrix(multiply(frameMatrix(from), sized(from))));
  return [{ type: 'group', items, transform, ...(opacity < 1 && { opacity }) }];
}
