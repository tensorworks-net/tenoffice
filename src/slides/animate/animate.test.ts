import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { pathBounds } from '../../core/paint/bounds.ts';
import type { GroupItem, Item, PathData, Scene } from '../../core/paint/scene.ts';
import { flatten, isInside } from '../../core/drawing/geometry/path.ts';
import { paragraph, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import { paintSlide, type SlideEnvironment } from '../layout/index.ts';
import type { Presentation, Slide, TimeNode, Timing } from '../model.ts';
import { parseFormula } from './formula.ts';
import { paintPassage, paintSlideAt, slideAt, stepsOf } from './index.ts';
import { MASKS, without, type Mask } from './masks.ts';
import { stateAt } from './state.ts';
import { alongMotion } from './motion.ts';
import { eased } from './timeline.ts';

const environment: SlideEnvironment = { fonts: fixedFonts(), presets: await loadPresets() };
const blank = createPresentation(), layout = Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === 'Blank')!;
const red = { type: 'solid', color: { rgb: 'FF0000' } } as const;
const box: Shape = { type: 'shape', id: '2', frame: { x: 100, y: 100, width: 200, height: 100 }, geometry: { preset: 'rect' }, fill: red };
const withTiming = (timing: Timing | undefined, ...shapes: Drawing[]): Presentation => ({ ...blank, slides: [{ id: '256', layout, shapes: shapes.length ? shapes : [box], ...(timing && { timing }) }] });

// ---- timings as PowerPoint writes them ----

const target = { shape: '2' };
const appear = (delay = 0, more: Partial<TimeNode> = {}): TimeNode => ({ type: 'set', duration: 0.001, fill: 'hold', start: [{ delay }], target, attribute: ['style.visibility'], to: 'visible', ...more });
const effect = (nodeType: string, children: TimeNode[], more: Partial<TimeNode> = {}): TimeNode => ({ type: 'parallel', fill: 'hold', nodeType, start: [{ delay: 0 }], children, ...more });
const click = (...groups: (readonly [begin: number, ...TimeNode[]])[]): TimeNode => ({
  type: 'parallel', fill: 'hold', start: [{ delay: 'indefinite' }],
  children: groups.map(([delay, ...children]) => ({ type: 'parallel', fill: 'hold', start: [{ delay }], children })),
});
const main = (...children: TimeNode[]): Timing => ({
  root: { type: 'parallel', id: '1', duration: 'indefinite', restart: 'never', nodeType: 'tmRoot', children: [{ type: 'sequence', id: '2', concurrent: true, duration: 'indefinite', nodeType: 'mainSeq', children }] },
});
const single = (...children: TimeNode[]): Timing => main(click([0, effect('clickEffect', children)]));
const stepsIn = (all: Presentation) => stepsOf(all, all.slides[0]!);
const look = (timing: Timing, step: number, seconds: number, ...shapes: Drawing[]) => { const all = withTiming(timing, ...shapes); return slideAt(all, all.slides[0]!, step, seconds, environment).shapes['2']; };

const flyIn = [
  appear(),
  { type: 'animate', duration: 0.5, fill: 'hold', target, attribute: ['ppt_x'], keyframes: [{ at: 0, value: '#ppt_x' }, { at: 1, value: '#ppt_x' }] },
  { type: 'animate', duration: 0.5, fill: 'hold', target, attribute: ['ppt_y'], keyframes: [{ at: 0, value: '1+#ppt_h/2' }, { at: 1, value: '#ppt_y' }] },
] satisfies TimeNode[];

