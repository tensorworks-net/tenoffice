// Animations in the three ways that a file has them: as the tree of PowerPoint 2002, as the records for each shape that
// older versions know, and as the DrawingML of 2007 for what neither can say.
import { expect, test } from 'vitest';
import { strictFile } from '../../../test/strict/ppt.ts';
import { drawnShapes } from '../../core/drawing/diagram-shapes.ts';
import { insertDiagram } from '../../core/drawing/edit/diagram/index.ts';
import type { DiagramFrame, Shape } from '../../core/drawing/model.ts';
import { applyAll } from '../../core/document/op.ts';
import { writeContainer, writeRecord, records } from '../../core/ole/records.ts';
import { caret, typeText } from '../../core/text/edit/index.ts';
import { paragraph, plainText, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Build, Presentation, Slide, TimeNode, TimeTarget, Timing } from '../model.ts';
import { animationHash } from './animation-hash.ts';
import { ppt } from './index.ts';
import { T } from './names.ts';
import { readOldAnimations } from './old-animation.ts';
import { writeOldAnimations } from './write-old-animation.ts';

const blank = createPresentation(), frame = { x: 72, y: 144, width: 216, height: 108 };
const withSlide = (changes: Partial<Slide>): Presentation => ({ ...blank, slides: [{ ...blank.slides[0]!, ...changes }] });
const box = (id: string, text = ''): Shape => ({ type: 'shape', id, frame, geometry: { preset: 'rect' }, ...(text && { text: richText(text.split('\n').map((line) => paragraph(line))) }) });
async function back(presentation: Presentation, change: (file: Uint8Array) => Uint8Array = (file) => file): Promise<Slide> {
  const file = await ppt.write!(presentation);
  expect(strictFile(file)).toEqual([]);
  return (await ppt.read!(change(file))).slides[0]!;
}

interface Effect extends TimeTarget { readonly id: number; readonly subtype?: number; readonly kind?: string; readonly by?: 'click' | 'after' | 'with'; readonly delay?: number; readonly more?: Partial<TimeNode> }
const effect = ({ id, subtype = 0, kind = 'entr', by = 'click', delay = 0, more, ...target }: Effect): TimeNode => ({
  type: 'parallel', nodeType: `${by}Effect`, preset: { class: kind, id, subtype }, fill: 'hold', group: 0, start: [{ delay }], ...more,
  children: [{ type: 'set', duration: 0.001, fill: 'hold', start: [{ delay: 0 }], target, attribute: ['style.visibility'], to: 'visible' }],
});
const timingOf = (effects: readonly Effect[], builds: readonly Build[] = []): Timing => ({
  root: { type: 'parallel', nodeType: 'tmRoot', duration: 'indefinite', restart: 'never', children: [{
    type: 'sequence', nodeType: 'mainSeq', duration: 'indefinite', concurrent: true, next: [{ event: 'onNext', delay: 0, target: { slide: true } }], previous: [{ event: 'onPrev', delay: 0, target: { slide: true } }],
    children: effects.map((each) => ({ type: 'parallel', fill: 'hold', start: [{ delay: 'indefinite' }], children: [effect(each)] })),
  }] },
  ...(builds.length > 0 && { builds }),
});
const effectsIn = (node: TimeNode | undefined): TimeNode[] => (!node ? [] : node.preset ? [node] : (node.children ?? []).flatMap(effectsIn));
const described = (timing: Timing | undefined): string[] => effectsIn(timing?.root).map(({ nodeType, preset, start, iterate, followers = [], children: [first] = [] }) => [
  nodeType, `${preset!.class} ${preset!.id}.${preset!.subtype}`, start?.[0]?.delay, first?.target?.paragraphs?.join('-'), iterate?.by, ...followers.map(({ type, to, follows }) => `${type} ${typeof to === 'string' ? to : ''} ${follows}`),
].filter(Boolean).join(' '));

// ---- for PowerPoint 2000 and before ----

test('the number by which PowerPoint knows whether its old records were changed', () => {
  // Out of its own files: of media without a record, and of a shape that flies in.
  expect([1031, 2053, 169990].map((shape) => animationHash([{ shape }]).toString(16))).toEqual(['241bbe20', '3710dad9', 'fa23b35f']);
  const data = Uint8Array.from('0000000700440000000000000000000001000100010c000000000d30'.match(/../g)!, (byte) => parseInt(byte, 16));
  expect(animationHash([{ shape: 89093, data }]).toString(16)).toBe('3a78c98e');
});

