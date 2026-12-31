// Pointer motion over a large drawing, selection of all shapes, and repainting many parallel connectors.
// Run with node tools/bench/visio.ts [shape count]. Times are median milliseconds per operation after warming up.
import { applyAll } from '../../src/core/document/op.ts';
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
import { richText } from '../../src/core/text/text.ts';
import { setCell } from '../../src/visio/edit/cells.ts';
import { makeContainer } from '../../src/visio/edit/containers.ts';
import { pickedIn, selectShapes } from '../../src/visio/edit/context.ts';
import { settled } from '../../src/visio/edit/settle.ts';
import { placeOf } from '../../src/visio/formula/parse.ts';
import { holdableAt } from '../../src/visio/input/places.ts';
import { hitTest, paintPage } from '../../src/visio/layout/index.ts';
import type { VisioDocument } from '../../src/visio/model.ts';
import { jumpsOn } from '../../src/visio/layout/jumps.ts';
import { sizeOf } from '../../src/visio/resolve/pages.ts';
import { membersOf } from '../../src/visio/resolve/relations.ts';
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

let working = boxes, x = 0;
bench('Move one box and repaint', () => {
  const change = setCell(working, undefined, [...page, 'shapes', 0], 'PinX', ++x);
  working = applyAll(working, settled(working, change).ops);
  return paintPage(working, working.pages[0]!, env).length;
});

// A page option can change one shape without moving all those whose size depends on the same
// page. Each shape comes from one master in a library of otherwise unrelated masters.
const masters = Array.from({ length: 100 }, (_, i) => ({
  id: String(i), name: 'Item ' + i, sheet: { cells: {}, sections: {} },
  shapes: [shapeOf('5', { Width: [2, 'ThePage!PageWidth/4'], Height: [1, 'Width/2'], HideText: [0, 'LockTextEdit'] })],
}));
let options: VisioDocument = drawingOf(Array.from({ length: count }, (_, i) =>
  shapeOf(String(i + 1), { PinX: [1, 'Width/2'], PinY: [0.5, 'Height/2'] }, { master: String(i % masters.length) })), { masters });
let toggle = 0;
function switchOption(path: (string | number)[]): number {
  const { ops } = settled(options, { selection: undefined, ops: [{ path, set: { value: ++toggle % 2 } }] });
  options = applyAll(options, ops);
  return ops.length;
}
bench('Change unrelated page option', () => switchOption([...page, 'sheet', 'cells', 'PrintGrid']));
bench('Toggle text in one master', () => switchOption(['masters', 0, 'shapes', 0, 'cells', 'LockTextEdit']));

const rows = Object.fromEntries(Array.from({ length: count }, (_, i) => [i, { name: 'Port' + i, cells: { X: { value: i } } }]));
const ports = drawingOf([shapeOf('1', {}, { sections: { Connection: { rows } } })]);
const device = pageSheets(ports, ports.pages[0]!).get('1')!;
const names = Array.from({ length: count }, (_, i) => placeOf('X', 'Connection', 'Port' + i));
bench('Find named connection rows', () => names.reduce((sum, name) => sum + Number(device.find(name)?.cell.value), 0));

const children = Array.from({ length: count }, (_, i) => shapeOf(String(i + 2), { Relationships: [0, 'SUM(DEPENDSON(4,Sheet.1!SheetRef()))'] }));
const order = children.map(({ id }) => 'Sheet.' + id + '!SheetRef()').reverse().join(',');
bench('Order container members', () => {
  const drawing = drawingOf([shapeOf('1', { Relationships: [0, 'SUM(DEPENDSON(1,' + order + '))'] }), ...children]);
  return Number(membersOf(pageSheets(drawing, drawing.pages[0]!).get('1')!)[0]?.id);
});

const members = Array.from({ length: count }, (_, i) => shapeOf(String(i + 3), {
  Relationships: [0, 'SUM(DEPENDSON(4,Sheet.1!SheetRef(),Sheet.2!SheetRef()))'], Height: [0, 'CONTAINERSHEETREF(1)!Width'],
}));
bench('Look up frontmost containers', () => {
  const drawing = drawingOf([shapeOf('1', { Width: 2 }), shapeOf('2', { Width: 3 }), ...members]);
  return pageSheets(drawing, drawing.pages[0]!, true).shapes.slice(2).reduce((sum, one) => sum + one.number('Height'), 0);
});

const sample = drawingOf([shapeOf('1')]);
let book: VisioDocument = { ...sample, pages: Array.from({ length: count }, (_, i) => ({ ...sample.pages[0]!, id: String(i + 1) })) };
bench('Edit the last of many pages', () => {
  const edit = setCell(book, undefined, ['pages', count - 1, 'shapes', 0], 'PinX', ++x);
  book = applyAll(book, settled(book, edit).ops);
  return book.pages.length;
});
bench('Put all shapes in a list', () => makeContainer(boxes, all, { list: true }).ops.length);
