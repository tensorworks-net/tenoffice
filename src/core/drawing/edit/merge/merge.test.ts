import { expect, test } from 'vitest';
import type { Drawing, Picture, Shape } from '../../model.ts';
import { loadPresets } from '../../geometry/presets.ts';
import { resolveGeometry } from '../../geometry/shape.ts';
import { frameMatrix } from '../../geometry/transform.ts';
import { transformPath } from '../../geometry/path.ts';
import { applyAll } from '../../../document/op.ts';
import { pathBounds, union } from '../../../paint/bounds.ts';
import { richText } from '../../../text/text.ts';
import { mergeShapes, type MergeOptions } from './index.ts';
import { areaOf, box } from './testing.ts';
import type { Merging } from './outlines.ts';

const presets = await loadPresets();
const shape = (id: string, x: number, y: number, more: Partial<Shape> = {}): Shape => ({ type: 'shape', id, geometry: { preset: 'rect' }, fill: { type: 'solid', color: { theme: 'accent1' } }, frame: { x, y, width: 100, height: 60 }, ...more });
const merged = (shapes: Drawing[], how: Merging, order: number[], options: MergeOptions = {}) => {
  const document = { shapes }, { ops, selection } = mergeShapes(document, { drawings: order.map((i) => ({ path: ['shapes', i] })) }, how, { presets, ...options });
  return { shapes: applyAll(document, ops).shapes as Shape[], selected: selection.drawings.map(({ path }) => path[1]) };
};
const outline = ({ geometry, frame }: Shape | Picture) => resolveGeometry(geometry, frame!.width, frame!.height, presets).paths.map(({ path }) => transformPath(path, frameMatrix(frame!)));
const seen = (one: Shape) => { const { x, y, width, height } = outline(one).map(pathBounds).reduce(union); return [x, y, width, height].map(Math.round); };

test('the first selected gives the looks and the text, and the result is as far in front as the frontmost', () => {
  const other = { type: 'solid', color: { theme: 'accent2' } } as const;
  const { shapes, selected } = merged([shape('a', 0, 0, { text: richText('Hello') }), shape('b', 300, 0), shape('c', 50, 30, { fill: other, text: richText('no') }), shape('d', 500, 0)], 'union', [0, 2]);
  expect(shapes.map(({ id }) => id)).toEqual(['b', 'a', 'd']);
  expect(selected).toEqual([1]);
  expect(shapes[1]).toMatchObject({ fill: { color: { theme: 'accent1' } }, text: richText('Hello'), frame: { x: 0, y: 0, width: 150, height: 90 } });
  expect(areaOf(outline(shapes[1]!))).toBeCloseTo(12000 - 1500, 1);
  expect(merged([shape('a', 0, 0), shape('b', 50, 30)], 'subtract', [1, 0]).shapes).toMatchObject([{ id: 'b', frame: { x: 50, y: 30, width: 100, height: 60 } }]);
});

test('pieces have the looks of the first, and only one has its text', () => {
  const { shapes, selected } = merged([shape('a', 0, 0, { text: richText('Hello') }), shape('b', 50, 30)], 'fragment', [0, 1]);
  expect(selected).toEqual([0, 1, 2]);
  expect(shapes.filter(({ text }) => text)).toHaveLength(1);
  expect(new Set(shapes.map(({ id }) => id)).size).toBe(3);
  expect(shapes.map((one) => Math.round(areaOf(outline(one)))).sort()).toEqual([1500, 4500, 4500]);
});

test('what is turned stays turned, and everything stays where it is seen', () => {
  const turned = shape('a', 0, 0, { frame: { x: 0, y: 0, width: 100, height: 60, rotation: 30, flipH: true }, geometry: { preset: 'rightArrow' } }), { shapes } = merged([turned, shape('b', 300, 300)], 'union', [0, 1]);
  expect(shapes[0]!.frame).toMatchObject({ rotation: 30, flipH: true });
  expect(seen(shapes[0]!)).toEqual([...seen(turned).slice(0, 2), 400 - seen(turned)[0]!, 360 - seen(turned)[1]!]);
});

test('a picture is cut to a shape and stays where it is', () => {
  const picture: Picture = { type: 'picture', id: 'p', image: { type: 'image', media: 'm', crop: { left: 0.5, top: 0, right: 0, bottom: 0 } }, frame: { x: 0, y: 0, width: 200, height: 100 } };
  const [cut] = merged([picture, shape('b', 50, 20, { geometry: { preset: 'ellipse' } })], 'intersect', [0, 1]).shapes as unknown as Picture[];
  expect(cut!.frame).toMatchObject({ x: 50, y: 20, width: 100, height: 60 });
  expect(cut!.image.crop).toEqual({ left: 0.625, top: 0.2, right: 0.125, bottom: 0.2 });
});

test('a text without a box is merged as its letters', () => {
  const words = shape('t', 10, 10, { fill: { type: 'none' }, textBox: true, text: richText('II') }), letters = () => [box(20, 20, 5, 20), box(30, 20, 5, 20)];
  const [cut] = merged([shape('a', 0, 0), words], 'subtract', [0, 1], { letters }).shapes, [only] = merged([words, shape('a', 0, 0)], 'intersect', [0, 1], { letters }).shapes;
  expect(areaOf(outline(cut!))).toBeCloseTo(6000 - 200, 2);
  expect(only).toMatchObject({ fill: { type: 'solid', color: { theme: 'tx1' } }, frame: { x: 20, y: 20, width: 15, height: 20 } });
  expect(only!.text).toBeUndefined();
  expect(merged([words], 'fragment', [0], { letters }).shapes).toHaveLength(2);
});

test('in a group the group closes around the result, and connectors let go of what is gone', () => {
  const frame = { x: 0, y: 0, width: 300, height: 60 };
  const document = { shapes: [{ type: 'group', id: 'g', frame, inner: frame, children: [shape('a', 0, 0), shape('b', 200, 0)] }] as Drawing[] };
  const { ops } = mergeShapes(document, { drawings: [{ path: ['shapes', 0, 'children', 0] }, { path: ['shapes', 0, 'children', 1] }] }, 'subtract', { presets });
  expect(ops).not.toEqual([]);
  expect(applyAll(document, ops).shapes[0]!.frame).toMatchObject({ x: 0, width: 100 });
  const line: Shape = { type: 'shape', id: 'l', geometry: { preset: 'line' }, connector: { start: { shape: 'a', site: 0 }, end: { shape: 'b', site: 1 } }, frame: { x: 0, y: 0, width: 10, height: 10 } };
  expect(merged([shape('a', 0, 0), shape('b', 50, 0), line], 'union', [0, 1]).shapes[1]!.connector).toEqual({});
});

test('nothing changes when nothing would be left', () => {
  const shapes = [shape('a', 0, 0), shape('b', 300, 0)];
  expect(merged(shapes, 'intersect', [0, 1]).shapes).toBe(shapes);
  expect(merged(shapes, 'union', [0]).shapes).toBe(shapes);
});