test('how shapes come in is there for PowerPoint 97 too', () => {
  const shapes = [box('1'), box('2', 'one\ntwo'), box('3'), box('4', 'four'), box('5'), box('6')], hidden = { type: 'set', attribute: ['style.visibility'], to: 'hidden', afterEffect: true, follows: 'nextClick' } as const;
  const timing = timingOf([
    { shape: '3', id: 22, subtype: 1 }, { shape: '2', paragraphs: [0, 0], id: 2, subtype: 8 }, { shape: '2', paragraphs: [1, 1], id: 2, subtype: 8 },
    { shape: '1', id: 23, subtype: 16, by: 'after', delay: 1.5, more: { followers: [hidden] } }, { shape: '4', id: 53, by: 'with', more: { iterate: { by: 'letter', delay: { share: 0.1 } } } },
    { shape: '5', id: 1, kind: 'exit' }, { shape: '5', id: 1 }, { shape: '6', id: 26 },
  ], [{ type: 'text', shape: '2', group: 0, by: 'p' }, { type: 'text', shape: '4', group: 0 }]);
  const written = writeOldAnimations(timing, shapes, { colors: { theme: {} as never }, sound: () => 0 }), nothing = new Map<never, never>();
  expect([...written.keys()]).toEqual(['3', '2', '1', '4', '6']); // what leaves first was there from the start
  const clients = new Map([...written].map(([id, data]) => [id, { text: [], animation: records(writeContainer(T.AnimationInfo, [writeRecord(T.AnimationInfoAtom, data, { version: 1 })]))[0]! }]));
  const read = readOldAnimations({ shapes, ids: nothing, clients, props: nothing, texts: nothing }, { links: nothing, embedded: nothing, media: nothing, sounds: nothing });
  expect(described(read)).toEqual([
    'clickEffect entr 22.1', 'clickEffect entr 2.8 0-0', 'clickEffect entr 2.8 1-1', 'afterEffect entr 23.16 1.5 set hidden nextClick',
    'afterEffect entr 1.0 letter', 'clickEffect entr 1.0', // of those that had no number then only that they come
  ]);
});

test('when an old version has changed its records, they count and not the tree', async () => {
  const deck = withSlide({ shapes: [box('1')], timing: timingOf([{ shape: '1', id: 10 }]) }), RECORD = [0x01, 0, 0xf1, 0x0f, 28, 0, 0, 0], EFFECT = 8 + 21;
  const changed = (file: Uint8Array): Uint8Array => {
    const at = file.findIndex((_, i) => RECORD.every((byte, k) => file[i + k] === byte)), copy = file.slice();
    copy.set([12, 2], at + EFFECT); // it flies in from the right
    return copy;
  };
  expect(described((await back(deck)).timing)).toEqual(['clickEffect entr 10.0']);
  expect(described((await back(deck, changed)).timing)).toEqual(['clickEffect entr 2.2']);
});

// ---- the tree ----

test('one automatic key time distributes all the points of a PowerPoint animation evenly', async () => {
  const animate: TimeNode = {
    type: 'animate', target: { shape: '1' }, attribute: ['ppt_w'], duration: 1,
    keyframes: [{ at: 1, value: '0' }, { at: 'indefinite', value: '0.8' }, { at: 0.9, value: '#ppt_w' }],
  };
  const timing: Timing = { root: { type: 'parallel', children: [animate] } };
  const slide = await back(withSlide({ shapes: [box('1')], timing }));
  expect(slide.timing?.root?.children?.[0]?.keyframes).toEqual([
    { at: 0, value: '0' }, { at: 0.5, value: '0.8' }, { at: 1, value: '#ppt_w' },
  ]);
});

test('animations of shapes that are not there any more are not written', async () => {
  const gone = timingOf([{ shape: '9', id: 10 }, { shape: '1', id: 10 }], [{ type: 'text', shape: '9', group: 0 }]);
  const { timing } = await back(withSlide({ shapes: [box('1')], timing: gone }));
  expect([described(timing), timing?.builds, timing?.root?.children?.[0]?.children?.length]).toEqual([['clickEffect entr 10.0'], undefined, 1]);
  expect((await back(withSlide({ shapes: [box('1')], timing: timingOf([{ shape: '9', id: 10 }]) }))).timing).toBeUndefined();
});

// ---- SmartArt ----

const point = (id: string) => ({ id: `{${id}}`, level: 0, text: richText(id) });
const start = withSlide({ shapes: [] }), inserted = insertDiagram(start, ['slides', 0, 'shapes'], { x: 50, y: 50, width: 400, height: 300 }, { layout: 'default' }, [point('A'), point('B')]);
const withDiagram = applyAll(start, inserted.ops);
const textsOf = (slide: Slide): string[] => (drawnShapes(slide.shapes[0] as DiagramFrame) ?? []).flatMap((shape) => (shape.type === 'shape' && shape.text ? [plainText(shape.text)] : []));

test('SmartArt that was edited has a drawing of what it is now, and points of it that come in', async () => {
  const id = withDiagram.slides[0]!.shapes[0]!.id, effects = ['{A}', '{B}'].map((diagram) => ({ shape: id, part: { diagram }, id: 10 }));
  const timing = timingOf(effects, [{ type: 'graphic', shape: id, group: 0, by: 'one' }]);
  const slide = await back({ ...withDiagram, slides: [{ ...withDiagram.slides[0]!, timing }] });
  expect(textsOf(slide)).toEqual(['A', 'B']);
  const parts = effectsIn(slide.timing?.root).map(({ children: [first] = [] }) => first?.target?.part);
  expect(parts).toEqual([{ diagram: expect.any(String) }, { diagram: expect.any(String) }]);
  expect(new Set(parts.map((part) => JSON.stringify(part))).size).toBe(2);
  expect(slide.timing?.builds).toMatchObject([{ type: 'graphic', shape: slide.shapes[0]!.id }]);
});

test('what is typed into the shapes that SmartArt is drawn as is kept', async () => {
  const read = await ppt.read!(await ppt.write!(withDiagram)), drawn = (read.slides[0]!.shapes[0] as DiagramFrame).shapes!;
  const at = drawn.findIndex((shape) => shape.type === 'shape' && shape.text && plainText(shape.text) === 'B');
  const typed = applyAll(read, typeText(read, caret(['slides', 0, 'shapes', 0, 'shapes', at, 'text'], 0), 'new ').ops);
  expect(textsOf(await back(typed))).toEqual(['A', 'new B']);
});