test('formulas', () => {
  const names = (name: string): number => ({ '#ppt_x': 0.25, ppt_w: 0.5, $: 0.5, rand: 0.125 })[name] ?? NaN;
  const value = (text: string) => parseFormula(text)?.(names);
  expect(['#ppt_x+ppt_w/2', '2/3*#ppt_x', '1-2-3', '2*(1+$)', 'sin(pi*$)', '-#ppt_x*-2', 'max(1,2)+1e1', '-2^2', '1+rand(1)*2'].map(value)).toEqual([0.5, 2 / 3 / 4, -4, 3, 1, 0.5, 12, -4, 1.25]);
  expect(['1+', '(1', 'Times New Roman', ''].map(value)).toEqual([undefined, undefined, undefined, undefined]);
  expect(parseFormula('('.repeat(5000))).toBeUndefined();
  expect(parseFormula(`1${'+1'.repeat(1e5)}`)).toBeUndefined();
});

test('motion paths, by length', () => {
  expect(alongMotion('M 0 0 L 0.5 0 L 0.5 0.5 E', 0.75)).toEqual([0.5, 0.25]);
  expect(alongMotion('M 0 0 l 0.5 0 0 0.5 z', 1).map((value) => Math.abs(Math.round(value * 1000)))).toEqual([0, 0]);
  const [x, y] = alongMotion('M 0 0 C 0.25 0 0.25 0.5 0.5 0.5 E', 0.5);
  expect(x).toBeCloseTo(0.25);
  expect(y).toBeCloseTo(0.25);
  expect(alongMotion('nonsense', 0.5)).toEqual([0, 0]);
});

test('masks show as much as their share, and what they leave out is the rest', () => {
  const seen = (path: PathData): number => {
    const lines = flatten(path, 0.001);
    let count = 0;
    for (let i = 0; i < 400; i++) if (isInside(lines, [(i % 20 + 0.5) / 20 + 0.0011, (Math.floor(i / 20) + 0.5) / 20 + 0.0007])) count++;
    return count / 400;
  };
  for (const [name, mask] of Object.entries(MASKS) as [string, Mask][]) {
    expect([name, seen(mask(0)), seen(mask(1))]).toEqual([name, 0, 1]);
    const half = seen(mask(0.5));
    expect(half, name).toBeGreaterThan(0.1);
    expect(half, name).toBeLessThan(0.9);
    expect(seen(without(mask(0.5))), name).toBeCloseTo(1 - half, 5);
  }
});

test('a pace that speeds up and slows down still gets there', () => {
  expect([0, 0.25, 0.5, 0.75, 1].map((share) => eased(share, 0.5, 0.5))).toEqual([0, 0.125, 0.5, 0.875, 1]);
  expect(eased(0.5, 0, 0)).toBe(0.5);
});

test('steps are clicks; what follows by itself belongs to the click before', () => {
  const fade: TimeNode = { type: 'effect', transition: 'in', effect: 'fade', duration: 0.5, target };
  const timing = main(
    click([0, effect('clickEffect', [appear(), fade])], [0.5, effect('afterEffect', [appear(), { ...fade, duration: 2 }], { start: [{ delay: 1 }] })]),
    click([0, effect('clickEffect', [{ type: 'rotate', by: 360, duration: 2, target }], { repeat: 'indefinite' })]),
  );
  expect(stepsIn(withTiming(timing))).toEqual([{ steps: [{ seconds: 0, shapes: [] }, { seconds: 3.5, shapes: ['2'] }, { seconds: 0, shapes: ['2'], endless: true }] }]);
  const itself = main({ ...click([0, effect('afterEffect', [appear(), fade])]), start: [{ delay: 'indefinite' }, { event: 'onBegin', delay: 0, node: '2' }] });
  expect(stepsIn(withTiming(itself))[0]!.steps).toEqual([{ seconds: 0.5, shapes: ['2'] }]);
  expect(stepsIn(blank)).toEqual([{ steps: [{ seconds: 0, shapes: [] }] }]);
});

test('fly in: hidden, on its way from below, there', () => {
  const timing = single(...flyIn);
  expect(look(timing, 0, 5)).toMatchObject({ visible: false });
  expect(look(timing, -1, 0)).toMatchObject({ visible: false });
  expect(look(timing, 1, 0)).toMatchObject({ visible: true, x: 0, y: 440 }); // its top at the lower edge of the slide
  expect(look(timing, 1, 0.25)!.y).toBeCloseTo(220);
  expect(look(timing, 1, 60)).toMatchObject({ visible: true, y: 0 });
});

