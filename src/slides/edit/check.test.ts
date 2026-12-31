import { expect, test } from 'vitest';
import { newChart, setTitle } from '../../core/chart/edit/index.ts';
import { table } from '../../core/drawing/edit/index.ts';
import type { Drawing, Group, ObjectFrame, Shape } from '../../core/drawing/model.ts';
import { shownBy } from '../../core/drawing/object-charts.ts';
import { applyAll } from '../../core/document/op.ts';
import { plainText, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide, SlideComment, TimeNode } from '../model.ts';
import { addAnimation, animationsOf } from './animations.ts';
import { EFFECTS } from './effects/index.ts';
import { repair, validate } from './check.ts';

const blank = createPresentation(), [layout, second] = Object.keys(blank.layouts) as [string, string], master = blank.masterOrder[0]!;
const box = (id: string, more: Partial<Shape> = {}): Shape => ({ type: 'shape', id, frame: { x: 0, y: 0, width: 10, height: 10 }, ...more });
const slide = (id: string, ...shapes: Drawing[]): Slide => ({ id, layout, shapes });
const deck = (...slides: Slide[]): Presentation => ({ ...blank, slides });
const comment = (id: string, more: Partial<SlideComment> = {}): SlideComment => ({ id, author: '1', text: richText('c'), ...more });

// What is wrong with it is said, and gone once it is repaired; the rest is as it was.
function mended(broken: Presentation, ...faults: string[]): Presentation {
  expect([...validate(broken)].map((fault) => faults.find((part) => fault.includes(part)) ?? fault)).toEqual(faults);
  const whole = applyAll(broken, repair(broken));
  expect([...validate(whole)]).toEqual([]);
  expect(repair(whole)).toEqual([]);
  return whole;
}

test('the chart of an embedded object is edited like any other, and only put right from then on', () => {
  const chart = newChart('column'), { series: [first, ...others] } = chart, broken = { ...chart, series: [first!, { ...others[0]!, index: first!.index }] };
  const object: Drawing = { type: 'object', id: '2', frame: { x: 0, y: 0, width: 10, height: 10 }, program: 'MSGraph.Chart.8', ...shownBy(broken) }, read = deck(slide('256', object));
  expect([[...validate(read)], repair(read)]).toEqual([[], []]);
  const edited = applyAll(read, setTitle(read, { path: ['slides', 0, 'shapes', 0] }, 'Sold').ops);
  expect(plainText((edited.slides[0]!.shapes[0] as ObjectFrame).chart!.title!.text!)).toBe('Sold');
  mended(edited, 'the chart 2');
});

test('a new presentation has nothing wrong with it', () => {
  expect([...validate(blank)]).toEqual([]);
  expect(repair(blank)).toEqual([]);
});

test('slides have ids of their own and a layout that is there', () => {
  const { slides } = mended(deck(slide('256'), slide('256'), { ...slide('257'), layout: 'gone' }), 'two slides have the id 256', 'which is not there');
  expect(slides.map(({ id }) => id)).toEqual(['256', '258', '257']);
  expect(blank.layouts[slides[2]!.layout]).toBeDefined();
});

test('oversized imported numbers and the last available number do not prevent fresh ids', () => {
  const broken = deck(slide('2147483647', box('2'), box('2'), box('Infinity'), box('9007199254740992'), box('2')),
    slide('256'), slide('256'), slide('256'));
  const fixed = mended(broken, 'two slides', 'two slides', 'two shapes', 'two shapes');
  expect(fixed.slides.map(({ id }) => id)).toEqual(['2147483647', '256', '258', '257']);
  expect(fixed.slides[0]!.shapes.map(({ id }) => id)).toEqual(['2', '3', 'Infinity', '9007199254740992', '4']);
});

