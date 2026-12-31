import { expect, test } from 'vitest';
import { nodesIn, textIn, trailTo, type AccessNode, type AccessRole } from '../../../core/access/index.ts';
import { loadPresets } from '../../../core/drawing/geometry/presets.ts';
import { painters } from '../../../core/drawing/paint/testing.ts';
import type { Drawing, Shape } from '../../../core/drawing/model.ts';
import { fixedFonts } from '../../../core/fonts/fixed-fonts.ts';
import { embedded, paragraph, richText, run } from '../../../core/text/text.ts';
import type { Scene, Tag } from '../../../core/paint/scene.ts';
import { createPresentation } from '../../create.ts';
import type { Presentation, Slide } from '../../model.ts';
import { pages, type SlideEnvironment } from '../index.ts';
import { accessSlide } from './index.ts';

const environment: SlideEnvironment = { fonts: fixedFonts(), ...painters, presets: await loadPresets() };
const blank = createPresentation(), layout = Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === 'Title and Content')!;
const box = (id: string, others: Partial<Shape> = {}): Shape => ({ type: 'shape', id, name: `Rectangle ${id}`, frame: { x: 100, y: 100, width: 200, height: 100 }, geometry: { preset: 'rect' }, ...others });
const withShapes = (shapes: readonly Drawing[], more: Partial<Slide> = {}): Presentation => ({ ...blank, slides: [{ id: '256', layout, shapes, ...more }] });
const read = (shapes: readonly Drawing[], more: Partial<Slide> = {}, own: SlideEnvironment = environment): AccessNode => { const all = withShapes(shapes, more); return accessSlide(all, all.slides[0]!, own); };
const all = (node: AccessNode, role: AccessRole): AccessNode[] => [...nodesIn(node)].filter((one) => one.role === role);
const only = (node: AccessNode, role: AccessRole): AccessNode => { const found = all(node, role); expect(found).toHaveLength(1); return found[0]!; };

test('a slide is called by its title, which is its heading, and its shapes are read in their order', () => {
  const slide = read([box('2', { placeholder: { type: 'title' }, text: richText('Plans') }), box('3', { text: richText('One') }), box('4')]);
  expect(slide.name).toBe('Slide 1: Plans');
  expect(only(slide, 'heading')).toMatchObject({ level: 1 });
  expect(textIn(slide)).toBe('Plans\nOne\nRectangle 4');
});

test('nothing is said of what is hidden or decoration, nor of a place to put something that nobody has filled', () => {
  const shapes = [box('2', { hidden: true }), box('3', { decorative: true }), box('4', { placeholder: { type: 'body', index: 1 } })];
  expect(read(shapes).children).toEqual([]);
  expect(read(shapes, {}, { ...environment, prompts: true }).children!.map(({ name }) => name)).toEqual(['Empty placeholder: Rectangle 4']);
});

test('paragraphs with bullets are lists, by their levels', () => {
  const item = (text: string, level: number) => paragraph(text, { level, bullet: { type: 'character', character: '•' } } as never);
  const [outer, inner] = all(read([box('2', { text: { blocks: [item('a', 0), item('b', 1), paragraph('c', { bullet: { type: 'none' } } as never)] } })]), 'list');
  expect([textIn(outer!), textIn(inner!)]).toEqual(['• a\n• b', '• b']);
});

test('the way to a letter goes through groups, in coordinates that count from each', () => {
  const group: Drawing = { type: 'group', id: '5', frame: { x: 50, y: 50, width: 400, height: 200 }, inner: { x: 0, y: 0, width: 800, height: 400 }, children: [box('6', { text: richText('in it') })] };
  const slide = read([group]), trail = trailTo(slide, { path: ['slides', 0, 'shapes', 0, 'children', 0, 'text'], offset: 2 })!;
  expect(trail.map(({ role }) => role)).toEqual(['slide', 'group', 'group', 'group', 'paragraph', 'text']);
  expect([trail[1]!.box, trail[2]!.box]).toEqual([{ x: 50, y: 50, width: 400, height: 200 }, { x: 50, y: 50, width: 100, height: 50 }]);
});

