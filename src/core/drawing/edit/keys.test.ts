import { expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../../document/op.ts';
import { loadPresets } from '../geometry/presets.ts';
import type { Drawing, Frame, Group, Shape } from '../model.ts';
import { handlesOf } from './adjust.ts';
import { endsOf } from './connect.ts';
import { insertConnector } from './insert.ts';
import { drawingsIn, enterGroup, glueNext, leaveGroup, nextDrawing, nextPoint, stepEnd, stepHandle, stepPoint, stretch } from './keys.ts';
import type { DrawingSelection } from './places.ts';
import { pressDrawings, turnDrawings } from './press.ts';
import { contoursOf } from './points.ts';

const options = { presets: await loadPresets() };
const box = (id: string, more: Partial<Shape> = {}, frame: Partial<Frame> = {}): Shape => ({ type: 'shape', id, geometry: { preset: 'rect' }, frame: { x: 100, y: 100, width: 60, height: 40, ...frame }, ...more });
const group = (id: string, ...children: Drawing[]): Group => ({ type: 'group', id, frame: { x: 0, y: 0, width: 400, height: 400 }, inner: { x: 0, y: 0, width: 400, height: 400 }, children });
const at = (...path: Path): DrawingSelection => ({ drawings: [{ path: ['shapes', ...path] }] });
const first = at(0), where = (selection: DrawingSelection | undefined) => selection?.drawings.map(({ path }) => path.slice(1));
const done = <D extends object>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops) as D;
const frameOf = ({ shapes }: { readonly shapes: readonly Drawing[] }, index = 0): Frame => shapes[index]!.frame!;

test('from drawing to drawing, around at the ends, past what is hidden or not to be selected', () => {
  const document = { shapes: [box('1'), box('2', { hidden: true }), box('3', { locks: ['select'] }), box('4')] }, all = drawingsIn(document, ['shapes']);
  expect(all).toEqual([['shapes', 0], ['shapes', 3]]);
  expect([nextDrawing(document, first), nextDrawing(document, at(3)), nextDrawing(document, first, undefined, true)].map(where)).toEqual([[[3]], [[0]], [[3]]]);
  expect([nextDrawing(document, undefined, all), nextDrawing(document, undefined, all, true), nextDrawing(document, undefined)].map(where)).toEqual([[[0]], [[3]], undefined]);
});

test('drawings on a sheet are in what holds them', () => {
  const document = { shapes: [{ drawing: box('1') }, { drawing: box('2') }] };
  expect(where(nextDrawing(document, at(0, 'drawing')))).toEqual([[1, 'drawing']]);
});

test('into a group, about in it, and out again', () => {
  const document = { shapes: [group('1', box('2'), group('3', box('4')), box('5')), box('6')] }, inside = enterGroup(document, first)!;
  expect(where(inside)).toEqual([[0, 'children', 0]]);
  expect(where(nextDrawing(document, inside, drawingsIn(document, ['shapes']), true))).toEqual([[0, 'children', 2]]);
  expect(where(leaveGroup(document, at(0, 'children', 1, 'children', 0)))).toEqual([[0, 'children', 1]]);
  expect([enterGroup(document, at(1)), leaveGroup(document, first)]).toEqual([undefined, undefined]);
});

test('a drawing grows and shrinks in its own directions, and stays where its corner is', () => {
  const document = { shapes: [box('1')] }, turned = { shapes: [box('1', {}, { rotation: 90 })] };
  expect(frameOf(done(document, stretch(document, first, 'right')))).toEqual({ x: 100, y: 100, width: 66, height: 40 });
  expect(frameOf(done(document, stretch(document, first, 'down', { step: 1 })))).toEqual({ x: 100, y: 100, width: 60, height: 39 });
  expect(frameOf(done(turned, stretch(turned, first, 'up')))).toMatchObject({ width: 60, height: 46, rotation: 90 });
  const locked = { shapes: [box('1', { locks: ['aspect'] })] };
  expect(frameOf(done(locked, stretch(locked, first, 'right')))).toMatchObject({ width: 66, height: 44 });
});

