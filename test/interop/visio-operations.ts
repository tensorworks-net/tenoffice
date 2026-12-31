// Geometry from Visio 16 Selection operations, in inches from the bottom
// left. Neither the order of the results nor a path's direction matters.
import assert from 'node:assert/strict';
import { applyAll } from '../../src/core/document/op.ts';
import { distanceTo, flatten, outlineBounds, type Point } from '../../src/core/drawing/geometry/path.ts';
import { transformPath } from '../../src/core/drawing/geometry/transform.ts';
import { multiply, type PathData } from '../../src/core/paint/scene.ts';
import { insertShapes, mergeShapes, offsetShapes, selectShapes, settled, type Merging, type NewLine, type NewShape } from '../../src/visio/edit/index.ts';
import { blankDrawing } from '../../src/visio/blank.ts';
import { read, write } from '../../src/visio/files.ts';
import { outlinesOf } from '../../src/visio/resolve/geometry.ts';
import { matrixOnPage, sizeOf, type PageSize } from '../../src/visio/resolve/pages.ts';
import { pageSheets, type SheetView } from '../../src/visio/resolve/sheets.ts';

type Operation = Merging | 'offset';
type Cases = { outlines: Record<Operation, Record<string, string[]>>; offsetCurves: Record<string, Point[]> };
interface Outline { path: PathData; filled: boolean }

export function contours(view: SheetView, page: PageSize): Outline[] {
  const { scale, height } = page;
  const transform = multiply([1 / scale, 0, 0, -1 / scale, 0, height / scale], matrixOnPage(view, page));
  return [...outlinesOf(view, scale).map(({ path, filled }) => ({ filled, path: transformPath(path, transform) })),
    ...view.shapes.flatMap((one) => contours(one, page))];
}

// The measurements are rounded to .001 inch. For arcs the third point is
// on the arc, which a file can express as several cubic curves or a spline.
const near = 0.0015;
export function matches({ path, filled }: Outline, expected: string): boolean {
  if (filled !== expected.startsWith('area ')) return false;
  const geometry = expected.slice(5);
  if (geometry.startsWith('ellipse ')) {
    const { x, y, width, height } = outlineBounds(path);
    return path.some(([kind]) => kind === 'C') && [x, y, x + width, y + height].every((v, i) => Math.abs(v - Number(geometry.split(' ')[i + 1])) < near);
  }
  const lines = flatten(path, 0.0001);
  const pair = (text: string): Point => {
    const [x, y] = text.split(',').map(Number);
    return [x!, y!];
  };
  const segments = geometry.split(' | ').map((part) => {
    const [from, to, , through] = part.split(' '), a = pair(from!), b = pair(to!);
    return { a, b, through: through && pair(through) };
  });
  if (!segments.every(({ a, b, through }) => distanceTo(lines, a) < near && distanceTo(lines, b) < near
    && distanceTo(lines, through || [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]) < near)) return false;
  if (segments.some(({ through }) => through)) return true;
  const straight = segments.map(({ a, b }) => ({ closed: false, points: [a, b] }));
  return lines.every(({ points }) => points.every((pt) => distanceTo(straight, pt) < near));
}

