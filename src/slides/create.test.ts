import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../core/drawing/model.ts';
import { encodePng } from '../core/image/png.ts';
import { applyAll } from '../core/document/op.ts';
import { isParagraph } from '../core/text/text.ts';
import {
  animate, bullets, cell, chart, createPresentation, link, numbers, paragraph, picture, pictureFrom, shape, table, textBox, type NewPresentation, type NewSlide, type Presentation,
} from './index.ts';
import { insertSlides } from './edit/index.ts';
import { EFFECTS } from './edit/effects/index.ts';
import { fromMarkdown } from './markdown/index.ts';
import { frameOf, sheetOf } from './resolve/index.ts';

const make = (slide: NewSlide, more: NewPresentation = {}): Presentation => createPresentation({ slides: [slide], ...more });
const layoutOf = ({ slides, layouts }: Presentation, index = 0) => layouts[slides[index]!.layout]!.name;
const kinds = ({ slides }: Presentation, index = 0) => slides[index]!.shapes.map(({ type, placeholder }) => placeholder?.type ?? type);
const said = (drawing: Drawing | undefined) => ((drawing as Shape).text?.blocks ?? []).filter(isParagraph).map(({ content }) => content.map(({ text }) => text).join(''));
const propsOf = (drawing: Drawing | undefined) => (drawing as Shape).text!.blocks.filter(isParagraph).map(({ props }) => props);
const WIDE = pictureFrom(encodePng({ width: 40, height: 10, data: new Uint8Array(1600).fill(90) }));
const ROWS = [['', 'a'], ['x', 1], ['y', 2]], FRAME = { x: 10, y: 20, width: 300, height: 100 };

test('a slide gets the layout that has as many places as there is content', () => {
  expect(layoutOf(make({ title: 'T' }))).toBe('Title Only');
  expect(layoutOf(make({}))).toBe('Blank');
  expect(layoutOf(make({ title: 'T', content: 'text' }))).toBe('Title and Content');
  expect(layoutOf(make({ title: 'T', content: ['one', 'other'] }))).toBe('Two Content');
  expect(layoutOf(make({ title: 'T', content: ['a', 'b', 'c', 'd'] }))).toBe('Comparison');
  expect(layoutOf(make({ title: 'T', content: shape('rect', FRAME) }))).toBe('Title Only');
  expect(() => make({ title: 'T', content: ['a', 'b', 'c'] })).toThrow(/3 places/);
  expect(() => make({ layout: 'Titel' })).toThrow(/no layout 'Titel', only 'Title Slide', /);
});

test('a list of paragraphs is one text, a list of anything else several', () => {
  expect(said(make({ content: [paragraph('a'), ...bullets(['b'])] }).slides[0]!.shapes[0])).toEqual(['a', 'b']);
  const mixed = make({ title: 'T', content: ['intro', paragraph('a'), shape('rect', FRAME), ...bullets(['b', 'c'])] });
  expect([layoutOf(mixed), mixed.slides[0]!.shapes.map(({ type, placeholder }) => placeholder?.type ?? type), said(mixed.slides[0]!.shapes[1]), said(mixed.slides[0]!.shapes[3])]).toEqual(['Two Content', ['title', 'object', 'shape', 'object'], ['intro', 'a'], ['b', 'c']]);
  expect(make({ content: [bullets(['a', 'b']), 'c'] }).slides[0]!.shapes.map(said)).toEqual([['a', 'b'], ['c']]);
});

test('things go into the places that are for them, whatever their order', () => {
  const deck = make({ layout: 'Picture with Caption', title: 'T', content: ['caption', picture(WIDE)] }), [, caption, photo] = deck.slides[0]!.shapes;
  expect(kinds(deck)).toEqual(['title', 'body', 'picture']);
  expect(said(caption)).toEqual(['caption']);
  expect(photo).toMatchObject({ type: 'picture', image: { crop: { left: expect.any(Number) } } }); // fills its place
  expect(() => make({ layout: 'Title Only', content: chart('pie', ROWS) })).toThrow(/'Title Only' has no place for this chart/);
});