test('leaving: seen until it is gone', () => {
  const timing = single({ type: 'effect', transition: 'out', effect: 'fade', duration: 0.5, target }, appear(0.499, { to: 'hidden' }));
  expect(look(timing, 0, 0)).toBeUndefined();
  expect(look(timing, 1, 0.25)).toMatchObject({ visible: true, opacity: 0.5 });
  expect(look(timing, 1, 0.5)).toMatchObject({ visible: false });
});

test('emphasis: growing, turning there and back, a color', () => {
  const grow: TimeNode = { type: 'scale', duration: 2, fill: 'hold', target, by: { x: 1.5, y: 1.5 } };
  expect(look(single(grow), 1, 1)).toMatchObject({ scaleX: 1.25, scaleY: 1.25 });
  expect(look(single(grow), 1, 9)).toMatchObject({ scaleX: 1.5 });
  const { by: _, ...scale } = grow, flat = { x: 1, y: 0.1 }, large = { x: 1.2, y: 1.5 }; // to a size, whatever it was: PowerPoint's and LibreOffice's 'Blast'
  const blast = single({ ...scale, duration: 1, from: { x: 1, y: 1 }, to: flat }, { ...scale, duration: 1, start: [{ delay: 1 }], from: flat, to: large }, { ...scale, duration: 1, start: [{ delay: 3 }], to: large });
  expect([1, 2, 3.5].map((seconds) => look(blast, 1, seconds)!.scaleY)).toEqual([0.1, 1.5, 1.5]);
  const teeter: TimeNode = { type: 'rotate', duration: 1, fill: 'hold', target, by: 10, autoReverse: true, repeat: 2 };
  expect([0.5, 1, 1.5, 2, 3, 4, 9].map((seconds) => look(single(teeter), 1, seconds)!.rotation)).toEqual([5, 10, 5, 0, 10, 0, 0]);
  const color: TimeNode = { type: 'color', duration: 1, fill: 'hold', target, attribute: ['fillcolor'], to: { color: { rgb: '0000FF' } } };
  const all = withTiming(single(color)), fillAt = (seconds: number) => JSON.stringify(paintSlideAt(all, all.slides[0]!, 1, seconds, environment));
  expect(fillAt(0.5)).toContain('[128,0,128,1]');
  expect(fillAt(1)).toContain('[0,0,255,1]');
});

test('a path moves the shape by shares of the slide, at its pace', () => {
  const along = effect('clickEffect', [{ type: 'motion', duration: 2, fill: 'hold', path: 'M 0 0 L 0.5 0 E', target, attribute: ['ppt_x', 'ppt_y'] }], { accelerate: 0.5, decelerate: 0.5 });
  const timing = main(click([0, along]));
  expect([0, 0.5, 1, 2, 5].map((seconds) => look(timing, 1, seconds)!.x)).toEqual([0, 60, 240, 480, 480]);
});

test('what goes on until the next click ends with it, what goes on for ever does not', () => {
  const spin = (more: Partial<TimeNode>): Timing => main(click([0, effect('clickEffect', [{ type: 'rotate', by: 360, duration: 2, fill: 'hold', target }], { repeat: 'indefinite', ...more })]), click([0, effect('clickEffect', [])]));
  expect(look(spin({}), 1, 3)).toMatchObject({ rotation: 180 });
  expect(look(spin({}), 2, 0.5)).toMatchObject({ rotation: 90 });
  expect(look(spin({ end: [{ event: 'onNext', delay: 0, target: { slide: true } }], fill: 'remove' }), 2, 0.5)?.rotation ?? 0).toBe(0);
});

