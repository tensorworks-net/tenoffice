import { describe, expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { createDrawing } from '../create.ts';
import { sizeOf } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { boxOf } from './structure.ts';
import { wayOnPage } from './glue.ts';
import * as edit from './index.ts';
import type { Link } from './tidy/graph.ts';
import { layered } from './tidy/layered.ts';

const P: Path = ['pages', 0], done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, edit.settled(drawing, change).ops);
// 'a>b b>c' as shapes and lines, all heaped up in a corner.
function chart(links: string, more = ''): VisioDocument {
  const lines = links.split(' ').map((one) => { const [from, to] = one.split('>'); return { from: from!, to: to! }; }), names = [...new Set([...lines.flatMap(({ from, to }) => [from, to]), ...more.split(' ').filter(Boolean)])];
  return createDrawing({ pages: [{ width: 800, height: 800, shapes: names.map((name, i) => ({ name, x: 20 + i * 10, y: 20 + i * 5, width: 80, height: 40 })), lines }] });
}
const indexOf = (drawing: VisioDocument, name: string): number => drawing.pages[0]!.shapes.findIndex((shape) => shape.name === name), path = (drawing: VisioDocument, name: string): Path => [...P, 'shapes', indexOf(drawing, name)];
const boxAt = (drawing: VisioDocument, name: string) => boxOf(edit.viewAt(drawing, path(drawing, name))!, sizeOf(drawing, drawing.pages[0]!));
const middle = (drawing: VisioDocument, name: string): [number, number] => { const { x, y, width, height } = boxAt(drawing, name); return [Math.round(x + width / 2), Math.round(y + height / 2)]; };
const tidy = (drawing: VisioDocument, options?: edit.TidyOptions, selection = edit.selectShapes()): VisioDocument => done(drawing, edit.tidyShapes(drawing, selection, P, options));
const overlap = (drawing: VisioDocument, names: readonly string[]): boolean => names.some((a, i) => names.slice(i + 1).some((b) => { const p = boxAt(drawing, a), q = boxAt(drawing, b); return p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height; }));

