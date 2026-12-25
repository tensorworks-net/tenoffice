import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { paragraph, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, TimeNode } from '../model.ts';
import { addAnimation, animationsOf, moveAnimations, paintAnimations, removeAnimations, setAnimations, type AnimationSelection, type NewAnimation } from './animations.ts';
import { EFFECTS, makeEffect, type EffectClass } from './effects.ts';
import { settled } from './settle.ts';
import { remove } from '../../core/drawing/edit/index.ts';

const blank = createPresentation(), sheet = ['slides', 0], after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const shape = (id: string, more: Partial<Shape> = {}): Shape => ({ type: 'shape', id, frame: { x: 0, y: 0, width: 9, height: 9 }, ...more });
const deck = (...shapes: Drawing[]): Presentation => ({ ...blank, slides: [{ ...blank.slides[0]!, shapes }] });
const at = (...indexes: number[]) => ({ drawings: indexes.map((index) => ({ path: ['slides', 0, 'shapes', index] })) });
const abc = deck(shape('a'), shape('b'), shape('c'));

// 'a+b,c>d': b plays with a, c at the next click, and d after c.
const read = (document: Presentation): string => animationsOf(document, sheet).map(({ shape: id, trigger, paragraphs }) => `${{ click: ',', with: '+', after: '>' }[trigger]}${id}${paragraphs ? paragraphs.join('-') : ''}`).join('').replace(/^,/, '');
const add = (document: Presentation, index: number, choice: Partial<NewAnimation> = {}): Presentation => after(document, addAnimation(document, at(index), { name: 'fade', ...choice }));
const nth = (document: Presentation, ...indexes: number[]): AnimationSelection => { const all = animationsOf(document, sheet); return { animations: indexes.map((index) => ({ path: all[index]!.path })) }; };
const clicks = (document: Presentation): TimeNode[] => [...document.slides[0]!.timing!.root!.children![0]!.children!];
const delays = (document: Presentation) => clicks(document).map(({ children }) => children!.map(({ start }) => start![0]!.delay));

test('effects play at a click, with the one before or after it', () => {
  let document = add(abc, 0);
  expect(read(document)).toBe('a');
  document = add(add(add(document, 1, { trigger: 'with', delay: 1 }), 2, { trigger: 'after' }), 0, { name: 'fly', direction: 'left', effectClass: 'exit' });
  expect(read(document)).toBe('a+b>c,a');
  expect(delays(document)).toEqual([[0, 1.5], [0]]);
  expect(animationsOf(document, sheet)[3]).toMatchObject({ effectClass: 'exit', name: 'fly', direction: 'left', duration: 0.5, trigger: 'click' });
});

test('an effect more is an insertion where it belongs, and no more', () => {
  const document = add(add(abc, 0), 1), { ops } = addAnimation(document, at(2), { name: 'fade', trigger: 'with' });
  expect(ops.map((op) => [op.path.slice(3).join('/'), 'insert' in op && op.insert.length])).toEqual([['root/children/0/children/1/children/0/children', 1]]);
});

test('several chosen at once play together', () => {
  const edit = addAnimation(abc, at(0, 1), { name: 'appear' });
  expect(read(after(abc, edit))).toBe('a+b');
  expect(edit.selection.animations).toHaveLength(2);
  expect(edit.ops).toHaveLength(1);
});

test('one that begins without a click begins with the slide', () => {
  const [click] = clicks(add(abc, 0, { trigger: 'after' }));
  expect(click!.start).toEqual([{ delay: 'indefinite' }, { event: 'onBegin', delay: 0, node: add(abc, 0).slides[0] && click!.start![1]!.node }]);
});

test('what played with a deleted effect goes on with what was before that', () => {
  const document = add(add(add(abc, 0), 1), 2, { trigger: 'with' });
  expect(read(document)).toBe('a,b+c');
  expect(read(after(document, removeAnimations(document, nth(document, 1))))).toBe('a+c');
  const none = after(document, removeAnimations(document, nth(document, 0, 1, 2)));
  expect(none.slides[0]).not.toHaveProperty('timing');
});

test('effects change places', () => {
  const document = add(add(add(abc, 0), 1), 2), edit = moveAnimations(document, nth(document, 2), 0);
  expect(read(after(document, edit))).toBe('c,a,b');
  expect(edit.ops).toEqual([{ path: ['slides', 0, 'timing', 'root', 'children', 0, 'children'], move: 2, count: 1, to: 0 }]);
  expect(edit.selection).toEqual(nth(after(document, edit), 0));
  expect(moveAnimations(document, nth(document, 1), 1).ops).toEqual([]);
});