test('an effect may hide or dim its shape when it is over, or on the next click', () => {
  const after = (follows: 'sameClick' | 'nextClick'): Timing => main(
    click([0, effect('clickEffect', flyIn, { id: '5', followers: [{ type: 'set', duration: 0.001, fill: 'hold', follows, afterEffect: true, target, attribute: ['style.visibility'], to: 'hidden', start: follows === 'sameClick' ? [{ event: 'end', delay: 0, node: '5' }] : [] }] })]),
    click([0, effect('clickEffect', [])]),
  );
  expect([0.4, 0.6].map((seconds) => look(after('sameClick'), 1, seconds)!.visible)).toEqual([true, false]);
  expect([look(after('nextClick'), 1, 9)!.visible, look(after('nextClick'), 2, 0)!.visible]).toEqual([true, false]);
});

test('paragraphs come one by one', () => {
  const list: Shape = { ...box, text: richText([paragraph('one'), paragraph('two')]) };
  const line = (index: number): TimeNode => effect('clickEffect', flyIn.map((node) => ({ ...node, target: { shape: '2', paragraphs: [index, index] as const } })));
  const all = withTiming(main(click([0, line(0)]), click([0, line(1)])), list), slide = all.slides[0]!;
  const texts = (step: number, seconds: number) => [...items(paintSlideAt(all, slide, step, seconds, environment))].flatMap((item) => (item.type === 'text' ? item.text : []));
  expect([texts(0, 0), texts(1, 1), texts(2, 0.1), texts(2, 9)]).toEqual([[], ['one'], ['one', 'two'], ['one', 'two']]);
  // It comes from below the slide by its own height, not that of the shape.
  const { y } = slideAt(all, slide, 1, 0, environment).shapes['2']!.paragraphs![0]!;
  expect(y).toBeGreaterThan(540 - 150);
  expect(y).toBeLessThan(540 - 100);
});

test('text letter by letter', () => {
  const word: Shape = { ...box, text: richText('ab c') };
  const timing = main(click([0, effect('clickEffect', [appear()], { iterate: { by: 'letter', delay: 0.1 } })]));
  const letters = (seconds: number) => look(timing, 1, seconds, word)!.letters!.map(({ from, look: { visible } }) => [from, visible]);
  expect(letters(0.15)).toEqual([[0, true], [1, true], [3, false]]);
  expect(stepsIn(withTiming(timing, word))[0]!.steps[1]!.seconds).toBeCloseTo(0.201);
});

test('letters that wait are not there yet, or still there, and in the end the text is as it was', () => {
  const list: Shape = { ...box, text: richText([paragraph('ab', { bullet: { type: 'character', text: '•' } }), paragraph('cd')]) }, still = paintSlide(withTiming(undefined, list), withTiming(undefined, list).slides[0]!, environment);
  const byLetter = (target: TimeNode['target'], to: string) => effect('clickEffect', [appear(0, { to, ...(target && { target }) })], { iterate: { by: 'letter', delay: 0.1 } });
  const whole = withTiming(main(click([0, byLetter({ shape: '2' }, 'visible')]), click([0, byLetter({ shape: '2' }, 'hidden')])), list), slide = whole.slides[0]!;
  const seen = (all: Presentation, step: number, seconds: number): string => [...items(paintSlideAt(all, all.slides[0]!, step, seconds, environment))].flatMap((item) => (item.type === 'group' && item.clip ? 'letter' : item.type === 'text' && item.text === '•' ? '•' : [])).join(' ');
  // A paragraph whose letters are all there is painted in one again.
  expect([seen(whole, 0, 0), seen(whole, 1, 0.05), seen(whole, 1, 0.25)]).toEqual(['', '• letter', '• letter']);
  expect([seen(whole, 2, 0.05), seen(whole, 2, 0.15), seen(whole, 2, 0.25)]).toEqual(['letter', '', 'letter']);
  expect(slideAt(whole, slide, 1, 9, environment).shapes['2']!.visible).toBe(true);
  expect(slideAt(whole, slide, 2, 9, environment).shapes['2']!.visible).toBe(false);
  expect([...items(paintSlideAt(whole, slide, 1, 9, environment))].filter(({ type }) => type === 'text')).toEqual([...items(still)].filter(({ type }) => type === 'text'));

  const second = withTiming(main(click([0, byLetter({ shape: '2', paragraphs: [1, 1] }, 'visible')])), list);
  expect([seen(second, 0, 0), seen(second, 1, 0.05)]).toEqual(['•', '• letter']);
});