describe('a flow', () => {
  test('goes from layer to layer, each box under what leads to it', () => {
    const drawing = tidy(chart('a>b b>c b>d c>e d>e')), at = (name: string) => middle(drawing, name);
    expect(at('a')[0]).toBe(at('b')[0]);
    expect(at('b')[0]).toBe(at('e')[0]);
    expect(at('c')[1]).toBe(at('d')[1]);
    expect((at('c')[0] + at('d')[0]) / 2).toBe(at('b')[0]);
    expect([at('a')[1] < at('b')[1], at('b')[1] < at('c')[1], at('d')[1] < at('e')[1]]).toEqual([true, true, true]);
  });

  test.each([['up', 1, -1], ['right', 0, 1], ['left', 0, -1]] as const)('goes %s', (direction, axis, sign) => {
    const drawing = tidy(chart('a>b b>c'), { direction }), [a, b, c] = ['a', 'b', 'c'].map((name) => middle(drawing, name)[axis]);
    expect([Math.sign(b! - a!), Math.sign(c! - b!)]).toEqual([sign, sign]);
    expect(middle(drawing, 'a')[1 - axis]).toBe(middle(drawing, 'c')[1 - axis]);
  });

  test('that goes round in a circle leads back on a side', () => {
    const drawing = tidy(chart('a>b b>c c>a')), line = drawing.pages[0]!.shapes.length - 1, points = wayOnPage(edit.viewAt(drawing, [...P, 'shapes', line])!, sizeOf(drawing, drawing.pages[0]!))!.points;
    expect(['a', 'b', 'c'].map((name) => middle(drawing, name)[1])).toEqual([20, 105, 190].map((y) => y + middle(drawing, 'a')[1] - 20));
    expect(new Set(points.map(([x]) => x > boxAt(drawing, 'b').x + 80 || x < boxAt(drawing, 'b').x))).toContain(true);
    const b = boxAt(drawing, 'b');
    expect(points.every(([x, y]) => !(x > b.x && x < b.x + b.width && y > b.y && y < b.y + b.height))).toBe(true);
  });

  test('a line past other boxes goes straight to where it ends, with room beside them', () => {
    const drawing = tidy(chart('a>b b>c b>d d>e e>c c>f')), line = drawing.pages[0]!.shapes.findIndex((_, i) => { const view = edit.viewAt(drawing, [...P, 'shapes', i])!, held = (['Begin', 'End'] as const).map((end) => edit.holdOf(view, end)?.shape); return held[0] === drawing.pages[0]!.shapes[indexOf(drawing, 'b')]!.id && held[1] === drawing.pages[0]!.shapes[indexOf(drawing, 'c')]!.id; });
    const points = wayOnPage(edit.viewAt(drawing, [...P, 'shapes', line])!, sizeOf(drawing, drawing.pages[0]!))!.points, off = (name: string): number => { const { x, width } = boxAt(drawing, name); return Math.min(...points.map(([at]) => Math.max(x - at, at - x - width))); };
    expect(new Set(points.map(([x]) => Math.round(x))).size).toBe(1);
    expect(Math.min(off('d'), off('e'))).toBeGreaterThan(12);
    expect(middle(drawing, 'c')[0]).toBe(middle(drawing, 'f')[0]);
  });

  test('has few lines that cross', () => {
    const boxes = Array.from({ length: 6 }, () => ({ width: 40, height: 20 })), links: Link[] = [[0, 5], [1, 4], [2, 3]].map(([from, to]) => ({ from: from!, to: to! })), places = layered(boxes, [...links, { from: 0, to: 4 }, { from: 1, to: 3 }], { between: 20, layers: 30 });
    const order = (all: number[]): number[] => all.toSorted((a, b) => places[a]![0] - places[b]![0]), upper = order([0, 1, 2]), lower = order([3, 4, 5]);
    expect([upper, lower].map(String)).toEqual(upper[0] === 0 ? ['0,1,2', '5,4,3'] : ['2,1,0', '3,4,5']);
  });

  test('of hundreds of shapes takes no time', () => {
    const boxes = Array.from({ length: 400 }, (_, i) => ({ width: 60 + (i % 5) * 10, height: 30 })), links = boxes.slice(1).flatMap((_, i): Link[] => [{ from: (i * 7) % (i + 1), to: i + 1 }, ...(i % 4 ? [] : [{ from: i >> 1, to: i + 1 }])]), start = performance.now(), places = layered(boxes, links, { between: 30, layers: 40 });
    expect(performance.now() - start).toBeLessThan(1500);
    expect(boxes.some((a, i) => boxes.slice(i + 1).some((b, k) => { const p = places[i]!, q = places[i + 1 + k]!; return p[1] === q[1] && p[0] < q[0] + b.width && q[0] < p[0] + a.width; }))).toBe(false);
  });
});

test('a tree has every box over the middle of those below it', () => {
  const drawing = tidy(chart('a>b a>c a>d b>e b>f'), { how: 'tree' }), x = (name: string): number => middle(drawing, name)[0];
  expect(x('b')).toBe((x('e') + x('f')) / 2);
  expect(x('a')).toBeCloseTo((x('b') + x('d')) / 2, -0.5);
  expect(overlap(drawing, ['a', 'b', 'c', 'd', 'e', 'f'])).toBe(false);
});

test('a mind map goes to both sides', () => {
  const drawing = tidy(chart('a>b a>c a>d a>e'), { how: 'tree', direction: 'both' }), x = (name: string): number => middle(drawing, name)[0] - middle(drawing, 'a')[0];
  expect(['b', 'c', 'd', 'e'].map((name) => Math.sign(x(name)))).toEqual([1, 1, -1, -1]);
});

test('a circle and a grid leave room between all', () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f'];
  for (const how of ['circle', 'grid'] as const) expect(overlap(tidy(chart('a>b b>c c>d d>e e>f'), { how }), names)).toBe(false);
  expect(new Set(names.map((name) => middle(tidy(chart('a>b b>c c>d d>e e>f'), { how: 'grid', columns: 2 }), name)[0])).size).toBe(2);
});