test('slides that have nothing left to stand on get the layouts of a new presentation', () => {
  const none = { ...deck({ ...slide('256'), layout: 'gone' }), layouts: {} }, [own] = Object.keys(blank.masters);
  const withMaster = mended({ ...none, masters: { m: { ...blank.masters[own!]!, layouts: [] } }, masterOrder: ['m'] }, 'which is not there');
  expect(withMaster.layouts[withMaster.slides[0]!.layout]).toMatchObject({ type: 'obj', master: 'm' });
  const withNothing = mended({ ...none, masters: {}, masterOrder: [], themes: {} }, 'which is not there');
  expect(withNothing.masters).toEqual(blank.masters);
  expect(Object.keys(withNothing.themes)).toEqual(Object.keys(blank.themes));
});

test('layouts that lost all masters get one', () => {
  const { masters, layouts } = mended({ ...deck(slide('256')), masters: {}, masterOrder: [] }, ...Object.keys(blank.layouts).map(() => 'which does not have it'));
  expect(Object.values(masters).flatMap((master) => master.layouts).sort()).toEqual(Object.keys(layouts).sort());
});

test('the sections have all slides in their order', () => {
  const { sections } = mended({ ...deck(slide('256'), slide('257'), slide('258')), sections: [{ id: '{A}', name: 'A', slides: ['257', '9'] }, { id: '{B}', name: 'B', slides: ['258'] }] }, 'the sections');
  expect(sections!.map((section) => section.slides)).toEqual([['256', '257'], ['258']]);
  expect([...validate({ ...deck(slide('256')), sections: [] })]).toEqual([]); // none is what it says
  const comma = mended({ ...deck(slide('a,b')), sections: [{ id: 'one', name: 'A', slides: ['a', 'b'] }] }, 'the sections');
  expect(comma.sections![0]!.slides).toEqual(['a,b']);
});

test('a show has only slides that are there', () => {
  expect(mended({ ...deck(slide('256')), customShows: [{ id: '1', name: 'S', slides: ['9', '256', '8'] }] }, 'the show S').customShows![0]!.slides).toEqual(['256']);
});

test('masters and layouts belong together', () => {
  const own = blank.masters[master]!, without = { ...own, layouts: own.layouts.filter((id) => id !== second) };
  expect(mended({ ...blank, masters: { [master]: without } }, `the layout ${second}`).masters[master]!.layouts).toContain(second);
  expect(mended({ ...blank, layouts: { ...blank.layouts, [second]: { ...blank.layouts[second]!, master: 'gone' } } }, `the layout ${second}`, 'lists other layouts').layouts[second]!.master).toBe(master);
  expect(mended({ ...blank, masterOrder: [master, 'gone', master] }, 'the order of the masters').masterOrder).toEqual([master]);
  expect(mended({ ...blank, masters: { [master]: { ...own, theme: 'gone' } } }, 'has no theme').masters[master]!.theme).toBe(own.theme);
});

test('shapes have ids of their own, also in groups, and a group has something in it', () => {
  const group = (id: string, ...children: Drawing[]): Group => ({ type: 'group', id, frame: box('').frame!, inner: box('').frame!, children });
  const { slides: [first] } = mended(deck(slide('256', box('2'), group('3', box('2')), group('4', group('5')))), 'two shapes have the id 2', 'the group 5');
  expect(first!.shapes).toMatchObject([{ id: '2' }, { id: '3', children: [{ id: '4' }] }]);
});

test('a table without rows or columns is none', () => {
  const whole = (id: string): Drawing => ({ ...table(1, 1, { x: 0, y: 0, width: 10 }), id }), empty = (id: string): Drawing => ({ ...table(0, 0, { x: 0, y: 0, width: 10 }), id, frame: box('').frame! });
  const group: Group = { type: 'group', id: '4', frame: box('').frame!, inner: box('').frame!, children: [empty('5')] };
  expect(mended(deck(slide('256', empty('2'), whole('3'), group)), 'the table 2', 'the table 5').slides[0]!.shapes.map(({ id }) => id)).toEqual(['3']);
});

test('each place of a layout is kept free once', () => {
  const holder = (id: string, text = ''): Shape => ({ type: 'shape', id, placeholder: { type: 'title' }, text: richText(text) });
  expect(mended(deck(slide('256', holder('2'), holder('3'), holder('4', 'full'))), 'two empty placeholders').slides[0]!.shapes.map(({ id }) => id)).toEqual(['2', '4']);
});