test('a shape that plays something when it is clicked', () => {
  const sequence: TimeNode = {
    type: 'sequence', id: '9', nodeType: 'interactiveSeq', start: [{ event: 'onClick', delay: 0, target: { shape: '3' } }],
    children: [{ type: 'parallel', fill: 'hold', start: [{ delay: 0 }], children: [effect('clickEffect', flyIn)] }],
  };
  const all = withTiming({ root: { type: 'parallel', nodeType: 'tmRoot', children: [sequence] } }, box, { ...box, id: '3' }), slide = all.slides[0]!;
  expect(stepsOf(all, slide)).toMatchObject([{ steps: [{ seconds: 0 }] }, { trigger: '3', steps: [{ seconds: 0 }, { seconds: 0.5, shapes: ['2'] }] }]);
  expect(slideAt(all, slide, 0, 9).shapes['2']).toMatchObject({ visible: false });
  expect(slideAt(all, slide, 0, 9, undefined, { 3: { step: 1, seconds: 1 } }).shapes['2']).toMatchObject({ visible: true, y: 0 });
});

test('films play by command', () => {
  const play = (text: string): TimeNode => effect('clickEffect', [{ type: 'command', command: { type: 'call', text }, duration: 0.001, fill: 'hold', target }]);
  const all = withTiming(main(click([0, play('playFrom(2.0)')]), click([0, play('togglePause')]))), slide = all.slides[0]!;
  expect(slideAt(all, slide, 1, 3).media).toEqual({ 2: { playing: true, at: 5, since: 3 } });
  expect(slideAt(all, slide, 2, 3).media['2']).toMatchObject({ playing: false });
});

// ---- scenes ----

function* items(scene: Scene): Generator<Item> {
  for (const item of scene) {
    yield item;
    if (item.type === 'group') yield* items(item.items);
  }
}

test('a slide where nothing moves is painted as ever, and one that wipes is cut', () => {
  const still = withTiming(undefined), wipe = withTiming(single(appear(), { type: 'effect', transition: 'in', effect: 'wipe(left)', duration: 1, target }));
  expect(paintSlideAt(still, still.slides[0]!, 0, 0, environment)).toEqual(paintSlide(still, still.slides[0]!, environment));
  const clip = [...items(paintSlideAt(wipe, wipe.slides[0]!, 1, 0.5, environment))].find((item): item is GroupItem => item.type === 'group' && item.clip !== undefined)!.clip!;
  expect(pathBounds(clip).width).toBeCloseTo(101, 0);
  expect(paintSlideAt(wipe, wipe.slides[0]!, 1, 1, environment)).toHaveLength(2);
  expect(paintSlideAt(wipe, wipe.slides[0]!, 0, 0, environment)).toHaveLength(1);
});

test('a circle is round, whatever it opens', () => {
  const across = (aspect: number): number[] => { const ends = MASKS.circleOut(0.5, aspect).flatMap((command) => (command[0] === 'C' ? [command.slice(-2) as unknown as [number, number]] : [])); return [0, 1].map((axis) => Math.max(...ends.map((end) => end[axis]!)) - 0.5); };
  const [x, y] = across(2);
  expect(x! * 2).toBeCloseTo(y!);
  expect(Math.hypot(1, 0.5)).toBeCloseTo(2 * y!); // half of the way to the corners of what is 2 by 1
});

