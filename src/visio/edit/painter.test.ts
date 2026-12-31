import { describe, expect, it } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { areaOf as areaWithin, flatten, isInside } from '../../core/drawing/geometry/path.ts';
import { createDrawing, type NewShape } from '../create.ts';
import type { VisioDocument } from '../model.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { sizeOf } from '../resolve/pages.ts';
import { applyLook, applyTheme, copyLook, frameOf, lookOf, mergeShapes, selectShapes, setQuickStyle, setTextLook, settled, textLookOf, THEMES, viewAt } from './index.ts';

const at = (i: number): Path => ['pages', 0, 'shapes', i], done = (drawing: VisioDocument, change: Edit<unknown>): VisioDocument => applyAll(drawing, settled(drawing, change).ops);
const RED = { rgb: 'CC2222' }, box = (x: number, y = 20, more: Partial<NewShape> = {}): NewShape => ({ x, y, width: 100, height: 60, text: `at ${x}`, ...more });
const drawingOf = (...shapes: NewShape[]): VisioDocument => createDrawing({ pages: [{ shapes }] }), view = (drawing: VisioDocument, i: number) => viewAt(drawing, at(i))!;
const about = <T>(value: T): T => JSON.parse(JSON.stringify(value, (_, one: unknown) => (typeof one === 'number' ? Math.round(one * 1e6) / 1e6 : one))) as T;
const paint = (drawing: VisioDocument, from: number, ...to: number[]): VisioDocument => done(drawing, applyLook(drawing, selectShapes(...to.map(at)), copyLook(view(drawing, from))));

describe('a look for others', () => {
  it('takes along fill, line, corners, shadow and letters', () => {
    const start = drawingOf(box(20, 20, { look: { fill: { type: 'gradient', angle: 90, stops: [{ at: 0, color: RED }, { at: 1, color: { rgb: 'FFFFFF' } }] }, line: { fill: { type: 'solid', color: RED }, width: 3, dash: 'dash' }, rounding: 8, shadow: { dx: 3, dy: 3, color: RED } } }), box(200));
    const styled = done(start, setTextLook(start, selectShapes(at(0)), { character: { bold: true, size: 20 }, paragraph: { align: 'end' }, body: { anchor: 'top' } })), drawing = paint(styled, 0, 1);
    expect(about(lookOf(view(drawing, 1)))).toEqual(about(lookOf(view(styled, 0))));
    expect(about(textLookOf(view(drawing, 1)))).toEqual(about(textLookOf(view(styled, 0))));
    expect(view(drawing, 1).number('ShdwPattern')).toBe(1);
  });

  it('goes on with the theme where the first shape does', () => {
    const start = drawingOf(box(20), box(200, 20, { look: { fill: { type: 'solid', color: RED } } })), themed = done(start, applyTheme(start, undefined, THEMES[1]!)), styled = done(themed, setQuickStyle(themed, selectShapes(at(0)), { color: 3, format: 4 }));
    const drawing = paint(styled, 0, 1), next = done(drawing, applyTheme(drawing, undefined, THEMES[3]!));
    for (const now of [drawing, next]) expect(about(lookOf(view(now, 1)))).toEqual(about(lookOf(view(now, 0))));
    expect(lookOf(view(next, 1)).fill).not.toEqual(lookOf(view(drawing, 1)).fill);
  });

  it('gives a line no fill, and a shape no arrows', () => {
    const start = createDrawing({ pages: [{ shapes: [box(20, 20, { look: { fill: { type: 'solid', color: RED }, line: { width: 4 } } })], lines: [{ from: [10, 200], to: [100, 200], look: { ends: { end: 4 } } }] }] });
    const line = view(paint(start, 0, 1), 1), shape = view(paint(start, 1, 0), 0);
    expect(about([line.number('FillPattern'), line.number('EndArrow'), line.number('LineWeight') * 72])).toEqual([0, 4, 4]);
    expect([shape.number('EndArrow'), lookOf(shape).fill]).toEqual([0, { type: 'solid', color: RED }]);
  });
});