test('list items take the marks of the design, other text does without', () => {
  const [, body] = make({ title: 'T', content: [paragraph('intro'), ...bullets(['a']), ...bullets(['b'], 1), ...numbers(['c'])] }).slides[0]!.shapes;
  expect(propsOf(body)).toEqual([{ bullet: { type: 'none' }, indentStart: 0, indentFirst: 0 }, {}, { level: 1 }, { bullet: { type: 'number', scheme: 'arabicPeriod' }, indentStart: 42, indentFirst: -42 }]);
  // Where the design has none they bring their own.
  expect(propsOf(make({ content: textBox(FRAME, bullets(['a'])) }).slides[0]!.shapes[0])).toEqual([{ bullet: { type: 'character', text: '•', font: 'Arial' }, indentStart: 22.5, indentFirst: -22.5 }]);
  expect(propsOf(make({ layout: 'Title Slide', content: 'plain' }).slides[0]!.shapes[0])).toEqual([{}]);
});

test('pictures keep their proportions', () => {
  const at = (options: Parameters<typeof picture>[1]) => make({ content: picture(WIDE, options) }).slides[0]!.shapes[0]!;
  expect(at({ frame: { x: 0, y: 0, width: 200 } }).frame).toMatchObject({ width: 200, height: 50 });
  expect(at({ frame: { x: 0, y: 0, width: 200, height: 200 } }).frame).toMatchObject({ y: 75, width: 200, height: 50 });
  expect(at({ frame: { x: 0, y: 0, width: 200, height: 200 }, crop: true })).toMatchObject({ frame: { height: 200 }, image: { crop: { left: 0.375, right: 0.375, top: 0, bottom: 0 } } });
  const twice = createPresentation({ slides: [{ content: picture(WIDE, { frame: { x: 0, y: 0 } }) }, { background: WIDE }] });
  expect(Object.keys(twice.media)).toHaveLength(1);
});

test('tables: spans, alignment, widths in proportion to the room', () => {
  const deck = make({ title: 'T', content: table([['a', 'b', 'c'], [cell('wide', { span: 2 }), 'd'], [cell('high', { rowSpan: 2 }), 'e', 'f'], [null, 'g', 'h']], { headerRows: 1, style: 'Light Style 1', columns: [2, 1, { width: 1, align: 'right' }] }) });
  const [, frame] = deck.slides[0]!.shapes;
  if (frame?.type !== 'table') throw new Error('no table');
  const { columns, rows, style, parts } = frame.table, room = frameOf(deck.layouts[deck.slides[0]!.layout]!.shapes[1]!, sheetOf(deck, deck.slides[0]!))!;
  expect(columns.map(({ width }) => Math.round((width / room.width) * 100))).toEqual([50, 25, 25]);
  expect([style, parts]).toEqual(['{9D7B26C5-4107-4FEC-AEDC-1716B250A1EF}', { firstRow: true, bandedRows: true }]);
  expect(rows.map(({ cells }) => cells.map(({ merged, columnSpan, rowSpan }) => merged ?? columnSpan ?? rowSpan ?? 0))).toEqual([[0, 0, 0], [2, 'across', 0], [2, 0, 0], ['down', 0, 0]]);
  expect(() => table([], { style: 'Nice' })).toThrow(/no table style 'Nice'/);
});

test('links go to slides by name, also to later ones; notes, sections and footers', () => {
  const deck = createPresentation({
    slides: [{ title: paragraph(link('there', '#end')) }, { name: 'end', section: 'Two', title: 'End', notes: 'Say it' }, { layout: 'Title Slide', title: 'Bye' }],
    footer: 'Us', slideNumber: true, hideTitleFooters: true,
  });
  expect(JSON.stringify(deck.slides[0])).toContain(`"anchor":"${deck.slides[1]!.id}"`);
  expect(deck.sections!.map(({ name, slides }) => [name, slides.length])).toEqual([['Default Section', 1], ['Two', 2]]);
  expect(said(deck.slides[1]!.notes!.shapes.find(({ placeholder }) => placeholder?.type === 'body'))).toEqual(['Say it']);
  expect([0, 2].map((i) => kinds(deck, i))).toEqual([['title', 'footer', 'slideNumber'], ['centeredTitle']]);
});

test('content that is animated', () => {
  const { slides: [slide] } = make({ title: 'T', content: animate(bullets(['a', 'b']), { effect: EFFECTS.entrance.fade, pieces: { by: 'paragraph' } }) });
  expect(JSON.stringify(slide!.timing).match(/"paragraphs":\[\d,\d\]/g)!.map((one) => one.at(-2))).toEqual(expect.arrayContaining(['0', '1']));
});

