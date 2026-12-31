import { expect, test } from 'vitest';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { createDrawing } from '../create.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { cellsOf } from '../testing.ts';
import { addGuide, autoSizePage, connectShapes, frameOf, growPage, guidesIn, holdOf, lockShapes, moveShapes, selectShapes, settled, viewAt } from './index.ts';

const page: Path = ['pages', 0], at = (i: number): Path => [...page, 'shapes', i];
const done = (drawing: VisioDocument, change: Edit<unknown>) => applyAll(drawing, settled(drawing, change).ops);
const paper = (drawing: VisioDocument) => sizeOf(drawing, drawing.pages[0]!);
const frame = (drawing: VisioDocument, i = 0) => frameOf(viewAt(drawing, at(i))!, paper(drawing));
function withCells(drawing: VisioDocument, values: Parameters<typeof cellsOf>[0]): VisioDocument {
  const first = drawing.pages[0]!;
  return { ...drawing, pages: [{ ...first, sheet: { ...first.sheet, cells: { ...first.sheet.cells, ...cellsOf(values) } } }] };
}

// PanAndZoom.vsdx, tdf163170 and tdf66421 use a quarter-inch margin
// on each edge. tdf66421 is a binary drawing with A4 set to landscape.
test.each([
  [1, 2, 792, 612, 2, 1], [1, 2, 792, 612, 2, 4],
  [9, 2, 297 * 72 / 25.4, 210 * 72 / 25.4, 2, 2], [9, 1, 210 * 72 / 25.4, 297 * 72 / 25.4, 1, 2],
] as const)('automatic resizing respects printer kind %i and orientation %i (%i × %i, %i by %i)', async (PaperKind, PrintPageOrientation, width, height, columns, rows) => {
  const dx = (width - 36) * (columns - 1), dy = (height - 36) * (rows - 1);
  const start = withCells(createDrawing({ pages: [{ width: width + dx, height: height + dy, shapes: [{ x: 72 + dx, y: 72 + dy, width: 72, height: 72 }] }] }), {
    PaperKind, PrintPageOrientation, PageLeftMargin: 0.25, PageRightMargin: 0.25, PageTopMargin: 0.25, PageBottomMargin: 0.25,
  });
  expect(growPage(start, undefined, 0).ops).toEqual([]);
  const sized = autoSizePage(start, undefined, 0), shrunk = done(start, sized);
  expect(sized.by[0]).toBeCloseTo(-dx);
  expect(sized.by[1]).toBeCloseTo(-dy);
  for (const drawing of [shrunk, await read(await write(shrunk)), await read(await write(shrunk, 'vdx'))]) {
    expect(paper(drawing).width).toBeCloseTo(width);
    expect(paper(drawing).height).toBeCloseTo(height);
    expect(frame(drawing)).toMatchObject({ x: expect.closeTo(72), y: expect.closeTo(72) });
    expect(autoSizePage(drawing, undefined, 0).ops).toEqual([]);
    const moved = done(drawing, moveShapes(drawing, selectShapes(at(0)), [dx, dy])), grown = done(moved, growPage(moved, undefined, 0));
    expect(paper(grown).width).toBeCloseTo(width + dx);
    expect(paper(grown).height).toBeCloseTo(height + dy);
    expect(frame(grown)).toMatchObject({ x: expect.closeTo(72 + dx), y: expect.closeTo(72 + dy) });
  }
});

test('shrinks on all sides without losing locks, glue or the positions of off-page guides', () => {
  const initial = createDrawing({ pages: [{ width: 3 * 612, height: 3 * 792, shapes: [
    { x: 672, y: 872, width: 100, height: 80 }, { x: 872, y: 972, width: 100, height: 80 },
  ] }] });
  const [a, b] = initial.pages[0]!.shapes;
  const linked = done(initial, connectShapes(initial, page, { shape: a!.id }, { shape: b!.id }));
  const locked = done(linked, lockShapes(linked, selectShapes(at(0)), ['move'], true));
  const start = done(locked, addGuide(locked, page, 'horizontal', [650, -120]));
  const edit = autoSizePage(start, undefined, 0), after = done(start, edit);
  expect(edit.by).toEqual([-612, -792]);
  expect(paper(after)).toMatchObject({ width: 612, height: 792 });
  expect(frame(after, 1)).toMatchObject({ x: expect.closeTo(60), y: expect.closeTo(80) });
  expect(frame(after, 2)).toMatchObject({ x: expect.closeTo(260), y: expect.closeTo(180) });
  expect(holdOf(viewAt(after, at(3))!, 'Begin')?.shape).toBe(a!.id);
  expect(holdOf(viewAt(after, at(3))!, 'End')?.shape).toBe(b!.id);
  expect(guidesIn(after, page)[0]!.at).toEqual([expect.closeTo(38), expect.closeTo(-912)]);
  expect(growPage(after, undefined, 0).ops).toEqual([]);
});

test('keeps protected dimensions and their shapes in place while shrinking the free axis', () => {
  const initial = createDrawing({ pages: [{ width: 1224, height: 1584, shapes: [{ x: 630, y: 830, width: 36, height: 36 }] }] });
  const start = withCells(initial, { PageHeight: [22, 'GUARD(22IN)'] });
  const edit = autoSizePage(start, undefined, 0), after = done(start, edit);
  expect(edit.by).toEqual([-612, 0]);
  expect(paper(after)).toMatchObject({ width: 612, height: 1584 });
  expect(frame(after)).toMatchObject({ x: expect.closeTo(18), y: expect.closeTo(830) });
  expect(autoSizePage(after, undefined, 0).ops).toEqual([]);
});

test('an explicit sheet size works for custom and empty pages and invalid dimensions are ignored', () => {
  const start = createDrawing({ pages: [{ width: 500, height: 900 }] });
  expect(paper(done(start, autoSizePage(start, undefined, 0, [250, 300])))).toMatchObject({ width: expect.closeTo(250), height: expect.closeTo(300) });
  for (const n of [Infinity, NaN, 0, -1]) expect(autoSizePage(start, undefined, 0, [n, 300]).ops).toEqual([]);
});
