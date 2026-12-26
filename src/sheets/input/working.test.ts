import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SheetDrawing, Workbook } from '../model.ts';
import { protectSheet } from '../edit/page.ts';
import { select } from '../edit/selection.ts';
import { sit } from './testing.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const control = (id: string, settings: string, x: number, y: number, width: number, height: number): SheetDrawing => ({
  anchor: { x, y, width, height }, control: `<x14:formControlPr ${settings}/>`, drawing: { type: 'shape', id, name: id, geometry: { preset: 'rect' } },
});
const DRAWINGS = [
  control('box', 'objectType="CheckBox" fmlaLink="$D$1"', 200, 0, 60, 20),
  control('spin', 'objectType="Spin" min="0" max="100" inc="5" val="10" fmlaLink="$D$2"', 200, 30, 20, 40),
  control('bar', 'objectType="Scroll" min="0" max="100" inc="1" page="10" val="0" fmlaLink="$D$3"', 200, 80, 12, 124),
  control('list', 'objectType="Drop" fmlaRange="$A$1:$A$3" fmlaLink="$D$4"', 200, 210, 60, 15),
];
const start = () => {
  const me = sit({ cells: { A1: 'one', A2: 'two', A3: 'three', D2: 10, D3: 0, E2: '=D2*2' }, drawings: DRAWINGS }, 'B2'), { cells } = me.view().window;
  return { ...me, at: (x: number, y: number): readonly [number, number] => [cells.x + x, cells.y + y] };
};

test('a click on a box ticks it, for its cell too, and that is one step', () => {
  const me = start(), { document } = me.editor;
  me.drag([me.at(230, 10)]);
  expect([me.value('D1'), me.selected()]).toEqual([true, 'B2 B2']);
  expect(me.editor.document.sheets[0]!.drawings![0]!.control).toContain('checked="Checked"');
  me.editor.undo();
  expect(me.editor.document).toEqual(document);
});

test('an arrow that is held goes on until it is let go of, as long as the pointer is on it', () => {
  const me = start();
  let steps = 0;
  me.drag([me.at(210, 35), me.at(210, 36), me.at(300, 35)], { step: () => {
    vi.advanceTimersByTime([400 + 60, 60, 600, 600][steps++]!);
  } });
  expect([me.value('D2'), steps]).toEqual([30, 4]); // at once, after a moment, and twice more
});

test('a thumb is pulled along, and the cell has it once that is let go of; Escape puts it back', () => {
  const me = start(), seen: unknown[] = [];
  me.drag([me.at(206, 94), me.at(206, 130), me.at(206, 400)], { step: () => { seen.push([me.input.shown.document.sheets[0]!.grid.cell(2, 3)?.value, me.value('D3')]); } });
  expect(seen).toEqual([[0, 0], [expect.any(Number), 0], [100, 0], [100, 100]]);
  let step = 0;
  me.drag([me.at(206, 190), me.at(206, 130)], { step: () => { if (step++ === 1) me.press({ does: 'escape' }); } });
  expect([me.value('D3'), me.writing.trying]).toEqual([100, undefined]);
});

test('Ctrl takes the control itself, as any drawing, and then a click does no more than that', async () => {
  const me = start();
  await me.writing.load();
  me.drag([me.at(230, 10)], { ctrlKey: true });
  me.drag([me.at(230, 10)]);
  expect([me.value('D1'), me.editor.selection]).toMatchObject([undefined, { drawings: [{ path: ['sheets', 0, 'drawings', 0, 'drawing'] }] }]);
});

test('nothing happens if the cell is protected, and what was being written is in its cell before', () => {
  const me = start();
  me.type('7');
  me.drag([me.at(230, 10)]);
  expect([me.value('B2'), me.value('D1')]).toEqual([7, true]);
  me.editor.apply(protectSheet(me.editor.document, select(0, 'A1'), []).ops);
  me.drag([me.at(230, 10)]);
  expect(me.value('D1')).toBe(true);
});