test('a yellow handle in steps', () => {
  const document = { shapes: [box('1', { geometry: { preset: 'roundRect' } })] }, place = ({ shapes: [shape] }: typeof document) => handlesOf(shape!, shape!.frame!, options)[0]!;
  const after = done(document, stepHandle(document, first, 0, 'right', options));
  expect(place(after)[0] - place(document)[0]).toBeCloseTo(6, 2);
  expect(stepHandle(document, first, 9, 'right', options).ops).toEqual([]);
});

test('the points of a shape, one after the other, move as they are seen', () => {
  const contours = contoursOf({ preset: 'rect' }, 60, 40, options);
  expect([nextPoint(contours, undefined), nextPoint(contours, { contour: 0, node: 3 }), nextPoint(contours, { contour: 0, node: 0 }, true)].map((place) => place?.node)).toEqual([0, 0, 3]);
  const document = { shapes: [box('1', {}, { rotation: 180 })] };
  // The upper left point is at the lower right when the shape stands on its head.
  expect(frameOf(done(document, stepPoint(document, first, { contour: 0, node: 0 }, 'right', options)))).toMatchObject({ x: 100, y: 100, width: 66, height: 40 });
});

test('the ends of a connector go from site to site, from shape to shape, and anywhere', () => {
  const shapes = { shapes: [box('1'), box('2', {}, { x: 300 }), box('3', {}, { x: 300, y: 300 })] as Drawing[] };
  const made = insertConnector(shapes, ['shapes'], [160, 120], [200, 200], {}, options), own = made.selection;
  let document = done(shapes, made);
  const glue = (): unknown => (document.shapes[3] as Shape).connector;
  const go = (...how: Parameters<typeof glueNext> extends readonly [unknown, unknown, ...infer R] ? R : never): void => { document = done(document, glueNext(document, own, ...how)); };
  go('start', 'shape', false, options);
  expect(glue()).toEqual({ start: { shape: '1', site: 3 } });
  go('end', 'shape', true, options);
  go('end', 'shape', true, options);
  expect(glue()).toEqual({ start: { shape: '1', site: 3 }, end: { shape: '2', site: 2 } });
  go('end', 'site', false, options);
  go('end', 'site', false, options);
  expect(glue()).toMatchObject({ end: { shape: '2', site: 0 } });
  const [, before] = endsOf(frameOf(document, 3));
  document = done(document, stepEnd(document, own, 'end', 'left', { ...options, step: 10 }));
  expect(glue()).toEqual({ start: { shape: '1', site: 3 } });
  expect(endsOf(frameOf(document, 3))[1][0]).toBeCloseTo(before[0] - 10, 3);
});

test('what the keys do', () => {
  const document = { shapes: [group('1', box('2')), box('3')] }, second = at(1);
  const after = (press: Parameters<typeof pressDrawings>[2]) => frameOf(done(document, pressDrawings(document, second, press)!), 1);
  expect(after({ does: 'move', to: 'left', extend: false })).toMatchObject({ x: 94, width: 60 });
  expect(after({ does: 'move', to: 'left', extend: false, reach: 'far' })).toMatchObject({ x: 99, width: 60 });
  expect(after({ does: 'move', to: 'left', extend: true })).toMatchObject({ x: 100, width: 54 });
  expect(where(pressDrawings(document, second, { does: 'tab', back: false })?.selection)).toEqual([[0]]);
  expect(where(pressDrawings(document, first, { does: 'edit' })?.selection)).toEqual([[0, 'children', 0]]);
  expect([pressDrawings(document, second, { does: 'edit' }), pressDrawings(document, second, { does: 'escape' }), pressDrawings(document, second, { does: 'move', to: 'home', extend: false })]).toEqual([undefined, undefined, undefined]);
  const turned = (ctrlKey: boolean, key = 'ArrowRight') => turnDrawings(document, second, { key, altKey: true, ctrlKey, metaKey: false });
  expect([frameOf(done(document, turned(false)!), 1).rotation, frameOf(done(document, turned(true)!), 1).rotation, turned(false, 'x')]).toEqual([15, 1, undefined]);
});
