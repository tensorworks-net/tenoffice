import { expect, test } from 'vitest';
import { applyAll } from '../../../core/document/op.ts';
import type { Shape } from '../../../core/drawing/model.ts';
import { richText } from '../../../core/text/text.ts';
import { slideAt } from '../../animate/index.ts';
import { AT_REST, isAtRest, type ShapeState } from '../../animate/state.ts';
import { createPresentation } from '../../create.ts';
import type { Presentation } from '../../model.ts';
import { addAnimation, animationsOf, type NewAnimation } from '../animations.ts';
import type { Effect } from '../effect.ts';
import { effectOf, EFFECTS } from './index.ts';

const blank = createPresentation(), shape: Shape = { type: 'shape', id: 'a', frame: { x: 100, y: 200, width: 300, height: 100 }, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: '4472C4' } }, text: richText('Text') };
const deck: Presentation = { ...blank, slides: [{ ...blank.slides[0]!, shapes: [shape] }] };
const with_ = (choice: NewAnimation): Presentation => applyAll(deck, addAnimation(deck, { drawings: [{ path: ['slides', 0, 'shapes', 0] }] }, { letters: null, ...choice }).ops);
const each = Object.entries(EFFECTS).flatMap(([group, effects]) => Object.entries<Effect>(effects).flatMap(([key, effect]) => Object.keys(effect.ways ?? { '': 1 }).map((direction) => ({ name: `${group} ${key} ${direction}`.trim(), key, effect, direction }))));
// What the shape is like once the effect has gone on for a share of its time.
const lookAt = (document: Presentation, effect: Effect, share: number): ShapeState => slideAt(document, document.slides[0]!, 1, effect.duration * share).shapes['a'] ?? AT_REST;

test.each(each)('$name', ({ key, effect, direction }) => {
  const document = with_({ effect, direction }), [animation] = animationsOf(document, ['slides', 0]);
  expect(JSON.stringify(document.slides[0]!.timing)).not.toMatch(/null|undefined|NaN|\{\w+\}/);
  expect(effectOf(animation!.node)).toEqual({ key, effect, ...(direction && { direction }) });
  const parts = effect.ways?.[direction]?.parts ?? effect.parts;
  expect(animation!.duration).toBeCloseTo(parts.every(({ duration }) => duration === 'indefinite') ? 0 : effect.duration, 2);
  const before = slideAt(document, document.slides[0]!, 0, 0).shapes['a'] ?? AT_REST, after = lookAt(document, effect, 1.01);
  expect(before.visible).toBe(effect.class !== 'entrance');
  if (effect.class === 'entrance' && key !== 'flashOnce' && key !== 'credits') expect(isAtRest(after), JSON.stringify(after)).toBe(true);
  if (effect.class === 'exit') expect(after.visible).toBe(false);
  if (effect.class === 'emphasis' || effect.class === 'path') expect(after.visible).toBe(true);
});

// No part of an effect begins anywhere else than where the one before it has ended.
test('nothing jumps on its way', () => {
  const jumps = each.flatMap(({ name, effect, direction }) => {
    const document = with_({ effect, direction }), times = new Set((effect.ways?.[direction]?.parts ?? effect.parts).flatMap(({ start, duration }) => { const begin = Number(start?.[0]?.delay ?? 0); return [begin, begin + Number(duration)]; }));
    return [...times].filter((time) => time > 0.01 && time < effect.duration - 0.01).flatMap((time) => {
      const [before, after] = [time - 0.0002, time + 0.0002].map((at) => lookAt(document, effect, at / effect.duration)) as [ShapeState, ShapeState];
      return ([['x', 5], ['y', 5], ['scaleX', 0.02], ['scaleY', 0.02], ['rotation', 2], ['opacity', 0.02]] as const).flatMap(([key, much]) => (Math.abs(before[key] - after[key]) > much ? [`${name}: ${key} at ${time} from ${before[key]} to ${after[key]}`] : []));
    });
  });
  expect(jumps).toEqual([]);
});