test('the list of a drop-down is for the application to show', () => {
  const asked: unknown[] = [], me = sit({ cells: {}, drawings: [DRAWINGS[3]!] }, 'B2', { hit: (hit) => { asked.push(hit); return true; } }), { cells } = me.view().window;
  me.drag([[cells.x + 230, cells.y + 215]]);
  expect(asked).toMatchObject([{ type: 'drawing', press: { on: 'control', opens: true } }]);
});

// ---- slicers ----

const table = { id: '7', name: 'Cities', range: 'A1:B5', columns: [{ name: 'City' }, { name: 'Days' }] };
const slicer: SheetDrawing = {
  anchor: { x: 200, y: 0, width: 140, height: 200 }, drawing: { type: 'object', id: 'slicer', name: 'City' },
  slicer: { caption: 'City', items: { from: 'table', table: '7', column: 0 } },
};
const OSLO = [240, 35] as const, ROME = [240, 55] as const, TURIN = [240, 75] as const;
const sliced = async (more: Parameters<typeof sit>[2] = {}) => {
  const me = sit({ cells: { A1: 'City', A2: 'Rome', A3: 'Oslo', A4: 'Turin', A5: 'Rome', B2: 1 }, tables: [table], drawings: [slicer] }, 'A8', more), { cells } = me.view().window;
  await me.writing.prepare(me.editor.document);
  const rowsIn = ({ sheets }: Workbook): string => [1, 2, 3, 4].filter((row) => !sheets[0]!.grid.row(row)?.hidden).map((row) => row + 1).join(' ');
  return {
    ...me, at: ([x, y]: readonly [number, number]): readonly [number, number] => [cells.x + x, cells.y + y],
    rows: () => rowsIn(me.editor.document), shown: () => rowsIn(me.input.shown.document),
  };
};

test('a click on a button of a slicer filters by it, with Ctrl by one more, and each is one step', async () => {
  const me = await sliced(), { document } = me.editor;
  me.drag([me.at(OSLO)]);
  expect([me.rows(), me.selected()]).toEqual(['3', 'A8 A8']);
  me.drag([me.at(TURIN)], { ctrlKey: true });
  expect(me.rows()).toBe('3 4');
  me.drag([me.at(ROME)], { shiftKey: true });
  expect(me.rows()).toBe('2 3 5');
  me.drag([me.at([328, 10])]);
  expect(me.rows()).toBe('2 3 4 5');
  for (let i = 0; i < 4; i++) me.editor.undo();
  expect(me.editor.document).toEqual(document);
});

test('dragging from one button to another chooses all between them, to be seen before it is done', async () => {
  const me = await sliced(), seen: string[] = [];
  me.drag([me.at(TURIN), me.at(ROME), me.at([240, 56]), me.at([0, 0])], { step: () => { seen.push(`${me.shown()} (${me.rows()})`); } });
  expect(seen).toEqual(['4 (2 3 4 5)', '2 4 5 (2 3 4 5)', '2 4 5 (2 3 4 5)', '2 4 5 (2 3 4 5)', '2 4 5 (2 4 5)']);
  me.editor.undo();
  expect(me.rows()).toBe('2 3 4 5');
});

test('a slicer is taken by its caption, still works then, and says why it does not', async () => {
  const problems: string[] = [], me = await sliced({ refused: (why) => { problems.push(why); } });
  me.drag([me.at([240, 10])]);
  expect(me.editor.selection).toMatchObject({ drawings: [{ path: ['sheets', 0, 'drawings', 0, 'drawing'] }] });
  me.drag([me.at(OSLO)]);
  expect(me.rows()).toBe('3');
  me.press({ does: 'delete', back: false });
  expect([me.editor.document.sheets[0]!.drawings ?? [], me.rows()]).toEqual([[], '3']); // the table stays as it is
  me.editor.undo();
  me.editor.apply(protectSheet(me.editor.document, select(0, 'A1'), []).ops);
  me.drag([me.at(ROME)]);
  expect([me.rows(), problems]).toEqual(['3', ['protected']]);
});