describe('what is laid out', () => {
  test('is only what is selected', () => {
    const before = chart('a>b b>c c>d'), after = tidy(before, {}, edit.selectShapes(path(before, 'a'), path(before, 'b')));
    expect([middle(after, 'c'), middle(after, 'd')]).toEqual([middle(before, 'c'), middle(before, 'd')]);
    expect(middle(after, 'a')).not.toEqual(middle(before, 'a'));
  });

  test('stays in its containers, which are as large as they have to be', () => {
    let drawing = chart('a>b b>c c>d');
    drawing = done(drawing, edit.makeContainer(drawing, edit.selectShapes(path(drawing, 'b'), path(drawing, 'c')), { title: 'T' }));
    const container = drawing.pages[0]!.shapes[0]!.name!, after = tidy(drawing), box = boxAt(after, container);
    expect(edit.membersOf(edit.viewAt(after, path(after, container))!).length).toBe(2);
    for (const name of ['b', 'c']) { const own = boxAt(after, name); expect(own.x > box.x && own.y > box.y && own.x + own.width < box.x + box.width && own.y + own.height < box.y + box.height).toBe(true); }
    expect(overlap(after, ['a', container, 'd'])).toBe(false);
    expect(new Set(['a', 'b', 'c', 'd'].map((name) => middle(after, name)[0])).size).toBe(1);
    // In the container alone, and the other way
    const inner = tidy(after, { direction: 'right' }, edit.selectShapes(path(after, container)));
    expect(middle(inner, 'b')[1]).toBe(middle(inner, 'c')[1]);
    expect(middle(inner, 'a')).toEqual(middle(after, 'a'));
  });

  test('leaves alone what has no lines, unless it is in the way', () => {
    const drawing = chart('a>b', 'note'), far = done(drawing, edit.placeShapes(drawing, edit.selectShapes(path(drawing, 'note')), { x: 600, y: 600 }));
    expect(boxAt(tidy(far), 'note')).toMatchObject({ x: expect.closeTo(600), y: expect.closeTo(600) });
    expect(overlap(tidy(drawing), ['a', 'b', 'note'])).toBe(false);
  });
});

describe('distances', () => {
  const row = createDrawing({ pages: [{ width: 800, height: 400, shapes: [['a', 20, 100], ['b', 130, 108], ['c', 400, 95], ['d', 135, 300]].map(([name, x, y]) => ({ name: String(name), x: Number(x), y: Number(y), width: 80, height: 40 })) }] });
  test('are the same everywhere, and what is nearly in line is in line', () => {
    const after = done(row, edit.spaceShapes(row, edit.selectShapes(), { gap: 30 })), at = ['a', 'b', 'c', 'd'].map((name) => boxAt(after, name));
    expect(at.slice(1, 3).map(({ x }, i) => Math.round(x - at[i]!.x - 80))).toEqual([30, 30]);
    expect(new Set(at.slice(0, 3).map(({ y }) => Math.round(y))).size).toBe(1);
    expect([Math.round(at[3]!.x - at[1]!.x), Math.round(at[3]!.y - at[1]!.y - 40)]).toEqual([0, 30]);
  });

  test('two shapes change places', () => {
    const after = done(row, edit.swapShapes(row, edit.selectShapes(path(row, 'a'), path(row, 'c'))));
    expect([middle(after, 'a'), middle(after, 'c')]).toEqual([middle(row, 'c'), middle(row, 'a')]);
  });
});

test('a shape that is put onto a line is between the two that it joined', () => {
  const apart = createDrawing({ pages: [{ width: 800, height: 400, shapes: [{ name: 'a', x: 20, y: 100, width: 80, height: 40 }, { name: 'b', x: 400, y: 100, width: 80, height: 40 }, { name: 'c', x: 200, y: 300, width: 80, height: 40 }], lines: [{ from: 'a', to: 'b' }] }] }), drawing = done(apart, edit.moveShapes(apart, edit.selectShapes(path(apart, 'c')), [0, -197]));
  const line = edit.lineUnder(drawing, path(drawing, 'c'))!, after = done(drawing, edit.insertOnLine(drawing, path(drawing, 'c'), line)), id = (name: string) => after.pages[0]!.shapes[indexOf(after, name)]!.id;
  expect(line).toEqual([...P, 'shapes', 3]);
  expect(after.pages[0]!.shapes.slice(3).map((_, i) => { const view = edit.viewAt(after, [...P, 'shapes', 3 + i])!; return [edit.holdOf(view, 'Begin')?.shape, edit.holdOf(view, 'End')?.shape]; })).toEqual([[id('a'), id('c')], [id('c'), id('b')]]);
  expect(middle(after, 'c')).toEqual([240, 120]);
});
