import { expect, test } from 'vitest';
import type { DiagramFrame, Drawing, Shape } from '../../core/drawing/model.ts';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { paragraph, plainText, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, TimeNode } from '../model.ts';
import { addAnimation, animationsOf, moveAnimations, paintAnimations, removeAnimations, setAnimations, setPieces, type AnimationSelection, type NewAnimation } from './animations.ts';
import { effectOf, EFFECTS } from './effects/index.ts';
import type { Pieces } from './pieces.ts';
import { settled } from './settle.ts';
import { stepsOf } from '../animate/index.ts';
import { addSeries, newChart, removeSeries } from '../../core/chart/edit/index.ts';
import { addPoint, insertDiagram, pointsOfText, removePoints, selectPoints } from '../../core/drawing/edit/diagram/index.ts';
import { remove } from '../../core/drawing/edit/index.ts';
import { duplicateDrawings } from './drawings.ts';

const blank = createPresentation(), sheet = ['slides', 0], after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const shape = (id: string, more: Partial<Shape> = {}): Shape => ({ type: 'shape', id, frame: { x: 0, y: 0, width: 9, height: 9 }, ...more });
const deck = (...shapes: Drawing[]): Presentation => ({ ...blank, slides: [{ ...blank.slides[0]!, shapes }] });
const at = (...indexes: number[]) => ({ drawings: indexes.map((index) => ({ path: ['slides', 0, 'shapes', index] })) });
const abc = deck(shape('a'), shape('b'), shape('c'));

// 'a+b,c>d': b plays with a, c at the next click, and d after c.
const read = (document: Presentation): string => animationsOf(document, sheet).map(({ shape: id, trigger, paragraphs }) => `${{ click: ',', with: '+', after: '>' }[trigger]}${id}${paragraphs ? paragraphs.join('-') : ''}`).join('').replace(/^,/, '');
const add = (document: Presentation, index: number, choice: Partial<NewAnimation> = {}): Presentation => after(document, addAnimation(document, at(index), { effect: EFFECTS.entrance.fade, ...choice }));
const nth = (document: Presentation, ...indexes: number[]): AnimationSelection => { const all = animationsOf(document, sheet); return { animations: indexes.map((index) => ({ path: all[index]!.path })) }; };
const clicks = (document: Presentation): TimeNode[] => [...document.slides[0]!.timing!.root!.children![0]!.children!];
const delays = (document: Presentation) => clicks(document).map(({ children }) => children!.map(({ start }) => start![0]!.delay));

test('effects play at a click, with the one before or after it', () => {
  let document = add(abc, 0);
  expect(read(document)).toBe('a');
  document = add(add(add(document, 1, { trigger: 'with', delay: 1 }), 2, { trigger: 'after' }), 0, { effect: EFFECTS.exit.fly, direction: 'left' });
  expect(read(document)).toBe('a+b>c,a');
  expect(delays(document)).toEqual([[0, 1.5], [0]]);
  expect(animationsOf(document, sheet)[3]).toMatchObject({ effectClass: 'exit', duration: 0.5, trigger: 'click' });
  expect(effectOf(animationsOf(document, sheet)[3]!.node)).toEqual({ key: 'fly', effect: EFFECTS.exit.fly, direction: 'left' });
});

test('an effect more is an insertion where it belongs, and no more', () => {
  const document = add(add(abc, 0), 1), { ops } = addAnimation(document, at(2), { effect: EFFECTS.entrance.fade, trigger: 'with' });
  expect(ops.map((op) => [op.path.slice(3).join('/'), 'insert' in op && op.insert.length])).toEqual([['root/children/0/children/1/children/0/children', 1]]);
});