test('a wheel with more spokes than anybody can see', () => {
  const slides: Slide[] = [{ id: '256', layout, shapes: [box] }, { id: '257', layout, shapes: [box], transition: { type: 'wheel', duration: 1, options: { spokes: '4000000000' } } }];
  expect(paintPassage({ ...blank, slides }, slides[0], slides[1]!, 0.5, environment).length).toBeGreaterThan(1);
});

test('every transition begins with the old slide, ends with the new one and paints both between', () => {
  const slides: Slide[] = [{ id: '256', layout, shapes: [box] }, { id: '257', layout, shapes: [{ ...box, id: '3', fill: { type: 'solid', color: { rgb: '0000FF' } } }] }];
  const presentation = { ...blank, slides }, has = (scene: Scene, color: string) => JSON.stringify(scene).includes(color), old = '[255,0,0,1]', fresh = '[0,0,255,1]';
  const kinds = ('fade push cover pull wipe split blinds checker randomBar comb circle diamond plus wedge dissolve strips wheel zoom newsflash flash reveal pan conveyor gallery ferris prism flip switch doors window '
    + 'flythrough warp ripple honeycomb glitter vortex shred curtains drape wind airplane origami peelOff pageCurlSingle pageCurlDouble fallOver crush fracture prestige unheardOf').split(' ');
  for (const type of kinds) {
    const at = (seconds: number) => paintPassage(presentation, slides[0], { ...slides[1]!, transition: { type, duration: 1 } }, seconds, environment);
    expect([type, has(at(0), old), has(at(0), fresh), has(at(1), old), has(at(1), fresh)]).toEqual([type, true, false, false, true]);
    const early = at(0.15), late = at(0.6);
    expect(has(early, old) || has(late, old), type).toBe(true);
    expect(has(early, fresh) || has(late, fresh), type).toBe(true);
    expect(JSON.stringify([early, late]), type).not.toMatch(/null|NaN/);
  }
});

test('between slides that push each other no black shines through', () => {
  const slides: Slide[] = [{ id: '256', layout, shapes: [box] }, { id: '257', layout, shapes: [] }];
  for (const type of ['push', 'prism']) {
    const at = (seconds: number): Scene => paintPassage({ ...blank, slides }, slides[0], { ...slides[1]!, transition: { type, duration: 1 } }, seconds, environment);
    expect(at(0.5)[0], type).toEqual(at(0)[0]); // the old slide stands behind both
  }
});

test('what is over is worked out once, unless something of it goes on', () => {
  const shapes = ['2', '3', '4'].map((id): Shape => ({ ...box, id }));
  const on = (shape: string, more: Partial<TimeNode> = {}) => click([0, effect('clickEffect', flyIn.map((node) => ({ ...node, target: { shape } })), more)]);
  const asked = (first: Partial<TimeNode>) => {
    let boxes = 0;
    const timing = main(on('2', first), on('3'), on('4')), all = withTiming(timing, ...shapes), options = { boxOf: () => { boxes++; return { x: 0, y: 0, width: 100, height: 100 }; } };
    const frames = [0, 0.1, 0.6].map((seconds) => { boxes = 0; return { state: stateAt(all, timing, { step: 3, seconds }, options), boxes }; });
    expect(frames.map(({ state }) => state)).toEqual([0, 0.1, 0.6].map((seconds) => stateAt(all, timing, { step: 3, seconds }, { boxOf: options.boxOf })));
    return frames.map(({ boxes }) => boxes);
  };
  expect(asked({})).toEqual([9, 3, 3]);
  expect(asked({ repeat: 'indefinite' })).toEqual([9, 9, 9]);
  expect(asked({ followers: [{ ...appear(), to: 'hidden', follows: 'nextClick' }] }).slice(1)).not.toContain(3);
});

