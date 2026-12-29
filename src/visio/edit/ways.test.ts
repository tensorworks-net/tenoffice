import { describe, expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { createDrawing } from '../create.ts';
import { sizeOf } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { spreadApart, type Lane } from './apart.ts';
import { wayOnPage } from './glue.ts';
import * as edit from './index.ts';
import type { Point } from './route.ts';

const done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, edit.settled(drawing, change).ops), at = (i: number): Path => ['pages', 0, 'shapes', i], pick = (...all: number[]) => edit.selectShapes(...all.map(at));
const way = (drawing: VisioDocument, i: number): number[][] => wayOnPage(edit.viewAt(drawing, at(i))!, sizeOf(drawing, drawing.pages[0]!))!.points.map((point) => point.map((value) => Math.round(value * 10) / 10 + 0));
const box = (name: string, x: number, y: number) => ({ name, x, y, width: 100, height: 50 });
const TWO = { width: 600, height: 400, shapes: [box('a', 50, 50), box('b', 300, 200)] };
// From the right side of one shape to the left of another.
function join(drawing: VisioDocument, i: number, j: number): VisioDocument {
  const hold = (index: number, side: string) => { const view = edit.viewAt(drawing, at(index))!; return { shape: view.id, site: edit.sitesOf(view, sizeOf(drawing, drawing.pages[0]!)).find((one) => one.side === side)!.key }; };
  return done(drawing, edit.connectShapes(drawing, ['pages', 0], hold(i, 'right'), hold(j, 'left')));
}
const joined = join(createDrawing({ pages: [TWO] }), 0, 1);
const Z = [[150, 75], [225, 75], [225, 225], [300, 225]];

describe('a way that somebody else has found', () => {
  // As no rule here would lead it, and nothing says that it is to stay
  const rows = joined.pages[0]!.shapes[2]!.sections['Geometry1']!.rows, odd = Object.entries(rows).reduce((drawing, [key, { cells }]) => (Math.abs(Number(cells['X']?.value) * 72 - 75) < 1 ? applyAll(drawing, [{ path: [...at(2), 'sections', 'Geometry1', 'rows', key, 'cells', 'X'], set: { value: 20 / 72 } }]) : drawing), joined), WAY = [[150, 75], [170, 75], [170, 225], [300, 225]];
  const red = { line: { fill: { type: 'solid', color: { rgb: 'FF0000' } } } } as const, other = { type: 'solid', color: { rgb: '00FF00' } } as const;

  test.each<[string, (drawing: VisioDocument) => Edit<unknown>]>([
    ['a color', (drawing) => edit.setLook(drawing, pick(0, 1, 2), red)], ['data', (drawing) => edit.setDatum(drawing, pick(0, 1, 2), 'Cost', { value: 1 })], ['another shape', (drawing) => edit.insertShapes(drawing, ['pages', 0], [box('c', 400, 20)])],
    ['another line', (drawing) => edit.connectShapes(drawing, ['pages', 0], { shape: drawing.pages[0]!.shapes[1]!.id }, { shape: drawing.pages[0]!.shapes[0]!.id })],
  ])('is not another one for %s', (_, change) => {
    expect(way(odd, 2)).toEqual(WAY);
    done(odd, edit.setLook(odd, pick(0, 1), { fill: other })); // what somebody has tried and taken back
    expect(way(done(odd, change(odd)), 2)).toEqual(WAY);
  });

  test('is another one when a shape goes elsewhere', () => { expect(way(done(odd, edit.moveShapes(odd, pick(1), [0, 40])), 2)).not.toEqual(WAY); });
});