test('several chosen at once play together', () => {
  const edit = addAnimation(abc, at(0, 1), { effect: EFFECTS.entrance.appear });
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
  const document = add(add(abc, 0, { effect: EFFECTS.exit.fly }), 1, { trigger: 'after' });
  const slower = after(document, setAnimations(document, nth(document, 0), { duration: 2, delay: 1 }));
  expect(delays(slower)).toEqual([[0, 3]]);
  expect(animationsOf(slower, sheet)[0]).toMatchObject({ duration: 2, delay: 1 });
  expect(animationsOf(slower, sheet)[0]!.node.children!.at(-1)).toMatchObject({ type: 'set', to: 'hidden', start: [{ delay: 1.999 }] });
  expect(read(after(document, setAnimations(document, nth(document, 1), { trigger: 'click' })))).toBe('a,b');
  const other = animationsOf(after(slower, setAnimations(slower, nth(slower, 0), { effect: EFFECTS.exit.fly, direction: 'top' })), sheet)[0]!;
  expect(other).toMatchObject({ duration: 2, delay: 1 });
  expect(effectOf(other.node)!.direction).toBe('top');
  expect(setAnimations(document, nth(document, 0), { delay: 0 }).ops).toEqual([]);
});

test('a click on a shape can play some too', () => {
  const document = add(add(abc, 0), 1, { clicked: { path: ['slides', 0, 'shapes', 2] } }), all = animationsOf(document, sheet);
  expect(all.map(({ shape: id, clicked }) => [id, clicked])).toEqual([['a', undefined], ['b', 'c']]);
  expect(animationsOf(after(document, removeAnimations(document, nth(document, 0))), sheet)).toHaveLength(1);
});

test('text comes paragraph by paragraph, with a build to say so', () => {
  const text = richText([paragraph('one'), paragraph('sub', { level: 1 }), paragraph(''), paragraph('two')]);
  const document = add(deck(shape('a', { text })), 0, { pieces: { by: 'paragraph' } });
  expect(read(document)).toBe('a0-0+a1-1,a3-3');
  expect(document.slides[0]!.timing!.builds).toEqual([{ type: 'text', shape: 'a', group: 0, by: 'p' }]);
  const filled = add(deck(shape('a', { text, fill: { type: 'solid', color: { rgb: 'FF0000' } } })), 0, { pieces: { by: 'paragraph' } });
  expect(read(filled)).toBe('a+a0-0+a1-1,a3-3');
  expect(after(document, removeAnimations(document, nth(document, 0, 1, 2))).slides[0]).not.toHaveProperty('timing');
});

test('paragraphs by their levels, backwards, by themselves, or all at once', () => {
  const text = richText([paragraph('one'), paragraph('sub', { level: 1 }), paragraph('two')]), of = deck(shape('a', { text }));
  expect(read(add(of, 0, { pieces: { by: 'paragraph', level: 2 } }))).toBe('a0-0,a1-1,a2-2');
  expect(read(add(of, 0, { pieces: { by: 'paragraph', backwards: true } }))).toBe('a2-2,a0-0+a1-1');
  const after3 = add(of, 0, { pieces: { by: 'paragraph', after: 3 }, delay: 1 });
  expect(read(after3)).toBe('a0-0+a1-1>a2-2');
  expect(animationsOf(after3, sheet).map(({ delay }) => delay)).toEqual([1, 1, 3]);
  expect(read(add(of, 0, { pieces: { by: 'together' } }))).toBe('a0-0+a1-1+a2-2');
  expect(read(add(of, 0, { pieces: { by: 'series' } }))).toBe('a');
  expect([{ by: 'paragraph', level: 2 }, { by: 'paragraph', backwards: true }, { by: 'paragraph', after: 3 }, { by: 'together' }].map((pieces) => add(of, 0, { pieces: pieces as Pieces }).slides[0]!.timing!.builds![0]))
    .toEqual([{ by: 'p', level: 2 }, { by: 'p', backwards: true }, { by: 'p', after: 3 }, { by: 'allAtOnce' }].map((build) => ({ type: 'text', shape: 'a', group: 0, ...build })));
});

test('a chart comes by series or category, its axes first if they are to', () => {
  const of = deck({ type: 'chart', id: 'c', chart: newChart('column', { categories: { values: ['x', 'y', 'z'] }, series: [{ values: { values: [1, 2, 3] } }, { values: { values: [4, 5, 6] } }] }) });
  const parts = (pieces: Pieces) => { const document = add(of, 0, { pieces }); return [animationsOf(document, sheet).map(({ trigger, node }) => { const { part } = node.children![0]!.target!; return [trigger, ...Object.values(part as object) as unknown[]].join(' '); }), document.slides[0]!.timing!.builds]; };
  expect(parts({ by: 'series' })).toEqual([['click -3 -3 gridLegend', 'click 0 -4 series', 'click 1 -4 series'], [{ type: 'chart', shape: 'c', group: 0, by: 'series' }]]);
  expect(parts({ by: 'category', background: false, after: 0 })).toEqual([['click -4 0 category', 'after -4 1 category', 'after -4 2 category'], [{ type: 'chart', shape: 'c', group: 0, by: 'category', background: false }]]);
  expect(parts({ by: 'seriesElement', background: false })[0]).toHaveLength(6);
});