test('films and sounds play when they are clicked, in a place or a frame of their own', () => {
  const film = { type: 'video/mp4', data: Uint8Array.of(1, 2) }, sound = { type: 'audio/mpeg', data: Uint8Array.of(3) };
  const deck = make({ title: 'T', content: [picture(WIDE, { plays: film }), picture(WIDE, { frame: { x: 0, y: 0 }, plays: sound })] }), { shapes, timing } = deck.slides[0]!, players = shapes.slice(1);
  expect(players.map((drawing) => (drawing.type === 'picture' ? drawing.media?.kind : undefined)).toSorted()).toEqual(['audio', 'video']);
  expect(timing?.root?.children?.map(({ type, target }) => [type, target?.shape]).toSorted()).toEqual(players.map((drawing) => [drawing.type === 'picture' && drawing.media?.kind, drawing.id]).toSorted());
});

test('a design changes the master and layouts by their names, and halves share the new room', () => {
  const deck = make({ title: 'T', content: ['a', 'b'] }, {
    design: { body: { frame: { x: 0, y: 100, width: 960, height: 400 }, character: { size: 20 } }, drawings: [shape('rect', FRAME, { name: 'Band' })], layouts: { 'Title Slide': { dark: true, background: '102030', title: { character: { size: 50 } } } } },
  });
  const [master] = Object.values(deck.masters), named = (name: string) => Object.values(deck.layouts).find((layout) => layout.name === name)!;
  expect(master!.shapes[0]).toMatchObject({ name: expect.stringMatching(/^Band/) });
  expect(master!.bodyStyle!.levels[3]!.character).toMatchObject({ size: 20 });
  expect(named('Title Slide')).toMatchObject({ background: { fill: { color: { rgb: '102030' } } }, colorMap: { bg1: 'dk1', tx1: 'lt1' } });
  const halves = named('Two Content').shapes.filter(({ placeholder }) => placeholder?.type === 'object').map(({ frame }) => frame!);
  expect(halves[0]).toMatchObject({ x: 0, y: 100, height: 400 });
  expect(halves[1]!.x + halves[1]!.width).toBeCloseTo(960);
});

test('slides in the design of another presentation', () => {
  const template = createPresentation({ design: { background: 'FF0000' }, slides: [{ section: 'Old', title: 'old' }] }), deck = createPresentation({ ...template, slides: [{ title: 'New' }] });
  expect(deck.masters).toEqual(template.masters);
  expect([deck.slides.length, deck.sections]).toEqual([1, undefined]);
});

test('put between those there are, by several people at once', () => {
  const deck = createPresentation({ slides: [{ name: 'a', title: 'A' }, { title: 'B' }] }), { ops, selection } = insertSlides(deck, 1, [{ title: paragraph(link('back', '#a')) }, { title: 'new' }]), after = applyAll(deck, ops);
  expect(after.slides.map(({ shapes }) => said(shapes[0]))).toEqual([['A'], ['back'], ['new'], ['B']]);
  expect(selection.slides.map(({ path }) => path)).toEqual([['slides', 1], ['slides', 2]]);
  expect(JSON.stringify(after.slides[1])).toContain(`"anchor":"${deck.slides[0]!.id}"`);
  expect(new Set(after.slides.map(({ id }) => id)).size).toBe(4);
});

test('from Markdown', () => {
  const { slides, properties } = fromMarkdown('---\ntitle: All\n---\n# All\nfor *you*\n\n## One\ntext\n\n- a\n  - b\n\n<!-- say -->\n\n# Part\n\n## Two\n\n| a |\n|---|\n| 1 |\n\n| b |\n|---|\n| 2 |\n\n---\n`x`');
  const deck = createPresentation({ slides, properties });
  expect(deck.slides.map((_, i) => layoutOf(deck, i))).toEqual(['Title Slide', 'Title and Content', 'Section Header', 'Title and Content', 'Title and Content', 'Title and Content']);
  expect(propsOf(deck.slides[1]!.shapes[1])).toEqual([{ bullet: { type: 'none' }, indentStart: 0, indentFirst: 0 }, {}, { level: 1 }]);
  expect([deck.properties.title, deck.sections?.at(-1)?.name, slides[1]!.notes]).toEqual(['All', 'Part', 'say']);
  expect(kinds(deck, 4)).toEqual(['title', 'object']); // the second table on a slide of its own, with the title once more
  expect(JSON.stringify(deck.slides[5])).toContain('Consolas');
  expect(fromMarkdown('# A\ntext\n# B').slides.map(({ layout }) => layout)).toEqual([undefined, undefined]);
});
