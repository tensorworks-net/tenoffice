// Pointer motion over a large drawing, selection of all shapes, and repainting many parallel connectors.
// Run with node tools/bench/visio.ts [shape count]. Times are median milliseconds per operation after warming up.
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
import { richText } from '../../src/core/text/text.ts';
import { pickedIn, selectShapes } from '../../src/visio/edit/context.ts';
import { holdableAt } from '../../src/visio/input/places.ts';
import { hitTest, paintPage } from '../../src/visio/layout/index.ts';
import { jumpsOn } from '../../src/visio/layout/jumps.ts';
import { sizeOf } from '../../src/visio/resolve/pages.ts';
import { pageSheets } from '../../src/visio/resolve/sheets.ts';
import { drawingOf, rowsOf, shapeOf } from '../../src/visio/testing.ts';

const count = Number(process.argv[2] ?? 1000), env = { fonts: fixedFonts() }, page = ['pages', 0];
const box = rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 1, Y: 0 }], ['LineTo', { X: 1, Y: 0.5 }],
  ['LineTo', { X: 0, Y: 0.5 }], ['LineTo', { X: 0, Y: 0 }]);
const across = rowsOf(['MoveTo', { X: 0, Y: 0 }], ['LineTo', { X: 10, Y: 0 }]);
const boxes = drawingOf(Array.from({ length: count }, (_, i) =>
  shapeOf(String(i + 1), { PinX: i % 10, PinY: Math.floor(i / 10), Width: 1, Height: 0.5 },
    { sections: { Geometry1: box }, text: richText('Sample') })));
const lines = drawingOf(Array.from({ length: count }, (_, i) =>
  shapeOf(String(i + 1), { PinX: 0, PinY: i / 10, Width: 10, Height: 0, ObjType: 2 }, { sections: { Geometry1: across } })));
const all = selectShapes(...boxes.pages[0]!.shapes.map((_, i) => [...page, 'shapes', i]));
function bench(name: string, work: () => number, repeat = 1): void {
  const results: number[] = [];
  let checksum = 0;
  for (let i = 0; i < 9; i++) {
    const start = performance.now();
    for (let j = 0; j < repeat; j++) checksum += work();
    results.push((performance.now() - start) / repeat);
  }
  console.log(name, results.sort((a, b) => a - b)[4]!.toFixed(4), 'ms', checksum);
}

console.log(count, 'shapes');
bench('Paint unchanged', () => paintPage(boxes, boxes.pages[0]!, env).length, 5);
bench('Pointer over whitespace', () => hitTest(boxes, page, -10, 100, env) ? 1 : 0, 5);
bench('Pointer over back shape', () => Number(hitTest(boxes, page, 36, 594, env)?.shape ?? 0), 5);
bench('Find a glue target', () => Number(holdableAt(boxes, page, [36, 594], 3)?.view.id ?? 0), 5);
bench('Select all', () => pickedIn(boxes, all).length);
const sheet = pageSheets(lines, lines.pages[0]!), size = sizeOf(lines, lines.pages[0]!);
bench('Find jumps', () => jumpsOn(sheet, size, new Set()).size);