export function same<T>(actual: T[], expected: string[], equal: (one: T, other: string) => boolean): boolean {
  const left = actual.slice();
  for (const wanted of expected) {
    const at = left.findIndex((one) => equal(one, wanted));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return !left.length;
}

// What Visio makes with this operation, less what we leave out on purpose: it draws lines beside hidden geometry too.
export function wanted({ outlines, offsetCurves }: Cases, how: Operation, name: string): { shapes: string[]; curves?: Point[] } {
  const shapes = outlines[how][name] ?? [];
  if (how !== 'offset') return { shapes };
  const curves = offsetCurves[name];
  return { shapes: name === 'hidden' ? shapes.filter((shape) => !/^area (0\.750|1\.250),/.test(shape)) : shapes, ...(curves && { curves }) };
}

export async function checkOperations(bytes: Uint8Array, cases: Cases): Promise<void> {
  const original = await read(bytes);
  let operations = 0;
  for (const how of ['union', 'combine', 'intersect', 'subtract', 'join', 'fragment', 'trim', 'offset'] as const) {
    let made = original;
    const ids = original.pages.map(({ shapes }, i) => {
      const selection = selectShapes(...shapes.map((_, j) => ['pages', i, 'shapes', j]));
      const change = how === 'offset' ? offsetShapes(made, selection, 18) : mergeShapes(made, selection, how);
      assert.ok(!change.tooMuch, how);
      made = applyAll(made, settled(made, change).ops);
      // Nothing was to be cut, or the shapes stay beside the new ones.
      return change.ids.length && how !== 'offset' ? change.ids : how !== 'trim' && how !== 'offset' ? [] : made.pages[i]!.shapes.map(({ id }) => id);
    });
    for (const drawing of [made, await read(await write(made)), await read(await write(made, 'vdx'))]) {
      for (const [i, page] of drawing.pages.entries()) {
        const { shapes, curves } = wanted(cases, how, page.name), sheets = pageSheets(drawing, page), size = sizeOf(drawing, page);
        const actual = ids[i]!.map((id) => contours(sheets.get(id)!, size)).filter(({ length }) => length), what = `${how} ${page.name}`;
        if (curves) {
          // Hundreds of straight pieces in Visio. These are some of their corners.
          const lines = actual.flatMap((paths) => paths.flatMap(({ path }) => flatten(path, 0.0001)));
          assert.deepEqual([actual.length, curves.filter((corner) => distanceTo(lines, corner) >= near)], [3 * original.pages[i]!.shapes.length, []], what);
        } else assert.ok(same(actual, shapes, (paths, shape) => same(paths, shape.split(' + '), matches)), what);
        operations++;
      }
    }
  }
  assert.equal(operations, 200 * 3);
  console.log({ operations });
}

export interface ThinCases {
  readonly overlap: readonly (readonly [width: number, height: number, by: number, fragment: number, trim: number])[];
  readonly tangent: readonly (readonly [a: number, b: number, up: number, fragment: number, trim: number])[];
}

// How many pieces there are where outlines nearly touch: Visio makes none that are narrower than a ten thousandth of the
// smaller side of the smallest shape.
export function checkThinPieces({ overlap, tangent }: ThinCases): number {
  const count = (shapes: readonly (NewShape | NewLine)[]): number[] => {
    const drawing = blankDrawing(), drawn = applyAll(drawing, settled(drawing, insertShapes(drawing, ['pages', 0], shapes)).ops), all = selectShapes(...shapes.map((_, i) => ['pages', 0, 'shapes', i]));
    return (['fragment', 'trim'] as const).map((how) => mergeShapes(drawn, all, how).ids.length);
  };
  const box = (x: number, width: number, height: number): NewShape => ({ x: x * 72, y: 72, width: width * 72, height: height * 72 });
  for (const [w, h, by, ...expected] of overlap) assert.deepEqual(count([box(1, w, h), box(1 + w - by, w, h)]), expected, `overlap ${w} ${h} ${by}`);
  for (const [a, b, up, fragment, trim] of tangent) {
    const middle = (1 + b - up) * 72;
    // The narrowest: Visio does not cut the ellipse at all, and we leave out only what is that narrow.
    const expected = up < b * 0.01 ? [fragment + 1, trim - 1] : [fragment, trim];
    assert.deepEqual(count([box(1, 2 * a, 2 * b), { ...box(1, 2 * a, 2 * b), outline: 'ellipse' }, { from: [36, middle], to: [(1.5 + 2 * a) * 72, middle] }]), expected, `tangent ${a} ${b} ${up}`);
  }
  return overlap.length + tangent.length;
}
