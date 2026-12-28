import { expect, test } from 'vitest';
import type { Shape } from '../../core/drawing/model.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { pathBounds } from '../../core/paint/bounds.ts';
import { multiply, transformPoint, type Item, type Matrix, type Scene } from '../../core/paint/scene.ts';
import { isParagraph, paragraph, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide, TimeNode, TimeTarget, Timing } from '../model.ts';
import { click as clickOn, next, pointAt, startShow } from '../show/index.ts';
import { timingOf } from './inherited.ts';
import { paintPassage, paintSlideAt, slideAt, stepsOf } from './index.ts';

const environment = { fonts: fixedFonts(), presets: await loadPresets() }, blank = createPresentation();
const layout = Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === 'Title and Content')!, { master } = blank.layouts[layout]!;
const badge: Shape = { type: 'shape', id: '40', frame: { x: 10, y: 10, width: 50, height: 50 }, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } } };

const show = (...targets: TimeTarget[]): TimeNode => ({
  type: 'parallel', start: [{ delay: 'indefinite' }],
  children: targets.map((target): TimeNode => ({ type: 'set', duration: 0.001, fill: 'hold', target, attribute: ['style.visibility'], to: 'visible' })),
});
const main = (...children: TimeNode[]): Timing => ({ root: { type: 'parallel', children: [{ type: 'sequence', id: '2', nodeType: 'mainSeq', children }] } });
const outline = richText([paragraph('One'), paragraph('', { level: 1 }), paragraph('Its first', { level: 1 }), paragraph('Two')]);
const title: Shape = { type: 'shape', id: '2', placeholder: { type: 'title' }, text: richText('Title') }, body: Shape = { type: 'shape', id: '3', placeholder: { type: 'object', index: 1 }, text: outline };
const own: Shape = { ...badge, id: '4' };

function deck(onMaster: (body: string) => Timing | undefined, slide: Partial<Slide> = {}, onLayout?: Timing): Presentation {
  const { shapes } = blank.masters[master]!, pattern = shapes.find(({ placeholder }) => placeholder?.type === 'body')!.id, timing = onMaster(pattern);
  return {
    ...blank, slides: [{ id: '256', layout, shapes: [title, body, own], ...slide }],
    masters: { ...blank.masters, [master]: { ...blank.masters[master]!, shapes: [...shapes, badge], ...(timing && { timing }) } },
    layouts: { ...blank.layouts, [layout]: { ...blank.layouts[layout]!, shapes: [...blank.layouts[layout]!.shapes, badge], ...(onLayout && { timing: onLayout }) } },
  };
}
const moved = (all: Presentation, step: number) => slideAt(all, all.slides[0]!, step, 1, environment).shapes;
const steps = (all: Presentation) => stepsOf(all, all.slides[0]!)[0]!.steps.map(({ shapes }) => shapes);

test('a slide without anything below it that moves has its own timing', () => {
  const timing = main(show({ shape: '4' })), all = deck(() => undefined, { timing });
  expect(timingOf(all.slides[0]!, all)).toBe(timing);
});

test('first the master, then the layout, then the slide, each with shapes of its own', () => {
  const all = deck(() => main(show({ shape: '40' })), { timing: main(show({ shape: '4' })) }, main(show({ shape: '40' })));
  expect(steps(all)).toEqual([[], ['master/40'], ['layout/40'], ['4']]);
  expect(moved(all, 1)).toMatchObject({ 'master/40': { visible: true }, 'layout/40': { visible: false }, 4: { visible: false } });
  const badges = (step: number): number => paintSlideAt(all, all.slides[0]!, step, 1, environment).filter(({ source }) => typeof source === 'object' && ['40', '4'].includes((source as { shape: string }).shape)).length;
  expect([0, 1, 2, 3].map(badges)).toEqual([0, 1, 2, 3]);
});

test('what a pattern does to a level of its text, a slide does to its paragraphs of that level', () => {
  const together = deck((shape) => main(show({ shape, paragraphs: [0, 0] }, { shape, paragraphs: [1, 1] })));
  expect(steps(together)).toHaveLength(3);  // the paragraphs of the first level
  expect(moved(together, 1)['3']!.paragraphs).toMatchObject({ 0: { visible: true }, 2: { visible: true }, 3: { visible: false } });
  const each = deck((shape) => main(show({ shape, paragraphs: [0, 0] }), show({ shape, paragraphs: [1, 1] })));
  expect(steps(each)).toHaveLength(4);
  expect(moved(each, 1)['3']!.paragraphs).toMatchObject({ 0: { visible: true }, 2: { visible: false } });
});

