import { expect, test } from 'vitest';
import type { Drawing, Shape, TableFrame } from '../../core/drawing/model.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { GroupItem, Item, Scene } from '../../core/paint/scene.ts';
import { embedded, paragraph, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide } from '../model.ts';
import { sheetOf, sheetOfNotes } from '../resolve/index.ts';
import { fieldText } from './fields.ts';
import { caretAt, fitShape, fitText, hitTest, measureText, offsetAt, pages, paintLayout, paintNotes, paintShapes, paintSlide, placeOf, selectionRects, tableEdges, type DrawingSource, type SlideEnvironment } from './index.ts';

const environment: SlideEnvironment = { fonts: fixedFonts(), presets: await loadPresets() };
const blank = createPresentation();
const layoutNamed = (name: string): string => Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === name)!;
const red = { type: 'solid', color: { rgb: 'FF0000' } } as const;
const box = (id: string, others: Partial<Shape> = {}): Shape => ({ type: 'shape', id, frame: { x: 100, y: 100, width: 200, height: 100 }, geometry: { preset: 'rect' }, ...others });
const withShapes = (...shapes: Drawing[]): Presentation => ({ ...blank, slides: [{ id: '256', layout: layoutNamed('Blank'), shapes }] });
const slideOf = (presentation: Presentation): Slide => presentation.slides[0]!;
const paint = (presentation: Presentation, index = 0) => paintSlide(presentation, presentation.slides[index]!, environment);

function* items(scene: Scene): Generator<Item> {
  for (const item of scene) {
    yield item;
    if (item.type === 'group') yield* items(item.items);
  }
}
const texts = (scene: Scene): string[] => [...items(scene)].flatMap((item) => (item.type === 'text' ? [item.text] : []));
const sources = (scene: Scene) => scene.map((item) => (typeof item.source === 'string' ? item.source : `${(item.source as DrawingSource).of} ${(item.source as DrawingSource).shape}`));

test('a slide is its background, what it shows of master and layout, and its own shapes', () => {
  const master = blank.masterOrder[0]!, layout = layoutNamed('Blank');
  const presentation: Presentation = {
    ...withShapes(box('2', { fill: red })),
    masters: { [master]: { ...blank.masters[master]!, shapes: [...blank.masters[master]!.shapes, box('20', { fill: red })] } },
    layouts: { ...blank.layouts, [layout]: { ...blank.layouts[layout]!, shapes: [...blank.layouts[layout]!.shapes, box('30', { fill: red })] } },
  };
  const scene = paint(presentation);
  expect(sources(scene)).toEqual(['background', 'master 20', 'layout 30', 'slide 2']);
  expect(scene[0]).toMatchObject({ type: 'path', fill: { type: 'solid', color: [255, 255, 255, 1] } });
});

test('a background in the theme’s style takes the color it is given', () => {
  const slide: Slide = { ...slideOf(withShapes()), background: { style: { index: 1001, color: { theme: 'accent1' } } } };
  expect(paint({ ...blank, slides: [slide] })[0]).toMatchObject({ fill: { type: 'solid', color: [0x15, 0x60, 0x82, 1] } });
});

test('only what changed is painted again', () => {
  const still = box('2', { fill: red }), before = withShapes(still, box('3', { fill: red }));
  const after = withShapes(still, box('3', { fill: red, frame: { x: 150, y: 100, width: 200, height: 100 } }));
  const [, first, second] = paint(before), [, same, moved] = paint({ ...after, themes: before.themes });
  expect(same).toBe(first);
  expect(moved).not.toBe(second);
  expect(paintShapes(before, slideOf(before), ['3'], environment)).toEqual([second]);
});

test('empty placeholders are seen only by those who edit', () => {
  expect(texts(paint(blank))).toEqual([]);
  expect(texts(paintSlide(blank, slideOf(blank), { ...environment, prompts: true })).join(' ')).toBe('Click to add title Click to add subtitle');
  expect(texts(paintLayout(blank, layoutNamed('Title Only'), environment)).join(' ')).toContain('Click to edit Master title style');
});