test('a shape that is turned has its text turned with it, and only once', () => {
  const [shape] = read([box('2', { text: richText('x'), frame: { x: 0, y: 0, width: 100, height: 100, rotation: 90 } })]).children!;
  expect(shape!.turn!.map(Math.round)).toEqual([0, 1, -1, 0]);
  expect(shape!.children![0]!.turn).toBeUndefined();
});

test('a table has heads where it is told that it has', () => {
  const cell = (text: string, more: object = {}) => ({ text: richText(text), ...more }), columns = [{ id: 'a', width: 50 }, { id: 'b', width: 50 }];
  const table = { type: 'table', id: '2', description: 'Ages', frame: { x: 10, y: 10, width: 100, height: 40 }, table: { columns, parts: { firstRow: true, firstColumn: true }, rows: [
    { id: 'r', height: 20, cells: [cell(''), cell('Age')] }, { id: 's', height: 20, cells: [cell('Ann', { columnSpan: 2 }), cell('', { merged: 'horizontal' })] },
  ] } } as unknown as Drawing;
  const found = only(read([table]), 'table');
  expect(found).toMatchObject({ name: 'Ages', rows: 2, columns: 2 });
  expect(found.children!.map(({ children }) => children!.map((one) => [one.role, textIn(one), one.columns]))).toEqual([[['cell', '', undefined], ['columnHeader', 'Age', undefined]], [['rowHeader', 'Ann', 2]]]);
  expect(trailTo(found, { path: ['shapes', 0, 'table', 'rows', 1, 'cells', 0, 'text'], offset: 1 })!.at(-1)!.text).toBe('Ann');
});

test('a shape that leads somewhere is a link, as is text that does', () => {
  const slide = read([box('2', { link: { url: 'https://example.com' } }), box('3', { text: { blocks: [paragraph([run('see '), run('here', { link: { url: 'https://example.org' } })])] } })]);
  expect(all(slide, 'link').map((link) => [link.url, textIn(link)])).toEqual([['https://example.com', 'Rectangle 2'], ['https://example.org', 'here']]);
});

test('fields say what they show', () => {
  expect(textIn(read([box('2', { text: { blocks: [paragraph([run('No. '), embedded({ type: 'field', id: '1', field: 'slidenum', text: '9' } as never)])] } })]))).toBe('No. 1');
});

test('a shared slide announces the new slide count when another slide is added', () => {
  const before = withShapes([box('2', { text: { blocks: [paragraph([embedded({ type: 'field', field: 'slidecount', text: '7' } as never)])] } })]);
  const slide = before.slides[0]!, after = { ...before, slides: [slide, { ...slide, id: '257' }] };
  expect(textIn(accessSlide(before, slide, environment))).toBe('1');
  expect(textIn(accessSlide(after, slide, environment))).toBe('2');
});

test('notes and comments come after the slide, comments with what they are about', () => {
  const notes = { shapes: [box('2', { placeholder: { type: 'body' }, text: richText('Say hello') })] };
  const comments = [{ id: 'c', author: 'a', text: richText('Really?'), shape: '2', characters: [4, 7] as const }, { id: 'd', author: 'a', text: richText('Yes'), parent: 'c' }];
  const presentation: Presentation = { ...withShapes([box('2', { text: richText('One two') })], { notes, comments }), commentAuthors: { a: { name: 'Ann' } } }, slide = accessSlide(presentation, presentation.slides[0]!, environment);
  expect(textIn(only(slide, 'notes'))).toBe('Say hello');
  expect(only(slide, 'marked')).toMatchObject({ refers: 'comment-c' });
  expect(textIn(only(slide, 'marked'))).toBe('two');
  expect(all(slide, 'comment').map(({ name }) => name)).toEqual(['Comment by Ann on “two”', 'Comment by Ann']);
  const [printed] = pages(presentation, { ...environment, access: accessSlide });
  expect(all(printed!.access!, 'comment')).toEqual([]);
  expect(all(printed!.access!, 'marked')).toEqual([]);
});

