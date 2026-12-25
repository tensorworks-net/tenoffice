import { expect, test } from 'vitest';
import type { Drawing, Frame, Group, Shape } from '../model.ts';
import { applyAll, type Edit, type Path } from '../../document/op.ts';
import { align, distribute } from './align.ts';
import { duplicate, group, remove, reorder, ungroup, type Reorder } from './lists.ts';
import { drawingAt, type DrawingSelection } from './places.ts';
import { toPage } from './transform.ts';

const shape = (id: string, x = 0, y = 0, width = 10, height = 10, more: Partial<Shape> = {}): Shape => ({ type: 'shape', id, frame: { x, y, width, height }, ...more });
const grouped = (id: string, frame: Frame, children: readonly Drawing[], inner = frame): Group => ({ type: 'group', id, frame, inner, children });
const on = (...shapes: Drawing[]) => ({ shapes });
const select = (...paths: (number | Path)[]): DrawingSelection => ({ drawings: paths.map((path) => ({ path: typeof path === 'number' ? ['shapes', path] : path })) });
const after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const ids = (drawings: readonly Drawing[]): unknown[] => drawings.map((drawing) => (drawing.type === 'group' ? ids(drawing.children) : drawing.id));
const round = (frame: Frame) => Object.fromEntries(Object.entries(frame).map(([key, value]) => [key, typeof value === 'number' ? Math.round(value * 100) / 100 || 0 : value]));

test('the order changes for all that are selected, who keep theirs among each other', () => {
  const document = on(...['a', 'b', 'c', 'd', 'e'].map((id) => shape(id)));
  const order = (to: Reorder, ...of: number[]) => {
    const edit = reorder(document, select(...of), to), result = after(document, edit);
    expect(edit.selection.drawings.map(({ path }) => drawingAt(result, path)!.id)).toEqual(of.map((i) => document.shapes[i]!.id));
    return ids(result.shapes).join('');
  };
  expect(order('front', 0)).toBe('bcdea');
  expect(order('front', 0, 2)).toBe('bdeac');
  expect(order('back', 1, 3)).toBe('bdace');
  expect(order('forward', 0, 1)).toBe('cabde');
  expect(order('forward', 0, 3)).toBe('bacED'.toLowerCase());
  expect(order('forward', 3, 4)).toBe('abcde');
  expect(order('forward', 2, 4)).toBe('abdce');
  expect(order('backward', 0, 2)).toBe('acbde');
  expect(order('backward', 0, 1)).toBe('abcde');
});

test('what is selected inside a group keeps its order there while the group itself is moved past', () => {
  const box = { x: 0, y: 0, width: 10, height: 10 }, document = on(shape('a'), shape('b'), grouped('g', box, [shape('c'), shape('d')]));
  const edit = reorder(document, select(0, ['shapes', 2, 'children', 0]), 'front'), result = after(document, edit);
  expect(ids(result.shapes)).toEqual(['b', ['d', 'c'], 'a']);
  expect(edit.selection.drawings.map(({ path }) => drawingAt(result, path)!.id)).toEqual(['a', 'c']);
});

test('a group takes the place of the frontmost and is as large as what is in it', () => {
  const document = on(shape('a', 0, 0), shape('b', 100, 0), shape('c', 20, 30), shape('d'));
  const edit = group(document, select(0, 2)), { shapes } = after(document, edit);
  expect(ids(shapes)).toEqual(['b', ['a', 'c'], 'd']);
  expect(shapes[1]).toMatchObject({ frame: { x: 0, y: 0, width: 30, height: 40 }, inner: { x: 0, y: 0, width: 30, height: 40 } });
  expect(edit.selection).toEqual(select(1));
  expect(group(document, select(0)).ops).toEqual([]);
  expect(group(on(shape('a'), { type: 'object', id: 'b', frame: { x: 0, y: 0, width: 9, height: 9 }, extra: '<p:control name="Play"/>' }), select(0, 1)).ops).toEqual([]);
  expect(group(on(shape('a'), shape('b', 0, 0, 1, 1, { placeholder: { type: 'title' } })), select(0, 1)).ops).toEqual([]);
});

test('ungrouping leaves everything where it is seen, and selects it', () => {
  const inside = grouped('g', { x: 100, y: 100, width: 40, height: 20, rotation: 30, flipH: true }, [shape('a', 0, 0, 10, 10, { fill: { type: 'group' } }), shape('b', 10, 0)], { x: 0, y: 0, width: 20, height: 10 });
  const document = on(shape('x'), { ...inside, fill: { type: 'solid', color: { rgb: 'FF0000' } } }, shape('y'));
  const seen = [0, 1].map((i) => round(toPage(document, ['shapes', 1, 'children', i], inside.children[i]!.frame!)));
  const edit = ungroup(document, select(1, 2)), { shapes } = after(document, edit);
  expect(ids(shapes)).toEqual(['x', 'a', 'b', 'y']);
  expect(shapes.slice(1, 3).map(({ frame }) => round(frame!))).toEqual(seen);
  expect(shapes[1]).toMatchObject({ fill: { type: 'solid' } });
  expect(edit.selection.drawings.map(({ path }) => path[1]).sort()).toEqual([1, 2, 3]);
});

