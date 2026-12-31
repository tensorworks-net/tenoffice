import { expect, test } from 'vitest';
import type { Drawing, Placeholder, Shape } from '../../core/drawing/model.ts';
import { richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide } from '../model.ts';
import { bodyOf, behind, frameOf, onLayout, onMaster, paragraphOf, resolveDrawing, sheetOf, sheetOfLayout, sheetOfNotes, stylesOf } from './index.ts';

const blank = createPresentation();
const layoutNamed = (name: string): string => Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === name)!;
const holder = (placeholder: Placeholder, others: Partial<Shape> = {}): Shape => ({ type: 'shape', id: '2', placeholder, text: richText('x'), ...others });
const slideOn = (layout: string, ...shapes: Drawing[]): Slide => ({ id: '256', layout: layoutNamed(layout), shapes });
const named = (shape: Drawing | undefined) => shape?.name;

test('a sheet follows the slide object, falling back to the first matching id only for an edited copy', () => {
  const a = slideOn('Title Slide'), b = slideOn('Title and Content'), presentation = { ...blank, slides: [a, b, a] };
  expect(sheetOf(presentation, b).path).toEqual(['slides', 1]);
  expect(sheetOf(presentation, a).path).toEqual(['slides', 0]);
  expect(sheetOf(presentation, { ...b }).path).toEqual(['slides', 0]);
  expect(sheetOf(presentation, { ...b, id: 'missing' }).path).toEqual(['slides', -1]);
  expect(sheetOf({ ...presentation, slides: [b, a] }, b).path).toEqual(['slides', 0]);
  expect(sheetOf(presentation, b)).toBe(sheetOf(presentation, b));
});

test('the first slide can be numbered and shown without scanning later slides', () => {
  const first = slideOn('Title Slide'), slides = [first, slideOn('Comparison')];
  Object.defineProperty(slides, 1, { get() { throw new Error('a later slide was read'); } });
  expect(sheetOf({ ...blank, slides }, first).path).toEqual(['slides', 0]);
});

test('masters prefer an exact type even when a related type was encountered earlier', () => {
  const title = holder({ type: 'title', index: 8 }), centered = holder({ type: 'centeredTitle', index: 8 });
  const body = holder({ type: 'body', index: 7 }), chart = holder({ type: 'chart', index: 7 });
  const shapes = [title, centered, body, chart];
  expect(onLayout({ type: 'centeredTitle', index: 8 }, shapes)).toBe(title);
  expect(onMaster({ type: 'centeredTitle' }, shapes)).toBe(centered);
  expect(onLayout({ type: 'chart' }, shapes)).toBe(chart);
  expect(onLayout({ type: 'chart', index: 0 }, shapes)).toBeUndefined();
  expect(onMaster({ type: 'picture' }, shapes)).toBe(body);
  expect(onLayout({ type: 'title', index: 8 }, shapes.toReversed())).toBe(centered);
});

test('placeholders find theirs on the layout by index, whatever its kind; titles and footers by kind if there is none', () => {
  const { shapes } = blank.layouts[layoutNamed('Comparison')]!;
  expect(named(onLayout({ type: 'object', index: 4 }, shapes))).toBe('Content Placeholder 5');
  expect(named(onLayout({ type: 'body', index: 3 }, shapes))).toBe('Text Placeholder 4');
  expect(named(onLayout({ type: 'chart', index: 4 }, shapes))).toBe('Content Placeholder 5');
  expect(named(onLayout({ type: 'centeredTitle', index: 9 }, shapes))).toBe('Title 1');
  expect(named(onLayout({ type: 'date', index: 40 }, shapes))).toBe('Date Placeholder 6');
  expect(onLayout({ type: 'object', index: 40 }, shapes)).toBeUndefined();
  expect(named(onLayout({ type: 'footer', index: 12 }, shapes))).toBe('Slide Number Placeholder 8');
  expect(named(onLayout({ type: 'slideNumber', index: 1 }, shapes))).toBe('Text Placeholder 2');
  // The first of those with the same: that of the title where none of them says one.
  const [title, text] = shapes.slice(0, 2).map((shape) => ({ ...shape, placeholder: { type: shape.placeholder!.type } }) as Shape);
  expect([[title!, text!], [text!, title!]].map((order) => named(onLayout({ type: 'body' }, order)))).toEqual(['Title 1', 'Text Placeholder 2']);
  expect(named(onLayout({ type: 'title' }, [text!, title!]))).toBe('Text Placeholder 2');
});

test('a placeholder that says nothing about itself takes after the title', () => { // formatting-bullet-indent.pptx
  const shape = holder({ type: 'object' }), sheet = sheetOf(blank, slideOn('Title and Content', shape));
  expect(paragraphOf(shape, {}, sheet).character).toMatchObject({ size: 44 });
  expect(frameOf(shape, sheet)).toEqual(frameOf(holder({ type: 'title' }), sheet));
});