test('SmartArt comes point by point or level by level, arrows with the point that they lead to', () => {
  const made = insertDiagram(deck(), ['slides', 0, 'shapes'], { x: 0, y: 0, width: 600, height: 300 }, { layout: 'process1' }, pointsOfText(richText([paragraph('One'), paragraph('Sub', { level: 1 }), paragraph('Two')]))), empty = applyAll(deck(), made.ops), diagram = empty.slides[0]!.shapes[0] as DiagramFrame;
  const [one, sub, two] = diagram.content!.points.map(({ id }) => id), of = deck({ ...diagram, id: 'a', shapes: [shape(`5/${one}`), shape('5/arrow'), shape(`5/${sub}`), shape(`5/${two}`)], drawn: undefined });
  const steps = (pieces: Pieces) => animationsOf(add(of, 0, { pieces }), sheet).map(({ trigger, node }) => { const id = (node.children![0]!.target!.part as { diagram: string }).diagram; return `${trigger} ${{ [one!]: 'one', [sub!]: 'sub', [two!]: 'two' }[id] ?? id}`; });
  expect(steps({ by: 'point' })).toEqual(['click one', 'click arrow', 'with sub', 'click two']);
  expect(steps({ by: 'level' })).toEqual(['click one', 'with two', 'click arrow', 'with sub']);
  expect(steps({ by: 'together' })).toEqual(['click one', 'with arrow', 'with sub', 'with two']);
});

test('a series, a category or a point more comes in its turn, and one less is forgotten', () => {
  const chart = newChart('column', { categories: { values: ['x', 'y'] }, series: [{ values: { values: [1, 2] } }, { values: { values: [4, 5] } }] }), path = ['slides', 0, 'shapes', 0];
  const of = add(add(deck({ type: 'chart', id: 'c', chart }, shape('b')), 0, { pieces: { by: 'series' } }), 1);
  const steps = (document: Presentation) => animationsOf(document, sheet).map(({ trigger, shape, part }) => `${trigger} ${shape}${part && 'series' in part ? part.series : ''}`);
  const more = after(of, settled(of, addSeries(of, { path }, { values: { values: [7, 8] } })));
  expect(steps(more)).toEqual(['click c-3', 'click c0', 'click c1', 'click c2', 'click b']);
  expect(steps(after(more, settled(more, removeSeries(more, { path, element: { element: 'series', series: 0 } }))))).toEqual(steps(of));

  const made = insertDiagram(deck(), ['slides', 0, 'shapes'], { x: 0, y: 0, width: 600, height: 300 }, { layout: 'process1' }, pointsOfText(richText('One\nTwo'))), smart = applyAll(deck(), made.ops);
  const named = (document: Presentation) => { const { points } = (document.slides[0]!.shapes[0] as DiagramFrame).content!; return animationsOf(document, sheet).map(({ trigger, part }) => `${trigger} ${plainText(points.find(({ id }) => id === (part as { diagram: string }).diagram)!.text)}`); };
  const apart = add(smart, 0, { pieces: { by: 'point' } }), longer = after(apart, settled(apart, addPoint(apart, selectPoints(path, 0), 'after', richText('New'))));
  expect([named(apart), named(longer)]).toEqual([['click One', 'click Two'], ['click One', 'click New', 'click Two']]);
  expect(named(after(longer, settled(longer, removePoints(longer, selectPoints(path, 0)))))).toEqual(['click New', 'click Two']);
});