test('comment references inside groups update with their authors and use the original text paths', () => {
  const group: Drawing = {
    type: 'group', id: 'group', frame: { x: 20, y: 30, width: 300, height: 200 }, inner: { x: 0, y: 0, width: 300, height: 200 },
    children: [box('2', { text: richText('One two') })],
  };
  const comments = [
    { id: 'b', author: 'a', parent: 'c', text: richText('Yes') }, { id: 'c', author: 'a', parent: 'b', text: richText('Really?') },
    { id: 'd', author: 'a', text: richText('Which?'), shape: '2', characters: [4, 7] as const },
  ];
  const empty = withShapes([group]), marked = { ...empty, slides: [{ ...empty.slides[0]!, comments }], commentAuthors: { a: { name: 'Anne' } } };
  const before = accessSlide(empty, empty.slides[0]!, environment), after = accessSlide(marked, marked.slides[0]!, environment);
  expect(all(before, 'marked')).toHaveLength(0);
  expect(only(after, 'marked')).toMatchObject({ name: 'Comment by Anne', refers: 'comment-d' });
  expect(all(after, 'comment').map((node) => node.children![0]!.path)).toEqual(comments.map((_, i) => ['comments', i, 'text']));
  expect(all(after, 'comment')[2]).toMatchObject({ name: 'Comment by Anne on “two”', box: { x: 120, y: 130 } });
  const renamed = { ...marked, commentAuthors: { a: { name: 'Ann' } } };
  expect(only(accessSlide(renamed, marked.slides[0]!, environment), 'marked')).toMatchObject({ name: 'Comment by Ann' });
});

test('what has not changed is the same object after an edit', () => {
  const still = box('2', { text: richText('still') }), before = withShapes([still, box('3', { text: richText('a') })]), first = accessSlide(before, before.slides[0]!, environment);
  const after = { ...before, slides: [{ ...before.slides[0]!, shapes: [still, box('3', { text: richText('b') })] }] }, second = accessSlide(after, after.slides[0]!, environment);
  expect(second.children![0]).toBe(first.children![0]);
  expect(second.children![1]).not.toBe(first.children![1]);
  expect(accessSlide(after, after.slides[0]!, environment)).toBe(second);
});

test('the pages say what is on them where they are asked to, by the names that the groups have which show it', () => {
  const cell = { text: richText('Age') }, table = { type: 'table', id: '4', frame: { x: 0, y: 0, width: 50, height: 20 }, table: { columns: [{ id: 'a', width: 50 }], parts: { firstRow: true }, rows: [{ id: 'r', height: 20, cells: [cell] }] } } as unknown as Drawing;
  const shapes = [box('2', { placeholder: { type: 'title' }, text: richText('Plans') }), box('3', { text: richText('one\ntwo') }), table, box('5', { description: 'A square', fill: { type: 'solid', color: { rgb: 'FF0000' } } })];
  const [page] = pages(withShapes(shapes), { ...environment, access: accessSlide }), roles = new Map<string, Tag['role']>();
  const look = (items: Scene): void => items.forEach((item) => { if (item.type === 'group') { if (item.tag?.id) roles.set(item.tag.id, item.tag.role); look(item.items); } });
  look(page!.scene);
  const told = [...nodesIn(page!.access!)].flatMap(({ role, tag }) => (tag ? [`${role} ${roles.get(tag) ?? 'nowhere'}`] : []));
  expect(told).toEqual(['heading H1', 'paragraph P', 'paragraph P', 'table Table', 'row TR', 'columnHeader TH', 'paragraph P', 'picture Figure']);
  expect(roles.size).toBe(told.length);
  expect([...pages(withShapes(shapes), environment)][0]!.access).toBeUndefined();
});