test('the title of a title slide is in the middle of its box if there is none on the master', () => { // bnc584721_1_2.pptx; tdf160591.pptx
  const [id] = blank.masterOrder, master = blank.masters[id!]!, anchorOn = (shapes: readonly Drawing[], title = holder({ type: 'centeredTitle' })) => {
    const presentation: Presentation = { ...blank, masters: { [id!]: { ...master, shapes } } };
    return bodyOf(title, sheetOf(presentation, slideOn('Title and Content', title))).anchor;
  };
  expect(anchorOn([])).toBe('center');
  expect(anchorOn([], holder({ type: 'title' }))).toBeUndefined();
  expect(anchorOn(master.shapes.map((shape) => ({ ...shape, body: {} }) as Shape))).toBeUndefined();
});

test('on the master there is one of each kind', () => {
  const { shapes } = blank.masters[blank.masterOrder[0]!]!;
  expect(named(onMaster({ type: 'subtitle', index: 1 }, shapes))).toBe('Text Placeholder 2');
  expect(named(onMaster({ type: 'picture', index: 13 }, shapes))).toBe('Text Placeholder 2');
  expect(named(onMaster({ type: 'slideNumber', index: 12 }, shapes))).toBe('Slide Number Placeholder 5');
});

test('a place comes from the layout, or from the master behind it', () => {
  const title = holder({ type: 'title' }), body = holder({ type: 'object', index: 1 });
  const comparison = slideOn('Comparison', title), content = slideOn('Title and Content', body);
  expect(frameOf(title, sheetOf(blank, comparison))?.x).toBeCloseTo(839788 / 12700);
  expect(frameOf(body, sheetOf(blank, content))?.width).toBeCloseTo(828);
  expect(frameOf(holder({ type: 'object', index: 1 }, { frame: { x: 1, y: 2, width: 3, height: 4 } }), sheetOf(blank, content))?.x).toBe(1);
});

test('looks and bodies are laid over one another, part by part', () => {
  const title = holder({ type: 'centeredTitle' }, { body: { insetLeft: 1 }, line: { width: 3 } });
  const layout = layoutNamed('Title Slide'), shapes = blank.layouts[layout]!.shapes.map((shape) => (shape.placeholder?.type === 'centeredTitle'
    ? { ...shape, fill: { type: 'solid', color: { theme: 'accent1' } }, line: { width: 1, dash: 'dash' } } as Shape : shape));
  const presentation: Presentation = { ...blank, layouts: { ...blank.layouts, [layout]: { ...blank.layouts[layout]!, shapes } } };
  const resolved = resolveDrawing(title, sheetOf(presentation, slideOn('Title Slide', title)));
  expect(resolved).toMatchObject({ fill: { type: 'solid' }, line: { width: 3, dash: 'dash' }, body: { insetLeft: 1, insetTop: 3.6, anchor: 'bottom', fit: { type: 'text' } }, geometry: { preset: 'rect' } });
});

test('a style of the shape’s own goes before a fill that the layout has', () => {
  const layout = layoutNamed('Title Slide'), shapes = blank.layouts[layout]!.shapes.map((shape) => ({ ...shape, fill: { type: 'none' }, line: { width: 1 } }) as Shape);
  const presentation: Presentation = { ...blank, layouts: { ...blank.layouts, [layout]: { ...blank.layouts[layout]!, shapes } } };
  const styled = holder({ type: 'centeredTitle' }, { style: { fill: { index: 1, color: { theme: 'accent1' } }, line: { index: 0 } } });
  const resolved = resolveDrawing(styled, sheetOf(presentation, slideOn('Title Slide', styled)));
  expect(resolved.fill).toBeUndefined();
  expect(resolved.line).toEqual({ width: 1 });
});

test('text takes its formatting from master, layout and shape in turn', () => {
  const at = (layout: string, shape: Shape, level = 0) => paragraphOf(shape, { level }, sheetOf(blank, slideOn(layout, shape)));
  expect(at('Title and Content', holder({ type: 'title' })).character).toMatchObject({ size: 44, font: { latin: '+mj-lt' } });
  expect(at('Title Slide', holder({ type: 'centeredTitle' }))).toMatchObject({ character: { size: 60 }, paragraph: { align: 'center', lineSpacing: { multiple: 0.9 } } });
  expect(at('Title and Content', holder({ type: 'object', index: 1 }), 1)).toMatchObject({ character: { size: 24 }, paragraph: { indentStart: 54, bullet: { type: 'character', text: '•' } } });
  expect(at('Title Slide', holder({ type: 'subtitle', index: 1 })).paragraph?.bullet?.type).toBe('none');
  expect(at('Title Slide', holder({ type: 'subtitle', index: 1 }, { listStyle: { levels: [{ character: { size: 11 } }] } })).character?.size).toBe(11);
  const free: Shape = { type: 'shape', id: '3', text: richText('x'), style: { font: { role: 'minor', color: { theme: 'lt1' } } } };
  expect(at('Blank', free).character).toMatchObject({ size: 18, color: { theme: 'lt1' } });
});