test('fields show the number of their slide, and today where that is known', () => {
  const number = box('2', { text: richText([paragraph([embedded({ type: 'field', field: 'slidenum', text: '‹#›' } as never)])]) });
  const slides = ['256', '257'].map((id): Slide => ({ id, layout: layoutNamed('Blank'), shapes: [number] }));
  const presentation: Presentation = { ...blank, firstSlideNumber: 7, slides };
  expect([0, 1].map((index) => texts(paint(presentation, index)))).toEqual([['7'], ['8']]);

  const now = new Date(2027, 9, 12, 16, 28, 34), show = (field: string) => fieldText({ type: 'field', field, text: 'then' }, 1, now);
  expect(['datetime1', 'datetime2', 'datetime3', 'datetime5', 'datetime7', 'datetime8', 'datetime10', 'datetime13', 'other'].map(show)).toEqual(
    ['10/12/2027', 'Tuesday, October 12, 2027', '12 October 2027', '12-Oct-27', 'Oct-27', '10/12/2027 4:28 PM', '16:28', '4:28:34 PM', 'then']);
  expect(fieldText({ type: 'field', field: 'datetime1', text: 'then' }, 1, undefined)).toBe('then');
});

test('pages are the slides that are not hidden', () => {
  const presentation = { ...blank, slides: [...blank.slides, { ...slideOf(blank), id: '257', hidden: true }, { ...slideOf(blank), id: '258' }] };
  expect([...pages(presentation, environment)].map(({ width, height, anchors }) => [width, height, Object.keys(anchors!)])).toEqual([[960, 540, ['256']], [960, 540, ['258']]]);
});

test('a notes page shows its slide in the frame for it', () => {
  const image: Shape = { type: 'shape', id: '2', placeholder: { type: 'slideImage' } }, body: Shape = { type: 'shape', id: '3', placeholder: { type: 'body', index: 1 }, text: richText('A note') };
  const presentation: Presentation = { ...blank, slides: [{ ...slideOf(withShapes(box('2', { fill: red }))), notes: { shapes: [image, body] } }] };
  const scene = paintNotes(presentation, slideOf(presentation), environment), picture = scene.find((item): item is GroupItem => item.type === 'group' && item.clip !== undefined)!;
  expect(picture.transform![0]).toBeCloseTo(432 / 960);
  expect(texts(scene).join('')).toContain('A note');
  expect(placeOf({ drawing: body }, sheetOfNotes(presentation, slideOf(presentation)))?.width).toBeCloseTo(432);
});

// ---- text ----

const text = (value: string, others: Partial<Shape> = {}): Shape => box('2', { text: richText(value), body: { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 }, ...others });
const sheetWith = (...shapes: Drawing[]) => { const presentation = withShapes(...shapes); return sheetOf(presentation, slideOf(presentation)); };

test('text is measured, shrunk to fit, or the shape grown', () => { // letters are half as wide as the font is large: 9 points
  const shape = text('abcde fghij klmno pqrst uvwxy'), sheet = sheetWith(shape), { width, height } = measureText(shape, sheet, environment);
  expect(width).toBe(17 * 9);
  expect(measureText(shape, sheet, environment, { scale: 0.5, spacing: 1 }).height).toBeCloseTo(height / 4);
  const small = { ...shape, frame: { x: 0, y: 0, width: 200, height: height * 0.8 } }, fit = fitText(small, sheetWith(small), environment);
  expect(fit.scale).toBeLessThan(1);
  expect(measureText(small, sheetWith(small), environment, fit).height).toBeLessThanOrEqual(height * 0.8 + 0.5);
  expect(fitShape(small, sheetWith(small), environment).height).toBeCloseTo(height, 0);
});