test('time and trigger change, and what comes after waits accordingly', () => {
  const document = add(add(abc, 0, { name: 'fly', effectClass: 'exit' }), 1, { trigger: 'after' });
  const slower = after(document, setAnimations(document, nth(document, 0), { duration: 2, delay: 1 }));
  expect(delays(slower)).toEqual([[0, 3]]);
  expect(animationsOf(slower, sheet)[0]).toMatchObject({ duration: 2, delay: 1 });
  expect(animationsOf(slower, sheet)[0]!.node.children!.at(-1)).toMatchObject({ type: 'set', to: 'hidden', start: [{ delay: 1.999 }] });
  expect(read(after(document, setAnimations(document, nth(document, 1), { trigger: 'click' })))).toBe('a,b');
  expect(animationsOf(after(document, setAnimations(document, nth(document, 0), { direction: 'top' })), sheet)[0]).toMatchObject({ direction: 'top', duration: 0.5 });
  expect(setAnimations(document, nth(document, 0), { delay: 0 }).ops).toEqual([]);
});

test('a click on a shape can play some too', () => {
  const document = add(add(abc, 0), 1, { clicked: { path: ['slides', 0, 'shapes', 2] } }), all = animationsOf(document, sheet);
  expect(all.map(({ shape: id, clicked }) => [id, clicked])).toEqual([['a', undefined], ['b', 'c']]);
  expect(animationsOf(after(document, removeAnimations(document, nth(document, 0))), sheet)).toHaveLength(1);
});

test('text comes paragraph by paragraph, with a build to say so', () => {
  const text = richText([paragraph('one'), paragraph('sub', { level: 1 }), paragraph(''), paragraph('two')]);
  const document = add(deck(shape('a', { text })), 0, { paragraphs: true });
  expect(read(document)).toBe('a0-0+a1-1,a3-3');
  expect(document.slides[0]!.timing!.builds).toEqual([{ type: 'text', shape: 'a', group: 0, by: 'p' }]);
  const filled = add(deck(shape('a', { text, fill: { type: 'solid', color: { rgb: 'FF0000' } } })), 0, { paragraphs: true });
  expect(read(filled)).toBe('a+a0-0+a1-1,a3-3');
  expect(after(document, removeAnimations(document, nth(document, 0, 1, 2))).slides[0]).not.toHaveProperty('timing');
});

test('animations go with their shapes, and with their paragraphs', () => {
  const document = add(add(add(abc, 0), 1), 0, { trigger: 'with' }), gone = after(document, settled(document, remove(document, at(0))));
  expect(read(gone)).toBe('b');
  const both = add(abc, 0, { clicked: { path: ['slides', 0, 'shapes', 1] } });
  expect(after(both, settled(both, remove(both, at(1)))).slides[0]).not.toHaveProperty('timing');

  const text = richText('one\ntwo\nthree'), lines = add(deck(shape('a', { text })), 0, { paragraphs: true }), path = ['slides', 0, 'shapes', 0, 'text'];
  const typed = (delta: Parameters<typeof applyAll>[1][number] & { delta?: unknown }): string => read(after(lines, settled(lines, { ops: [delta], selection: undefined })));
  expect(typed({ path, delta: [{ insert: 'new\n' }] })).toBe('a1-1,a2-2,a3-3');
  expect(typed({ path, delta: [{ retain: 5 }, { insert: '\n' }] })).toBe('a0-0,a1-2,a3-3');
  expect(typed({ path, delta: [{ retain: 4 }, { delete: 4 }] })).toBe('a0-0,a1-1');
  expect(typed({ path, delta: [{ retain: 3 }, { delete: 1 }] })).toBe('a0-0,a0-0,a1-1');
  expect(typed({ path, delta: [{ retain: 1 }, { insert: 'x' }] })).toBe('a0-0,a1-1,a2-2');
});

test('every effect there is can be made', () => {
  for (const [effectClass, effects] of Object.entries(EFFECTS)) {
    for (const [name, { ways = { '': undefined } }] of Object.entries(effects)) {
      for (const direction of Object.keys(ways)) {
        const { nodes, preset } = makeEffect(effectClass as EffectClass, name, { shape: 'a' }, { direction });
        expect(nodes.length, name).toBeGreaterThan(0);
        expect(preset.subtype, name).toEqual(expect.any(Number));
        expect(JSON.stringify(nodes)).not.toMatch(/null|undefined/);
      }
    }
  }
  expect(() => makeEffect('entrance', 'nonsense', {}, {})).toThrow(RangeError);
});

test('the animations of a shape can be given to others, instead of theirs', () => {
  const document = add(add(add(abc, 0), 1, { name: 'fly' }), 0, { effectClass: 'exit', trigger: 'after' });
  expect(read(document)).toBe('a,b>a');
  const edit = paintAnimations(document, at(0).drawings[0]!, at(1, 2)), painted = after(document, edit);
  expect(read(painted)).toBe('a>a,b>b,c>c');
  expect(edit.selection.animations).toHaveLength(4);
  expect(paintAnimations(document, at(0).drawings[0]!, at(0)).ops).toEqual([]);
});