test('connectors, animations and comments are for shapes that are there', () => {
  const start = deck(slide('256', box('2'), box('3'), box('4', { connector: { start: { shape: '2', site: 0 }, end: { shape: '3', site: 0 } } })));
  const at = (index: number) => ({ drawings: [{ path: ['slides', 0, 'shapes', index] }] });
  const one = applyAll(start, addAnimation(start, at(0), { effect: EFFECTS.entrance.fade }).ops), both = applyAll(one, addAnimation(one, at(1), { effect: EFFECTS.entrance.fade }).ops), all = both.slides[0]!;
  const { slides: [left] } = mended({
    ...both, commentAuthors: { 1: { name: 'Ann' } }, slides: [{ ...all, shapes: all.shapes.slice(1), comments: [comment('a', { shape: '2' }), comment('b', { parent: 'gone' }), comment('c', { parent: 'b' }), comment('d', { author: '7' })] }],
  }, 'the connector 4', 'the shape 2, which is not there', 'the comment a is about', 'the comment b answers', 'the comment d has no author');
  expect(left!.shapes[1]).toMatchObject({ connector: { end: { shape: '3' } } });
  expect(animationsOf({ ...both, slides: [left!] }, ['slides', 0]).map(({ shape }) => shape)).toEqual(['3']);
  expect(left!.comments!.map(({ id }) => id)).toEqual(['a', 'd']);
});

test('a broken chain of replies goes together, and a loop keeps every comment', () => {
  const replies = Array.from({ length: 1500 }, (_, i) => comment(String(i + 1), { parent: String(i) })).reverse();
  const cycle = [comment('a', { parent: 'b' }), comment('b', { parent: 'a' })];
  const comments = [comment('first'), ...replies, ...cycle, comment('a'), comment('last')];
  const broken = { ...deck({ ...slide('256'), comments }), commentAuthors: { 1: { name: 'Ann' } } };
  const fixed = mended(broken, 'two comments', 'answers one', 'answers itself');
  expect(fixed.slides[0]!.comments).toEqual([comment('first'), comment('a'), cycle[1], comment('last')]);
  expect(repair(broken)).toHaveLength(3);
});

test('two who animate a slide at the same time get one sequence with both', () => {
  const start = deck(slide('256', box('2'), box('3'))), animated = (index: number) => applyAll(start, addAnimation(start, { drawings: [{ path: ['slides', 0, 'shapes', index] }] }, { effect: EFFECTS.entrance.fade }).ops).slides[0]!;
  const [a, b] = [animated(0), animated(1)].map(({ timing }) => timing!.root!.children![0]!) as [TimeNode, TimeNode];
  const whole = mended({ ...start, slides: [{ ...animated(0), timing: { root: { type: 'parallel', children: [a, b] } } }] }, 'two main sequences');
  expect(animationsOf(whole, ['slides', 0]).map(({ shape }) => shape)).toEqual(['2', '3']);
});

test('tables, texts and files are whole', () => {
  const own = { ...table(2, 2, { x: 0, y: 0, width: 100 }), id: '2' }, [first, ...rows] = own.table.rows;
  const short = { ...own, table: { ...own.table, rows: [{ ...first!, cells: first!.cells.slice(1) }, ...rows] } };
  expect(mended(deck(slide('256', short)), 'the table 2').slides[0]!.shapes[0]).toMatchObject({ table: { rows: [{ cells: { length: 2 } }, { cells: { length: 2 } }] } });
  expect(mended(deck(slide('256', box('2', { text: { blocks: [] } }))), 'slides/0/shapes/0/text').slides[0]!.shapes[0]).toMatchObject({ text: richText('') });
  expect([...validate(deck(slide('256', { type: 'picture', id: '2', image: { type: 'image', media: 'gone.png' } })))]).toEqual(['the file gone.png is not there']);
});