describe('a way led by hand', () => {
  test('is taken by the middle of its pieces', () => {
    expect(way(joined, 2)).toEqual(Z);
    expect(edit.bendsOf(joined, at(2)).map((point) => point.map((value) => Math.round(value * 10) / 10))).toEqual([[187.5, 75], [225, 150], [262.5, 225]]);
    expect(way(done(joined, edit.moveBend(joined, at(2), 1, [180, 90])), 2)).toEqual([[150, 75], [180, 75], [180, 225], [300, 225]]);
  });

  test('stays when shapes are moved, but for its ends', () => {
    const led = done(joined, edit.moveBend(joined, at(2), 1, [180, 90]));
    expect(way(done(led, edit.moveShapes(led, pick(1), [40, 30])), 2)).toEqual([[150, 75], [180, 75], [180, 255], [340, 255]]);
    expect(way(done(led, edit.moveShapes(led, pick(0, 1), [40, 30])), 2)).toEqual([[190, 105], [220, 105], [220, 255], [340, 255]]);
    expect(way(done(led, edit.resetRoutes(led, pick(2))), 2)).toEqual(Z);
    expect(way(done(led, edit.resetRoutes(led, pick(), ['pages', 0])), 2)).toEqual(Z);
  });

  test('of its first piece leaves a little at the shape', () => {
    expect(way(done(joined, edit.moveBend(joined, at(2), 0, [190, 40])), 2)).toEqual([[150, 75], [168, 75], [168, 40], [225, 40], [225, 225], [300, 225]]);
  });

  test('is straight again when a piece is put in line with the next but one', () => {
    const led = done(joined, edit.moveBend(joined, at(2), 0, [190, 40]));
    expect(way(done(led, edit.moveBend(led, at(2), 2, [190, 77])), 2)).toEqual([[150, 75], [225, 75], [225, 225], [300, 225]]);
  });

  test('that Visio says it may lead anew stays unless a shape is in the way', () => {
    const led = done(joined, edit.moveBend(joined, at(2), 1, [180, 90])), other = done(led, edit.setCell(led, undefined, at(2), 'ConFixedCode', '6'));
    expect(way(done(other, edit.moveShapes(other, pick(1), [40, 30])), 2)[1]).toEqual([180, 75]);
    const blocked = done(other, edit.insertShapes(other, ['pages', 0], [{ x: 170, y: 120, width: 30, height: 30 }]));
    expect(way(done(blocked, edit.moveShapes(blocked, pick(1), [40, 30])), 2)[1]).not.toEqual([180, 75]);
  });

  test('of a straight line gets a bend, and loses it when that is put back', () => {
    const straight = done(joined, edit.setRoute(joined, pick(2), 'straight'));
    expect([way(straight, 2).length, edit.routeOf(edit.viewAt(straight, at(2))!)]).toEqual([2, 'straight']);
    const bent = done(straight, edit.moveBend(straight, at(2), 0, [220, 60]));
    expect(way(bent, 2)[1]).toEqual([220, 60]);
    expect(edit.bendsOf(bent, at(2)).length).toBe(3);
    const moved = done(bent, edit.moveShapes(bent, pick(1), [0, 60]));
    expect(way(moved, 2)[1]).toEqual([220, 60]);
    const [from, to] = [way(bent, 2)[0]!, way(bent, 2)[2]!];
    expect(way(done(bent, edit.moveBend(bent, at(2), 1, [(from[0]! + to[0]!) / 2, (from[1]! + to[1]!) / 2])), 2).length).toBe(2);
  });
});

test('lines go with corners, straight or in curves', () => {
  const curved = done(joined, edit.setRoute(joined, pick(2), 'curved'));
  expect(wayOnPage(edit.viewAt(curved, at(2))!, sizeOf(curved, curved.pages[0]!))!.curved).toBe(true);
  expect(way(done(curved, edit.setRoute(curved, pick(2), 'corners')), 2)).toEqual(Z);
  expect(edit.setRoute(joined, pick(2), 'corners').ops).toEqual([]);
});

test('a line begins where it ended', () => {
  const back = done(joined, edit.reverseLines(joined, pick(2))), view = edit.viewAt(back, at(2))!, ids = joined.pages[0]!.shapes.map(({ id }) => id);
  expect([edit.holdOf(view, 'Begin')?.shape, edit.holdOf(view, 'End')?.shape]).toEqual([ids[1], ids[0]]);
  expect(way(back, 2)).toEqual(Z.toReversed());
  const led = done(joined, edit.moveBend(joined, at(2), 1, [180, 90]));
  expect(way(done(led, edit.reverseLines(led, pick(2))), 2)).toEqual([[300, 225], [180, 225], [180, 75], [150, 75]]);
});

describe('lines along each other', () => {
  const lane = (from: string, to: string, ...points: Point[]): Lane => ({ points, isFree: true, from, to }), options = { gap: [9, 9] as const, around: [] };
  test('are moved apart, and cross as little as can be', () => {
    const ways = spreadApart([lane('a', 'b', [0, 0], [50, 0], [50, 100], [100, 100]), lane('c', 'd', [0, 20], [50, 20], [50, 60], [100, 60])], options);
    expect(ways[0]![1]![0]).not.toBe(ways[1]![1]![0]);
    expect(Math.abs(ways[0]![1]![0] - ways[1]![1]![0])).toBeCloseTo(9);
  });

  test('stay together where they come from the same place', () => {
    const lanes = [lane('a', 'b', [0, 0], [50, 0], [50, 100], [100, 100]), lane('a', 'c', [0, 0], [50, 0], [50, 60], [100, 60])];
    expect(spreadApart(lanes, options)).toEqual(lanes.map(({ points }) => points));
    expect(spreadApart(lanes, { ...options, all: true })).not.toEqual(lanes.map(({ points }) => points));
  });

  test('on a page, when one is drawn after the other', () => {
    const four = join(join(createDrawing({ pages: [{ width: 600, height: 500, shapes: [box('a', 50, 50), box('b', 300, 200), box('c', 50, 120), box('d', 300, 300)] }] }), 0, 1), 2, 3);
    expect(Math.abs(way(four, 4)[1]![0]! - way(four, 5)[1]![0]!)).toBeGreaterThan(8);
  });
});
