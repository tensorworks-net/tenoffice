import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SheetDrawing } from '../model.ts';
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