test('a slide may leave out what its placeholders would do, and one without the placeholder has no click for it', () => {
  const whole = (shape: string): Timing => main(show({ shape }), show({ shape: '40' }));
  expect(steps(deck(whole))).toEqual([[], ['3'], ['master/40']]);
  expect(steps(deck(whole, { showMasterAnimations: false }))).toEqual([[], ['master/40']]);
  expect(steps(deck(whole, { shapes: [title] }))).toEqual([[], ['master/40']]);
  expect(steps(deck(whole, { showMasterShapes: false }))).toEqual([[], ['3']]);
});

test('a click on a shape of the master plays what it does', () => {
  const button: TimeNode = { ...show({ shape: '40' }), type: 'sequence', nodeType: 'interactiveSeq', start: [{ event: 'onClick', target: { shape: '41' } }], children: [show({ shape: '40' })] };
  const plain = deck(() => ({ root: { type: 'parallel', children: [button] } })), below = plain.masters[master]!;
  const all: Presentation = { ...plain, masters: { ...plain.masters, [master]: { ...below, shapes: [...below.shapes, { ...badge, id: '41', frame: { x: 900, y: 10, width: 50, height: 50 } }] } } };
  const begun = startShow(all, 0), spot = pointAt(all, begun, 920, 30, 1, environment);
  expect(spot).toEqual({ shape: 'master/41' });
  expect(clickOn(all, begun, spot, 1).clicks).toEqual([{ at: 1, shape: 'master/41' }]);
  expect(next(all, begun, 1).slide).toBeUndefined(); // it is no step of the slide's own
});

test('morph by word takes each to its new place', () => {
  const text = (id: string, x: number, words: string): Shape => ({ type: 'shape', id, name: 'Text', frame: { x, y: 100, width: 400, height: 50 }, body: { insetLeft: 0 }, text: richText(words) });
  const morph = (option: string): readonly number[] => {
    const slides: Slide[] = [{ id: '256', layout, shapes: [text('5', 0, 'red green')] }, { id: '257', layout, shapes: [text('5', 0, 'green red')], transition: { type: 'morph', duration: 2, options: { option } } }];
    return placesOf(paintPassage({ ...blank, slides }, slides[0], slides[1]!, 1, environment), 'red');
  };
  const [still = 0] = placesOf(paintSlideAt({ ...blank, slides: [] }, { id: '1', layout, shapes: [text('5', 0, 'red green')] }, 0, 0, environment), 'red');
  const last = placesOf(paintSlideAt({ ...blank, slides: [] }, { id: '1', layout, shapes: [text('5', 0, 'green red')] }, 0, 0, environment), 'red')[0]!;
  expect(last).toBeGreaterThan(still);
  for (const x of morph('byWord')) expect(x).toBeCloseTo((still + last) / 2, 0);
  expect(morph('byObject')[0]).toBeCloseTo(still);
});

test('of a text that has changed, the letters that are in both and look alike are drawn once', () => {
  const text = (words: string, rgb: string): Shape => ({ type: 'shape', id: '5', name: '!!Text', frame: { x: 0, y: 100, width: 400, height: 50 }, text: { ...richText(words), blocks: richText(words).blocks.map((block) => (isParagraph(block) ? { ...block, content: block.content.map((inline) => ({ ...inline, props: { ...inline.props, color: { rgb } } })) } : block)) } });
  const blended = (from: Shape, to: Shape): number => {
    const slides: Slide[] = [{ id: '256', layout, shapes: [from] }, { id: '257', layout, shapes: [to], transition: { type: 'morph', duration: 2, options: { option: 'byChar' } } }];
    const count = (items: Scene): number => items.reduce((sum, item) => sum + (item.type === 'group' ? (item.blend ? 1 : 0) + count(item.items) : 0), 0);
    return count(paintPassage({ ...blank, slides }, slides[0], slides[1]!, 1, environment));
  };
  expect(blended(text('12,104', '000000'), text('12,756', '000000'))).toBe(0);
  expect(blended(text('12,104', '000000'), text('12,756', 'FF0000'))).toBe(3); // 1, 2 and the comma
});

// Where a word can be seen, across the slide.
function placesOf(scene: Scene, word: string): number[] {
  const visit = (items: Scene, matrix: Matrix, from: number, to: number): number[] => items.flatMap((item: Item): number[] => {
    if (item.type === 'group') {
      const { x, width } = item.clip ? pathBounds(item.clip) : { x: -Infinity, width: Infinity };
      return visit(item.items, item.transform ? multiply(matrix, item.transform) : matrix, Math.max(from, x), item.clip ? x + width : to);
    }
    if (item.type !== 'text' || !item.text.includes(word)) return [];
    const x = item.x + (item.width ?? 0) * item.text.indexOf(word) / item.text.length;
    return x >= from - 1 && x < to - 1 ? [transformPoint(matrix, x, item.y)[0]] : [];
  });
  return visit(scene, [1, 0, 0, 1, 0, 0], -Infinity, Infinity);
}