test('text by letters takes as long as they do, and what comes after waits for the last', () => {
  const text = richText('two words'), document = add(add(deck(shape('a', { text }), shape('b')), 0, { effect: EFFECTS.entrance.fade, letters: { by: 'letter', delay: { share: 0.5 } } }), 1, { trigger: 'after' });
  expect(animationsOf(document, sheet)[0]!.node.iterate).toEqual({ by: 'letter', delay: { share: 0.5 } });
  expect(delays(document)).toEqual([[0, 0.5 + 7 * 0.25]]);
  const { seconds } = stepsOf(document, document.slides[0]!)[0]!.steps[1]!;
  expect(seconds).toBeCloseTo(0.5 + 7 * 0.25 + 0.5);
  expect(delays(after(document, setAnimations(document, nth(document, 0), { letters: { by: 'word', delay: 0.1 } })))).toEqual([[0, 0.6]]);
  expect(animationsOf(after(document, setAnimations(document, nth(document, 0), { letters: null })), sheet)[0]!.node).not.toHaveProperty('iterate');
});

test('what is on a shape is taken into pieces, and put together again', () => {
  const text = richText('one\ntwo'), whole = add(add(deck(shape('a', { text }), shape('b')), 0, { effect: EFFECTS.entrance.wipe, direction: 'left', duration: 3 }), 1);
  const apart = after(whole, setPieces(whole, nth(whole, 0), { by: 'paragraph' }));
  expect(read(apart)).toBe('a0-0,a1-1,b');
  expect(apart.slides[0]!.timing!.builds).toEqual([{ type: 'text', shape: 'a', group: 0, by: 'p' }]);
  expect(animationsOf(apart, sheet).map(({ node, duration }) => [effectOf(node)!.key, effectOf(node)!.direction, duration])).toEqual([['wipe', 'left', 3], ['wipe', 'left', 3], ['fade', undefined, 0.5]]);
  const again = after(apart, setPieces(apart, nth(apart, 1), null));
  expect([read(again), again.slides[0]!.timing!.builds]).toEqual(['a,b', whole.slides[0]!.timing!.builds]);
});

test('another effect, and what becomes of the shape afterwards', () => {
  const document = add(abc, 0, { duration: 2 }), look = (change: Parameters<typeof setAnimations>[2]) => animationsOf(after(document, setAnimations(document, nth(document, 0), change)), sheet)[0]!;
  expect(effectOf(look({ effect: EFFECTS.exit.zoom }).node)!.effect).toBe(EFFECTS.exit.zoom);
  expect(look({ effect: EFFECTS.emphasis.spin, value: 90 }).node.children![0]).toMatchObject({ type: 'rotate', by: 90, target: { shape: 'a' } });
  expect(look({ afterwards: 'hideAtClick' }).node.followers).toEqual([{ type: 'set', attribute: ['style.visibility'], to: 'hidden', duration: 0.001, fill: 'hold', target: { shape: 'a' }, follows: 'nextClick', afterEffect: true }]);
  expect(look({ afterwards: { color: { rgb: '808080' } } }).node.followers![0]).toMatchObject({ type: 'color', attribute: ['ppt_c'], to: { color: { rgb: '808080' } } });
  expect(look({ afterwards: 'nothing' }).node).not.toHaveProperty('followers');
  expect(look({ smooth: { start: 0.3 }, andBack: true }).node).toMatchObject({ accelerate: 0.3, autoReverse: true });
  const springs = look({ effect: EFFECTS.entrance.fly, smooth: { end: 0.3, bounce: 0.4 } }).node;
  expect([springs.decelerate, springs.children!.map(({ type, bounce }) => [type, bounce])]).toEqual([undefined, expect.arrayContaining([['set', undefined], ['animate', 0.4]])]);
  expect(look({ effect: EFFECTS.path.right }).node).toMatchObject({ accelerate: 0.5, decelerate: 0.5 });
});

