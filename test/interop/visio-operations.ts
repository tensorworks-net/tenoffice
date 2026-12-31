// Geometry from Visio 16 Selection operations, in inches from the bottom
// left. Neither the order of the results nor a path's direction matters.
import assert from 'node:assert/strict';
import { applyAll } from '../../src/core/document/op.ts';
import { distanceTo, flatten, outlineBounds, type Point } from '../../src/core/drawing/geometry/path.ts';
import { transformPath } from '../../src/core/drawing/geometry/transform.ts';
import { multiply, type PathData } from '../../src/core/paint/scene.ts';
import { mergeShapes, selectShapes, settled, type Merging } from '../../src/visio/edit/index.ts';
import { read, write } from '../../src/visio/files.ts';
import { outlinesOf } from '../../src/visio/resolve/geometry.ts';
import { matrixOnPage, sizeOf, type PageSize } from '../../src/visio/resolve/pages.ts';
import { pageSheets, type SheetView } from '../../src/visio/resolve/sheets.ts';

type Cases = { outlines: Record<Merging, Record<string, string[]>> };
interface Outline { path: PathData; filled: boolean }

function contours(view: SheetView, page: PageSize): Outline[] {
  const { scale, height } = page;
  const transform = multiply([1 / scale, 0, 0, -1 / scale, 0, height / scale], matrixOnPage(view, page));
  return [...outlinesOf(view, scale).map(({ path, filled }) => ({ filled, path: transformPath(path, transform) })),
    ...view.shapes.flatMap((one) => contours(one, page))];
}

// The measurements are rounded to .001 inch. For arcs the third point is
// on the arc, which a file can express as several cubic curves or a spline.
const near = 0.0015;
function matches({ path, filled }: Outline, expected: string): boolean {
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

function same<T>(actual: T[], expected: string[], equal: (one: T, other: string) => boolean): boolean {
  const left = actual.slice();
  for (const wanted of expected) {
    const at = left.findIndex((one) => equal(one, wanted));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return !left.length;
}

export async function checkOperations(bytes: Uint8Array, { outlines }: Cases): Promise<void> {
  const original = await read(bytes);
  let operations = 0;
  for (const how of ['union', 'combine', 'intersect', 'subtract', 'join'] as const) {
    let made = original;
    const ids = original.pages.map(({ shapes }, i) => {
      const selection = selectShapes(...shapes.map((_, j) => ['pages', i, 'shapes', j]));
      const change = mergeShapes(made, selection, how);
      assert.ok(!change.tooMuch, how);
      made = applyAll(made, settled(made, change).ops);
      return change.ids;
    });
    for (const drawing of [made, await read(await write(made)), await read(await write(made, 'vdx'))]) {
      for (const [i, page] of drawing.pages.entries()) {
        const expected = outlines[how][page.name]!, sheets = pageSheets(drawing, page), size = sizeOf(drawing, page);
        const actual = ids[i]!.map((id) => contours(sheets.get(id)!, size));
        assert.ok(same(actual, expected, (paths, shape) => same(paths, shape.split(' + '), matches)), `${how} ${page.name}`);
        operations++;
      }
    }
  }
  assert.equal(operations, 125 * 3);
  console.log({ operations });
}