test('what is left to chance is the same whenever a moment is painted, and another each time it is played', () => {
  const jump = (at: number, value: string) => ({ at, value }), timing = single({ ...flyIn[1]!, duration: 1, keyframes: [jump(0, '#ppt_x'), jump(0.5, '#ppt_x+rand(1)'), jump(1, '#ppt_x+rand(1)')] });
  const all = withTiming(timing), options = { boxOf: () => ({ x: 100, y: 100, width: 200, height: 100 }) };
  const x = (seconds: number, seed: number) => Math.round((stateAt(all, timing, { step: 1, seconds, seed }, options).shapes['2']?.x ?? 0) * 100) / 100;
  expect(x(0.5, 7)).toBe(x(0.5, 7));
  expect(new Set([x(0.5, 7), x(5, 7), x(0.5, 8), x(5, 8)]).size).toBe(4);
  expect(x(0.75, 7)).toBeCloseTo((x(0.5, 7) + x(5, 7)) / 2, 1); // straight from one to the other
  for (const seed of [1, 2, 3]) { expect(x(5, seed)).toBeGreaterThan(0); expect(x(5, seed)).toBeLessThan(all.width); }
});

test('what is sheared leans over about its middle', () => {
  const lean: TimeNode = { type: 'animate', duration: 1, fill: 'hold', target, attribute: ['xshear'], from: 0, to: '-1.0' }, all = withTiming(single(lean));
  const scene = paintSlideAt(all, all.slides[0]!, 1, 1, environment), { transform: [a, b, c, d, e, f] = [1, 0, 0, 1, 0, 0] } = scene.at(-1) as GroupItem;
  const at = (x: number, y: number) => [a * x + c * y + e, b * x + d * y + f].map(Math.round);
  expect([at(100, 100), at(200, 150), at(300, 200)]).toEqual([[150, 100], [200, 150], [250, 200]]);
});

test('a bounce goes past the end and back, and ends where it would without', () => {
  const way = (node: TimeNode, key: 'x' | 'y' | 'rotation' | 'scaleX') => Array.from({ length: 21 }, (_, i) => look(single({ ...node, duration: 1, fill: 'hold', target, bounce: 0.5 }), 1, i / 20)![key]);
  const paths = [
    way({ type: 'motion', path: 'M 0 0 L 0.1 0 E' }, 'x').map((x) => x / 96), way({ type: 'rotate', by: 90 }, 'rotation').map((turn) => turn / 90),
    way({ type: 'scale', by: { x: 2, y: 2 } }, 'scaleX').map((scale) => scale - 1), way({ ...flyIn[2]!, keyframes: [{ at: 0, value: '#ppt_y' }, { at: 1, value: '#ppt_y+0.1' }] }, 'y').map((y) => y / 54),
  ];
  for (const path of paths) {
    expect([path[0], path[5], path[10], path[20]].map((share) => Math.round(share! * 1000))).toEqual([0, 500, 1000, 1000]);
    expect(Math.max(...path)).toBeGreaterThan(1.03);
    expect(Math.min(...path.slice(10))).toBeLessThan(0.995);
    expect(path).toEqual(paths[0]!.map((share) => expect.closeTo(share, 6)));
  }
});

test('morph carries a shape from its old place to the new one', () => {
  const star: Shape = { ...box, name: '!!star' }, moved: Shape = { ...star, id: '7', frame: { x: 500, y: 100, width: 400, height: 100 } };
  const slides: Slide[] = [{ id: '256', layout, shapes: [star] }, { id: '257', layout, shapes: [moved], transition: { type: 'morph', duration: 2 } }];
  const [, carried] = paintPassage({ ...blank, slides }, slides[0], slides[1]!, 1, environment) as GroupItem[];
  const [a, , , d, e] = carried!.transform!;
  expect([a, d]).toEqual([0.75, 1]);       // 300 wide on the way from 200 to 400
  expect(a * 500 + e).toBeCloseTo(300);
});

