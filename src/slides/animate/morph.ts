// The morph transition: things that are on both slides go from where they were to where they are, all else fades. By words
// or by letters, those of a text that has changed go their own ways.
import type { Drawing, Frame, Shape } from '../../core/drawing/model.ts';
import { frameMatrix } from '../../core/drawing/geometry/transform.ts';
import { isNowhere } from '../../core/paint/bounds.ts';
import { invertMatrix, multiply, type GroupItem, type Item, type Matrix, type Scene } from '../../core/paint/scene.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { plainText } from '../../core/text/text.ts';
import type { Presentation, Slide } from '../model.ts';
import type { SlideEnvironment } from '../layout/environment.ts';
import { ownShapes, paintBackground, paintOn } from '../layout/paint.ts';
import { placeOf, textAt } from '../layout/text.ts';
import { behind, sheetOf, type Sheet } from '../resolve/index.ts';
import { remember } from '../resolve/remember.ts';
import { lettersBox, lettersLook, lettersScene, piecesIn, type LettersLook, type Piece } from './letters.ts';
import { withoutText } from './scene.ts';

const PIECES: Readonly<Record<string, 'word' | 'letter'>> = { byWord: 'word', byChar: 'letter' };

export function paintMorph(presentation: Presentation, from: Slide, to: Slide, share: number, environment: SlideEnvironment): Scene {
  const before = sheetOf(presentation, from), after = sheetOf(presentation, to), at = (1 - Math.cos(Math.PI * share)) / 2, by = entryOf(PIECES, to.transition?.options?.['option'] ?? '');
  const pairs = matched(from, to, presentation), staying = new Set(pairs.values());
  const standing = (sheet: Sheet): Scene => [...paintBackground(sheet, environment), ...behind(sheet).flatMap(({ of, shapes }) => shapes.flatMap((shape) => paintOn(sheet, of, shape, environment)))];
  return [
    ...standing(before),
    ...(before.layout === after.layout && from.background === to.background ? [] : faded(standing(after), at)),
    ...ownShapes(before).flatMap((shape) => (staying.has(shape) ? [] : faded(paintOn(before, 'slide', shape, environment), 1 - at))),
    ...ownShapes(after).flatMap((shape): Scene => {
      const old = pairs.get(shape), start = old && placeOf({ drawing: old }, before), end = placeOf({ drawing: shape }, after);
      if (!old || !start || !end) return faded(paintOn(after, 'slide', shape, environment), old ? 1 : at);
      const a = { drawing: old, sheet: before, frame: start }, b = { drawing: shape, sheet: after, frame: end };
      return (by && old !== shape && textsOnTheirWay(a, b, by, at, environment)) || onTheirWay(a, b, at, environment);
    }),
  ];
}

interface Side { readonly drawing: Drawing; readonly sheet: Sheet; readonly frame: Frame }

const faded = (items: Scene, opacity: number): Item[] => (items.length && opacity > 0 ? [{ type: 'group', items, ...(opacity < 1 && { opacity }) }] : []);

// One goes as the other comes where they differ. What is the same on both, as most of a picture that only gets another glow, stays as it is.
const mixed = (old: readonly GroupItem[], now: readonly GroupItem[]): Item[] => (old.length || now.length ? [{ type: 'group', items: [...old, ...now.map((item) => ({ ...item, blend: 'add' as const }))] }] : []);

function onTheirWay(a: Side, b: Side, at: number, environment: SlideEnvironment): Scene {
  const frame = between(a.frame, b.frame, at), paint = ({ drawing, sheet }: Side): Scene => paintOn(sheet, 'slide', drawing, environment);
  if (a.drawing === b.drawing || sameLook(a.drawing, b.drawing)) return carried(paint(b), b.frame, frame, 1);
  return mixed(carried(paint(a), a.frame, frame, 1 - at), carried(paint(b), b.frame, frame, at));
}