test('SmartArt becomes a group of what it was drawn as', () => {
  const frame = { x: 50, y: 60, width: 100, height: 40 }, drawn: Shape = { ...shape('9/1', 5, 5), textFrame: { x: 6, y: 6, width: 8, height: 8 } };
  const document = on({ type: 'diagram', id: '9', name: 'D', frame, parts: { data: 'data1.xml' }, shapes: [drawn, shape('9/2', 20)] });
  const edit = ungroup(document, select(0)), [made] = after(document, edit).shapes;
  expect(made).toMatchObject({ type: 'group', name: 'D', frame, inner: { x: 0, y: 0, width: 100, height: 40 }, children: [{ frame: { x: 5, y: 5 } }, { frame: { x: 20 } }] });
  expect(JSON.stringify(made)).not.toMatch(/9\/|textFrame/);
  expect(edit.selection).toEqual(select(0));
});

test('shapes of SmartArt that a damaged file calls alike get ids of their own', () => {
  const frame = { x: 0, y: 0, width: 100, height: 40 }, document = on({ type: 'diagram', id: '9', frame, parts: { data: 'data1.xml' }, shapes: [shape('9/1'), shape('9/1')] });
  const [one, two] = (after(document, ungroup(document, select(0))).shapes[0] as Group).children;
  expect(one!.id).not.toBe(two!.id);
});

test('ungrouping what was grouped gives back what was there', () => {
  const document = on(shape('a', 5, 6), { ...shape('b', 100, 0), frame: { x: 100, y: 0, width: 30, height: 10, rotation: 45, flipV: true } });
  const edit = group(document, select(0, 1)), made = after(document, edit);
  expect(after(made, ungroup(made, edit.selection))).toEqual(document);
});

test('what is deleted lets connectors go, and takes groups with it that it leaves empty', () => {
  const line = shape('l', 0, 0, 5, 5, { connector: { start: { shape: 'a', site: 0 }, end: { shape: 'b', site: 1 } } });
  const document = on(grouped('g', { x: 0, y: 0, width: 10, height: 10 }, [grouped('h', { x: 0, y: 0, width: 10, height: 10 }, [shape('a')])]), shape('b'), line);
  const { shapes } = after(document, remove(document, select(['shapes', 0, 'children', 0, 'children', 0])));
  expect(ids(shapes)).toEqual(['b', 'l']);
  expect(shapes[1]).toMatchObject({ connector: { end: { shape: 'b', site: 1 } } });
  expect((shapes[1] as Shape).connector).not.toHaveProperty('start');
  expect(ids(after(document, remove(document, select(0, 1, 2))).shapes)).toEqual([]);
});

test('a group closes around what is left in it', () => {
  const document = on(grouped('g', { x: 0, y: 0, width: 50, height: 10 }, [shape('a'), shape('b', 40, 0)]));
  expect(after(document, remove(document, select(['shapes', 0, 'children', 1]))).shapes[0]).toMatchObject({ frame: { x: 0, width: 10 }, inner: { x: 0, width: 10 } });
});

test('copies have ids of their own, and the connectors among them join the copies', () => {
  const line = shape('l', 0, 0, 5, 5, { connector: { start: { shape: 'a', site: 0 }, end: { shape: 'b', site: 1 } } });
  const document = on(shape('a'), shape('b'), line);
  const edit = duplicate(document, select(0, 2)), { shapes } = after(document, edit);
  expect(shapes).toHaveLength(5);
  expect(new Set(shapes.map(({ id }) => id)).size).toBe(5);
  expect(shapes[4]).toMatchObject({ connector: { start: { shape: shapes[3]!.id, site: 0 } } });
  expect((shapes[4] as Shape).connector).not.toHaveProperty('end');
  expect(shapes[3]!.frame).toEqual({ x: 18, y: 18, width: 10, height: 10 });
  expect(edit.selection).toEqual(select(3, 4));
  expect(edit.ids.get('a')).toBe(shapes[3]!.id);
  const diagram = on({ type: 'diagram', id: '9', frame: { x: 0, y: 0, width: 9, height: 9 }, parts: {}, shapes: [shape('9/2')] }), [, copy] = after(diagram, duplicate(diagram, select(0))).shapes;
  expect(copy).toMatchObject({ shapes: [{ id: `${copy!.id}/2` }] });
});

const lefts = (document: { shapes: readonly Drawing[] }) => document.shapes.map(({ frame }) => frame!.x);

test('aligning goes by what is seen, to each other or to the slide', () => {
  const turned: Shape = { type: 'shape', id: 'c', frame: { x: 100, y: 0, width: 40, height: 20, rotation: 90 } }; // seen from 110 to 130
  const document = on(shape('a', 5), shape('b', 50, 0, 30), turned);
  expect(lefts(after(document, align(document, select(0, 1, 2), 'left')))).toEqual([5, 5, -5]);
  expect(lefts(after(document, align(document, select(0, 1, 2), 'right')))).toEqual([120, 100, 100]);
  expect(lefts(after(document, align(document, select(0), 'center', { within: { x: 0, y: 0, width: 200, height: 100 } })))[0]).toBe(95);
});

test('distributing makes the gaps the same', () => {
  const document = on(shape('a', 0), shape('b', 12), shape('c', 90));
  expect(lefts(after(document, distribute(document, select(0, 1, 2), 'horizontal')))).toEqual([0, 45, 90]);
  expect(lefts(after(document, distribute(document, select(2, 0, 1), 'horizontal', { within: { x: 0, y: 0, width: 70, height: 10 } })))).toEqual([10, 30, 50]);
  expect(distribute(document, select(0), 'horizontal').ops).toEqual([]);
});