test('what the styles of a master leave open is black, Arial and 18 points in its placeholders', () => { // PowerPoint 2021
  const [id] = blank.masterOrder as [string], bare: Presentation = { ...blank, masters: { ...blank.masters, [id]: { ...blank.masters[id]!, titleStyle: { levels: [{ character: { size: 30 } }] }, bodyStyle: undefined } } };
  const look = (shape: Shape) => paragraphOf(shape, { level: 0 }, sheetOf(bare, slideOn('Title and Content', shape))).character;
  expect(look(holder({ type: 'title' }))).toMatchObject({ size: 30, font: { latin: 'Arial' }, color: { rgb: '000000' } });
  expect(look(holder({ type: 'object', index: 1 }))).toMatchObject({ size: 18, font: { latin: 'Arial' }, color: { rgb: '000000' } });
});

test('the presentation’s defaults are for text boxes, not for titles, and in tables the master goes first', () => {
  const master = blank.masterOrder[0]!, defaultText = { levels: [{ character: { italic: true, size: 20 } }] };
  const presentation: Presentation = { ...blank, defaultText, masters: { ...blank.masters, [master]: { ...blank.masters[master]!, otherStyle: { levels: [{ character: { size: 10 } }] } } } };
  const look = (drawing: Drawing) => stylesOf(drawing, sheetOf(presentation, slideOn('Title and Content', drawing)), {}).reduce((all, style) => ({ ...all, ...style?.levels?.[0]?.character }), {});
  expect(look({ type: 'shape', id: '3', text: richText('x') })).toMatchObject({ italic: true, size: 20 });
  expect(look(holder({ type: 'title' }))).not.toHaveProperty('italic');
  expect(look(holder({ type: 'object', index: 1 }))).not.toHaveProperty('italic');
  const table: Drawing = { type: 'table', id: '4', table: { columns: [], rows: [{ id: '1', height: 10, cells: [{ text: richText('x'), listStyle: { levels: [{ character: { size: 30 } }] } }] }] } };
  expect(look(table)).toMatchObject({ italic: true, size: 10 });
  expect(stylesOf(table, sheetOf(presentation, slideOn('Blank', table)), {}, { row: 0, column: 0 }).at(-1)).toEqual({ levels: [{ character: { size: 30 } }] }); // a cell's own come last
});

test('a layout’s colors and theme hold for its slides, unless they have their own', () => {
  const id = layoutNamed('Blank'), dark = { bg1: 'dk1', tx1: 'lt1' } as const, slide = slideOn('Blank');
  const presentation: Presentation = { ...blank, layouts: { ...blank.layouts, [id]: { ...blank.layouts[id]!, colorMap: dark, theme: { major: { latin: 'Impact', eastAsian: '', complex: '' } } } } };
  expect(sheetOf(presentation, slide).colorMap).toBe(dark);
  expect(sheetOf(presentation, slide).theme.major.latin).toBe('Impact');
  expect(sheetOf(presentation, { ...slide, colorMap: { bg1: 'lt2' } }).colorMap).toEqual({ bg1: 'lt2' });
  expect(sheetOf(presentation, slide)).toBe(sheetOf(presentation, slide));
});

test('what is seen of layout and master', () => {
  const logo: Shape = { type: 'shape', id: '90', name: 'Logo' }, id = layoutNamed('Blank'), master = blank.masterOrder[0]!;
  const presentation: Presentation = {
    ...blank,
    masters: { [master]: { ...blank.masters[master]!, shapes: [...blank.masters[master]!.shapes, logo] } },
    layouts: { ...blank.layouts, [id]: { ...blank.layouts[id]!, shapes: [...blank.layouts[id]!.shapes, { ...logo, name: 'Line' }] } },
  };
  const seen = (changed: Presentation, slide: Slide) => behind(sheetOf(changed, slide)).flatMap(({ shapes }) => shapes.map(named));
  expect(seen(presentation, slideOn('Blank'))).toEqual(['Logo', 'Line']);
  expect(seen(presentation, { ...slideOn('Blank'), showMasterShapes: false })).toEqual([]);
  expect(seen({ ...presentation, layouts: { ...presentation.layouts, [id]: { ...presentation.layouts[id]!, showMasterShapes: false } } }, slideOn('Blank'))).toEqual(['Line']);
  expect(behind(sheetOfLayout(presentation, id)).flatMap(({ shapes }) => shapes.map(named))).toEqual(['Logo']);
});

test('notes stand on the notes master', () => {
  const body = holder({ type: 'body', index: 1 }), slide: Slide = { ...slideOn('Blank'), notes: { shapes: [body] } };
  const sheet = sheetOfNotes(blank, slide);
  expect(frameOf(body, sheet)?.width).toBeCloseTo(432);
  expect(paragraphOf(body, {}, sheet).character?.size).toBe(12);
});