test('animations go with their shapes, and with their paragraphs', () => {
  const document = add(add(add(abc, 0), 1), 0, { trigger: 'with' }), gone = after(document, settled(document, remove(document, at(0))));
  expect(read(gone)).toBe('b');
  const both = add(abc, 0, { clicked: { path: ['slides', 0, 'shapes', 1] } });
  expect(after(both, settled(both, remove(both, at(1)))).slides[0]).not.toHaveProperty('timing');

  const text = richText('one\ntwo\nthree'), lines = add(deck(shape('a', { text })), 0, { pieces: { by: 'paragraph' } }), path = ['slides', 0, 'shapes', 0, 'text'];
  const typed = (delta: Parameters<typeof applyAll>[1][number] & { delta?: unknown }): string => read(after(lines, settled(lines, { ops: [delta], selection: undefined })));
  expect(typed({ path, delta: [{ insert: 'new\n' }] })).toBe('a1-1,a2-2,a3-3');
  expect(typed({ path, delta: [{ retain: 5 }, { insert: '\n' }] })).toBe('a0-0,a1-2,a3-3');
  expect(typed({ path, delta: [{ retain: 4 }, { delete: 4 }] })).toBe('a0-0,a1-1');
  expect(typed({ path, delta: [{ retain: 3 }, { delete: 1 }] })).toBe('a0-0,a0-0,a1-1');
  expect(typed({ path, delta: [{ retain: 1 }, { insert: 'x' }] })).toBe('a0-0,a1-1,a2-2');
});

test('the animations of a shape can be given to others, instead of theirs', () => {
  const document = add(add(add(abc, 0), 1, { effect: EFFECTS.entrance.fly }), 0, { effect: EFFECTS.exit.fade, trigger: 'after' });
  expect(read(document)).toBe('a,b>a');
  const edit = paintAnimations(document, at(0).drawings[0]!, at(1, 2)), painted = after(document, edit);
  expect(read(painted)).toBe('a>a,b>b,c>c');
  expect(edit.selection.animations).toHaveLength(4);
  expect(paintAnimations(document, at(0).drawings[0]!, at(0)).ops).toEqual([]);
});

test('painted onto another shape, an animation comes in the pieces that this one has', () => {
  const chart = newChart('column'), document = add(deck(shape('a', { text: richText('1\n2\n3') }), shape('b', { text: richText('1\n2') }), shape('c'), { type: 'chart', id: 'd', chart }), 0, { effect: EFFECTS.entrance.wipe, pieces: { by: 'paragraph' } });
  const painted = after(document, paintAnimations(document, at(0).drawings[0]!, at(1, 2, 3)));
  expect(read(painted)).toBe('a0-0,a1-1,a2-2,b0-0,b1-1,c,d');
  expect(painted.slides[0]!.timing!.builds!.map(({ type, shape: id, by }) => [type, id, by])).toEqual([['text', 'a', 'p'], ['text', 'b', 'p'], ['graphic', 'd', undefined]]);
});

// Each build is that of the effects of its shape with its number, or PowerPoint has something to repair.
function matched(document: Presentation): boolean {
  const { builds = [] } = document.slides[0]!.timing!, keys = builds.map(({ shape, group }) => `${shape} ${group}`);
  return new Set(keys).size === keys.length && builds.every(({ shape, group }) => animationsOf(document, sheet).some(({ node, shape: id }) => id === shape && node.group === group));
}

test('a copy has each build once, also of a shape that a click plays as well', () => {
  const texts = deck(shape('a', { text: richText('one') }), shape('b')), clicked = { path: ['slides', 0, 'shapes', 1] };
  const document = add(add(add(texts, 0), 0, { effect: EFFECTS.exit.fade }), 0, { effect: EFFECTS.emphasis.spin, clicked });
  const next = after(document, duplicateDrawings(document, at(0, 1)));
  expect([matched(document), matched(next)]).toEqual([true, true]);
  expect(next.slides[0]!.timing!.builds).toHaveLength(6);
});

test('effects that some file has without a number get the one of their build', () => {
  const plain = add(deck(shape('a', { text: richText('one\ntwo') })), 0), { root } = plain.slides[0]!.timing!;
  const bare = (node: TimeNode): TimeNode => { const { group: _, children, ...rest } = node; return { ...rest, ...(children && { children: children.map(bare) }) }; };
  const document = { ...plain, slides: [{ ...plain.slides[0]!, timing: { root: bare(root!) } }] };
  expect(matched(after(document, setPieces(document, nth(document, 0), { by: 'paragraph' })))).toBe(true);
  expect(matched(after(document, setPieces(document, nth(document, 0), null)))).toBe(true);
});