test('what looks different on the other slide passes into that, and what is the same is there once', () => {
  const [red, blue] = ['FF0000', '0000FF'].map((rgb, i): Shape => ({ ...box, id: `${i}`, name: '!!star', fill: { type: 'solid', color: { rgb } } })) as [Shape, Shape];
  const middle = (from: Shape, to: Shape): Scene => paintPassage({ ...blank, slides: [{ id: '256', layout, shapes: [from] }, { id: '257', layout, shapes: [to] }] }, { id: '256', layout, shapes: [from] }, { id: '257', layout, shapes: [to], transition: { type: 'morph', duration: 2 } }, 1, environment);
  const [, both] = middle(red, blue) as GroupItem[];
  expect(both!.items.map((item) => item.type === 'group' && [item.opacity, item.blend])).toEqual([[expect.closeTo(0.5), undefined], [expect.closeTo(0.5), 'add']]);
  const [, one] = middle(red, { ...red, frame: { ...red.frame!, x: 50 } }) as GroupItem[];
  expect([one!.opacity, one!.items.some((item) => item.type === 'group' && item.blend)]).toEqual([undefined, false]);
});

test('an animation is for a box of a diagram, as Office names them, or for a point with all of its boxes', () => {
  const xml = '<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:ptLst><dgm:pt modelId="{P}"/>'
    + '<dgm:pt modelId="{1}" type="pres"><dgm:prSet presAssocID="{P}"/></dgm:pt><dgm:pt modelId="{2}" type="pres"><dgm:prSet presAssocID="{P}"/></dgm:pt></dgm:ptLst></dgm:dataModel>';
  const shapes = ['2/{1}', '2/{2}', '2/node/{Q}'].map((id, i): Shape => ({ ...box, id, frame: { x: 100 * i, y: 0, width: 50, height: 50 } }));
  const diagram = { type: 'diagram', id: '2', frame: { x: 0, y: 0, width: 300, height: 50 }, parts: { data: 'data' }, shapes } as const satisfies Drawing;
  const left = (part: string): number => {
    const all = { ...withTiming(single(appear(0, { target: { ...target, part: { diagram: part } } })), diagram), media: { data: { type: 'text/xml', data: new TextEncoder().encode(xml) } } };
    const count = (items: Scene): number => items.reduce((sum, item) => sum + (item.type === 'group' ? count(item.items) : item.type === 'path' && item.fill?.type === 'solid' && item.fill.color[1] === 0 ? 1 : 0), 0);
    return count(paintSlideAt(all, all.slides[0]!, 0, 0, environment));
  };
  expect(['{1}', '{P}', 'node/{Q}', '{Q}', '{other}'].map(left)).toEqual([2, 1, 2, 2, 3]);
});

test('points of a diagram move and change color by themselves, by their own size', () => {
  const shapes = ['{A}', '{B}'].map((id, i): Shape => ({ ...box, id, frame: { x: 150 * i, y: 0, width: 100, height: 50 } }));
  const diagram = { type: 'diagram', id: '2', frame: { x: 200, y: 100, width: 250, height: 50 }, parts: {}, shapes } as const satisfies Drawing;
  const second = { ...target, part: { diagram: '{B}' } }, blue: TimeNode = { type: 'color', duration: 1, fill: 'hold', target: second, attribute: ['fillcolor'], to: { color: { rgb: '0000FF' } } };
  const fly: TimeNode = { type: 'animate', duration: 1, fill: 'hold', target: second, attribute: ['ppt_x'], keyframes: [{ at: 0, value: '0-#ppt_w/2' }, { at: 1, value: '#ppt_x' }], steps: 'linear' };
  const { parts } = look(single(appear(0, { target: second }), fly), 1, 0, diagram)!;
  expect(parts!['{B}']!.x).toBeCloseTo(-450); // from 350–450 to just outside of the slide, and not by the width of the whole
  const all = withTiming(single(blue), diagram), scene = paintSlideAt(all, all.slides[0]!, 1, 1, environment);
  const fills = (items: Scene): unknown[] => items.flatMap((item) => (item.type === 'group' ? fills(item.items) : item.type === 'path' && item.fill?.type === 'solid' ? [item.fill.color.slice(0, 3).join()] : []));
  expect(fills(scene).slice(-2)).toEqual(['255,0,0', '0,0,255']);
});
