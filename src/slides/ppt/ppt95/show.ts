// What PowerPoint 95 does in a slide show, as records of PowerPoint 97: how a slide comes in, and how its shapes do. What
// the numbers mean was found in files that are stored for both versions, in which each says the same in its own way.
import { bytes, writeContainer, writeRecord } from '../../../core/ole/records.ts';
import { T } from '../names.ts';
import { i32, inside, O, type OldRecord } from './records.ts';

// Effects have the numbers that they have later. Two have a direction there that says nothing here, one other directions.
const RANDOM = 1, DISSOLVE = 5, STRIPS = 9;
const directionOf = (effect: number, direction: number): number => (effect === RANDOM || effect === DISSOLVE ? 0 : effect === STRIPS ? direction + 4 : direction);

const TRANSITION = { effect: 0, direction: 4, speed: 8 } as const, WITH_CLICK = 1;

// When a slide goes by itself was in none of the files, so nothing is known of how that is said.
export function transitionOf(slide: OldRecord): Uint8Array | undefined {
  const info = inside(slide, O.Transition), effect = info ? i32(info, TRANSITION.effect) : 0;
  if (!info || !effect) return undefined;
  return writeRecord(T.SlideShowSlideInfoAtom, bytes('u4 u4 u1 u1 u2 u1 u1 u2', 0, 0, directionOf(effect, i32(info, TRANSITION.direction)), effect, WITH_CLICK, i32(info, TRANSITION.speed), 0, 0));
}

// `kind`: the shape with its text, or only the text, by paragraphs down to the first level, the second, and so on.
const BUILD = { flags: 0, kind: 4, color: 8, effect: 12, direction: 16, after: 20, pieces: 24, order: 28 } as const, WHOLE = 1, MOST_KINDS = 6;
const BACKWARDS_OR_AUTOMATIC = 5, WITH_SHAPE = 0x4000;

export function buildOf(shape: OldRecord): Uint8Array | undefined {
  const info = inside(shape, O.Build);
  if (!info) return undefined;
  const at = (name: keyof typeof BUILD): number => i32(info, BUILD[name]), kind = at('kind'), effect = at('effect');
  if (kind < WHOLE || kind > MOST_KINDS) return undefined;
  return writeContainer(T.AnimationInfo, [writeRecord(T.AnimationInfoAtom, bytes(
    'u4 u4 u4 u4 i2 u2 u1 u1 u1 u1 u1 u1 u2', at('color') >>> 0, (at('flags') & BACKWARDS_OR_AUTOMATIC) | (kind === WHOLE ? WITH_SHAPE : 0), 0, 0,
    at('order') & 0x7fff, 1, kind, effect, directionOf(effect, at('direction')), at('after'), at('pieces'), 0, 0,
  ), { version: 1 })]);
}