// Two shapes without their texts, and over them each word or letter from where it was to where it is, as often as it is in both.
function textsOnTheirWay(a: Side, b: Side, by: 'word' | 'letter', at: number, environment: SlideEnvironment): Scene | undefined {
  const old = piecesOf(a, by, environment), now = piecesOf(b, by, environment);
  if (!old || !now) return undefined;
  const left = Map.groupBy(old.pieces, ({ text }) => text), pairs = now.pieces.map((piece) => [left.get(piece.text)?.shift(), piece] as const), same = sameLook(a.drawing, b.drawing);
  const going: GroupItem[] = [], coming: GroupItem[] = [];
  const staying = pairs.flatMap(([was, piece]): Scene => {
    const start = was && old.boxOf(was), end = now.boxOf(piece);
    if (!start || isNowhere(start) || isNowhere(end)) return faded(now.paint(piece), at);
    const box = between(start, end, at);
    if (same || (a.sheet.layout === b.sheet.layout && sameLetters(old.looksOf(was), now.looksOf(piece)))) return carried(now.paint(piece), end, box, 1);
    going.push(...carried(old.paint(was), start, box, 1 - at));
    coming.push(...carried(now.paint(piece), end, box, at));
    return [];
  });
  return [
    ...onTheirWay({ ...a, drawing: old.bare }, { ...b, drawing: now.bare }, at, environment),
    ...[...left.values()].flat().flatMap((piece) => faded(old.paint(piece), 1 - at)),
    ...mixed(going, coming),               // all together, for each of these takes a canvas
    ...staying,
  ];
}

function piecesOf({ drawing, sheet }: Side, by: 'word' | 'letter', environment: SlideEnvironment) {
  const layout = drawing.type === 'shape' && drawing.text && !drawing.body?.warp ? textAt({ drawing }, sheet, environment) : undefined;
  if (!layout || drawing.type !== 'shape') return undefined;
  const pieces = piecesIn(drawing.text!, by);
  return {
    pieces, bare: withoutText(drawing), boxOf: ({ from, to }: Piece): Frame => lettersBox(layout, [from, to], environment),
    looksOf: ({ from, to }: Piece): LettersLook => lettersLook(layout, [from, to], environment),
    paint: (piece: Piece): Scene => { const { scene, bullet } = lettersScene(layout, [piece.from, piece.to], environment); return piece === pieces[0] ? [...bullet, ...scene] : scene; },
  };
}

// ---- what is the same on both ----

const textOf = remember((drawing: Drawing): string => (drawing.type === 'shape' && drawing.text ? plainText(drawing.text).trim() : ''));
const wordsOf = remember((drawing: Drawing): ReadonlySet<string> => new Set(textOf(drawing).match(/[\p{L}\p{N}]+/gu)));
const pictureOf = (drawing: Drawing): string | undefined => (drawing.type === 'picture' ? drawing.image.media : undefined);
const presetOf = (drawing: Drawing): unknown => (drawing.type === 'shape' && drawing.geometry && 'preset' in drawing.geometry ? drawing.geometry.preset : undefined);

// From the best sign to the weakest. A name that begins with !! is how somebody says that two things are one.
const SIGNS: readonly ((a: Drawing, b: Drawing) => boolean)[] = [
  (a, b) => (a.name?.startsWith('!!') ?? false) && a.name === b.name,
  (a, b) => a === b,
  (a, b) => a.id === b.id && a.name === b.name && textOf(a) === textOf(b) && pictureOf(a) === pictureOf(b),
  (a, b) => (pictureOf(a) !== undefined && pictureOf(a) === pictureOf(b)) || (textOf(a) !== '' && textOf(a) === textOf(b)),
  (a, b) => a.type === 'shape' && textOf(a) === '' && textOf(b) === '' && a.name === b.name && presetOf(a) === presetOf(b),
  (a, b) => a.id === b.id && a.name === b.name && [...wordsOf(a)].some((word) => wordsOf(b).has(word)),
  (a, b) => a.placeholder?.type === 'title' && b.placeholder?.type === 'title',
];

// The shapes of a slide with those that they were on the one before.
const matched = remember((from: Slide, to: Slide, presentation: Presentation): ReadonlyMap<Drawing, Drawing> => {
  const pairs = new Map<Drawing, Drawing>(), left = new Set(ownShapes(sheetOf(presentation, from))), after = ownShapes(sheetOf(presentation, to));
  for (const sign of SIGNS) {
    for (const shape of after) {
      if (pairs.has(shape)) continue;
      for (const old of left) {
        if (old.type !== shape.type || !sign(old, shape)) continue;
        pairs.set(shape, old);
        left.delete(old);
        break;
      }
    }
  }
  return pairs;
});

const LOOKS = ['fill', 'line', 'effects', 'text', 'style', 'geometry', 'body', 'image'] as const;
const sameLook = remember((a: Drawing, b: Drawing): boolean => LOOKS.every((key) => equal((a as Partial<Shape>)[key as keyof Shape], (b as Partial<Shape>)[key as keyof Shape])));

const sameLetters = remember((a: LettersLook, b: LettersLook): boolean => a.length > 0 && equal(a, b));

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