test('offsets and places lead to each other, in turned shapes and in groups', () => {
  const plain = text('abc'), turned = text('abc', { frame: { x: 100, y: 100, width: 200, height: 100, rotation: 90 } });
  const caret = (shape: Shape, offset: number) => caretAt({ drawing: shape }, offset, sheetWith(shape), environment)!;
  expect(caret(plain, 2).from).toEqual([118, 100]);
  expect(caret(turned, 0).from.map(Math.round)).toEqual([250, 50]);
  expect(caret(turned, 1).from.map(Math.round)).toEqual([250, 59]);
  for (const shape of [plain, turned]) {
    const { from, to } = caret(shape, 2);
    expect(offsetAt({ drawing: shape }, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, sheetWith(shape), environment).offset).toBe(2);
  }
  const group: Drawing = { type: 'group', id: '5', frame: { x: 0, y: 0, width: 400, height: 400 }, inner: { x: 0, y: 0, width: 200, height: 200 }, children: [plain] };
  expect(caretAt({ drawing: plain, groups: [group] }, 0, sheetWith(group), environment)!.from).toEqual([200, 200]);
  expect(selectionRects({ drawing: plain }, 0, 2, sheetWith(plain), environment)!.rects).toMatchObject([{ x: 0, width: 18 }]);
});

// ---- what is at a point ----

const hits = (x: number, y: number, ...shapes: Drawing[]) => hitTest(sheetWith(...shapes), x, y, environment);

test('a filled shape is hit inside its outline, an empty one on its line', () => {
  const round = box('2', { geometry: { preset: 'ellipse' }, fill: red }), hollow = box('3', { geometry: { preset: 'rect' } });
  expect(hits(200, 150, round)).toMatchObject({ part: 'inside', path: [0] });
  expect(hits(105, 105, round)).toBeUndefined();
  expect(hits(200, 150, round, hollow)).toMatchObject({ drawing: { id: '2' } });
  expect(hits(200, 101, round, hollow)).toMatchObject({ drawing: { id: '3' }, part: 'outline', path: [1] });
  expect(hits(200, 150, { ...round, hidden: true })).toBeUndefined();
});

test('text is hit where its lines are', () => {
  expect(hits(110, 105, text('abc'))).toMatchObject({ part: 'text', offset: 1 });
  expect(hits(110, 180, text('abc'))).toBeUndefined();
  expect(hits(110, 180, text('abc', { fill: red }))).toMatchObject({ part: 'inside' });
});

test('shapes in groups are found with the groups around them', () => {
  const group: Drawing = { type: 'group', id: '5', frame: { x: 0, y: 0, width: 400, height: 400 }, inner: { x: 0, y: 0, width: 200, height: 200 }, children: [box('2', { fill: red, frame: { x: 0, y: 0, width: 10, height: 10 } })] };
  expect(hits(15, 15, group)).toMatchObject({ drawing: { id: '2' }, path: [0, 'children', 0], groups: [{ id: '5' }] });
  expect(hits(25, 15, group)).toBeUndefined();
});

test('cells of tables are found, and where the table’s lines are', () => {
  const cell = (value: string) => ({ text: richText(value) });
  const table: TableFrame = {
    type: 'table', id: '4', frame: { x: 10, y: 20, width: 200, height: 60 },
    table: { columns: [{ id: 'a', width: 50 }, { id: 'b', width: 150 }], rows: [{ id: 'r', height: 40, cells: [cell('ab'), cell('cd')] }, { id: 's', height: 40, cells: [cell('ef'), cell('gh')] }] },
  };
  expect(hits(100, 70, table)).toMatchObject({ part: 'text', cell: { row: 1, column: 1 } });
  expect(tableEdges({ drawing: table }, sheetWith(table), environment)).toEqual({ columns: [10, 60, 210], rows: [20, 60, 100] });
  expect(caretAt({ drawing: table, cell: { row: 1, column: 0 } }, 1, sheetWith(table), environment)!.from[0]).toBeCloseTo(10 + 7.2 + 9);
});