describe('shapes put together', () => {
  const two = (): VisioDocument => drawingOf(box(100, 20, { look: { fill: { type: 'solid', color: RED } } }), box(150, 50)), both = selectShapes(at(0), at(1));
  // How much a shape covers, by its own outline
  const covers = (drawing: VisioDocument, i: number): number => outlinesOf(view(drawing, i), 72).flatMap(({ path }) => flatten(path)).reduce((sum, { points }) => sum + areaWithin(points), 0);

  it.each([['union', 10_500], ['intersect', 1500], ['subtract', 4500]] as const)('%s', (how, area) => {
    const drawing = done(two(), mergeShapes(two(), both, how));
    expect(drawing.pages[0]!.shapes).toHaveLength(1);
    expect(Math.abs(covers(drawing, 0))).toBeCloseTo(area, 0);
    expect(lookOf(view(drawing, 0)).fill).toEqual({ type: 'solid', color: RED });
  });

  it('combines the original outlines with a hole in the overlap, retaining the lines through it', () => {
    const before = two(), drawing = done(before, mergeShapes(before, both, 'combine'));
    const contours = outlinesOf(view(drawing, 0), 72);
    expect(contours.map(({ filled, lined }) => [filled, lined])).toEqual([[true, true], [true, true]]);
    const paths = contours.flatMap(({ path }) => flatten(path));
    expect(paths.map(({ points }) => Math.round(Math.abs(areaWithin(points))))).toEqual([6000, 6000]);
    expect([10, 70, 120].map((x) => isInside(paths, [x, 40], 'evenodd'))).toEqual([true, false, true]);
    expect(lookOf(view(drawing, 0)).fill).toEqual({ type: 'solid', color: RED });
  });

  it('keeps an open stroke as a separate section and takes the selection’s first text', () => {
    const before = drawingOf(box(0), box(20, 0, { path: [['M', 0, 0], ['L', 100, 60]] }), box(240));
    const drawing = done(before, mergeShapes(before, selectShapes(at(1), at(0)), 'combine'));
    expect(drawing.pages[0]!.shapes).toHaveLength(2);
    expect(view(drawing, 1).text).toEqual(view(before, 1).text);
    expect(outlinesOf(view(drawing, 1), 72).map(({ filled, path }) => [filled, path.at(-1)![0]])).toEqual([[false, 'L'], [true, 'Z']]);
  });

  it('leaves the outline of all where they were', () => {
    const drawing = done(two(), mergeShapes(two(), both, 'union')), frame = frameOf(view(drawing, 0), sizeOf(drawing, drawing.pages[0]!));
    expect([frame.x, frame.y, frame.width, frame.height].map((n) => Math.round(n * 100) / 100)).toEqual([100, 20, 150, 90]);
  });

  it('gives a piece for each part they are cut into', () => {
    const made = mergeShapes(two(), both, 'fragment'), drawing = done(two(), made);
    expect([made.ids.length, drawing.pages[0]!.shapes.length]).toEqual([3, 3]);
    expect([0, 1, 2].map((i) => Math.round(Math.abs(covers(drawing, i)))).sort((a, b) => a - b)).toEqual([1500, 4500, 4500]);
  });

  it('is nothing for one shape alone', () => { expect(mergeShapes(two(), selectShapes(at(0)), 'union').ops).toEqual([]); });

  it('keeps holes with the same winding and stores each resulting contour in a separate geometry', () => {
    const square = (x: number, y: number, side: number) => [['M', x, y], ['L', x + side, y], ['L', x + side, y + side], ['L', x, y + side], ['Z']] as const;
    const ring = box(0, 0, { path: [...square(0, 0, 60), ...square(10, 10, 40), ...square(75, 15, 20)] });
    const before = drawingOf(ring, box(0, 0));
    expect(outlinesOf(view(before, 0), 72)).toHaveLength(3);
    const after = done(before, mergeShapes(before, both, 'intersect'));
    expect(outlinesOf(view(after, 0), 72)).toHaveLength(3);
    expect(Math.abs(covers(after, 0))).toBeCloseTo(60 * 60 - 40 * 40 + 20 * 20, 0);
  });
});
