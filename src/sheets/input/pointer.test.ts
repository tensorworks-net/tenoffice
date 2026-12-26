import { expect, test } from 'vitest';
import type { Command } from '../../core/text/edit/input/index.ts';
import { PIXEL } from '../layout/sizes.ts';
import type { Workbook } from '../model.ts';
import { sheetCommands } from './commands.ts';
import type { WorkbookSelection } from './selection.ts';
import { SheetState } from './state.ts';
import { sit } from './testing.ts';

type At = ReturnType<typeof sit>;
const sizeOf = (at: At, column: number): number => Math.round(at.view().window.geometry.columns.size(column) / PIXEL);
const edgeOf = (at: At, column: number): readonly [number, number] => { const { cells, geometry } = at.view().window; return [cells.x + geometry.columns.end(column), 5]; };

test('a column is sized by its edge, and seen so while it is dragged', () => {
  const at = sit(), before = sizeOf(at, 1), [x, y] = edgeOf(at, 1);
  const seen: number[] = [];
  at.drag([[x, y], [x + 12 * PIXEL, y], [x + 20 * PIXEL, y]], { step: () => {
    const [shown] = at.input.shown.document.sheets, info = shown!.grid.column(1);
    seen.push(info?.width ?? 0);
  } });
  expect(sizeOf(at, 1)).toBe(before + 20);
  expect(seen[1]).toBeGreaterThan(0);
  expect(seen[2]).toBeGreaterThan(seen[1]!);
  expect(at.selected()).toBe('A1 A1');
  at.editor.undo(); // one step
  expect([sizeOf(at, 1), at.editor.canUndo]).toEqual([before, false]);
});

test('columns that are selected as a whole get their size together, and a double click fits them', () => {
  const at = sit({ cells: { A1: 'a', B1: 'a rather long text that does not fit' } }, 'A:B'), [x, y] = edgeOf(at, 0);
  at.drag([[x, y], [x + 30 * PIXEL, y]]);
  expect(sizeOf(at, 0)).toBe(sizeOf(at, 1));
  at.drag([edgeOf(at, 0)], { clicks: 2 });
  expect(sizeOf(at, 1)).toBeGreaterThan(sizeOf(at, 0) * 3);
});

test('dragged to nothing a column is hidden, and rows are sized in points', () => {
  const at = sit(), [x, y] = edgeOf(at, 1);
  at.drag([[x, y], [x - 200, y]]);
  expect(at.editor.document.sheets[0]!.grid.column(1)?.hidden).toBe(true);
  const { cells, geometry } = at.view().window, edge = cells.y + geometry.rows.end(2);
  at.drag([[5, edge], [5, edge + 15]]);
  expect(at.editor.document.sheets[0]!.grid.row(2)?.height).toBeCloseTo(geometry.rows.size(2) + 15, 0);
});

test('a click on the edge of a heading sizes nothing', () => {
  const at = sit();
  at.drag([edgeOf(at, 1)]);
  expect(at.editor.canUndo).toBe(false);
});

test('beyond the edge of the window the next cell is reached, which is then to be seen', () => {
  const at = sit(), { cells } = at.view().window, last = at.view().window.panes.at(-1)!.cells;
  at.drag(['B2', [cells.x + 100, cells.y + cells.height + 40]]);
  const { row } = at.input.cell!;
  expect([row > last.bottom - 1, at.selected().startsWith('B2:')]).toEqual([true, true]);
  at.drag(['B2', [cells.x + 100, 3]]); // over the headings, which are not meant
  expect(at.selected()).toBe('B1:B2 B2');
});

test('headings are selected from one to another, also if the pointer strays into the cells', () => {
  const at = sit(), { cells } = at.view().window;
  at.drag([[at.middle('B1')[0], 5], [at.middle('D1')[0], cells.y + 50]]);
  expect(at.selected()).toBe('B:D B1');
});

test('the pointer looks like what it would do', () => {
  const at = sit({ cells: { A1: 1 } }, 'A1:A2'), look = ([clientX, clientY]: readonly [number, number]): string | undefined => at.input.cursor({ clientX, clientY } as MouseEvent);
  expect([look(at.middle('C3')), look(edgeOf(at, 1)), look([at.middle('B1')[0], 5]), look(at.handle('A1:A2')), look(at.edge('A1:A2'))])
    .toEqual(['cell', 'col-resize', 'default', 'crosshair', 'move']);
});

test('a click before the pointer is loaded is done once it is', async () => {
  const { editor, view, middle } = sit(), late: Command<Workbook, WorkbookSelection>[] = [];
  const options = { editor, view, pointAt: ({ clientX, clientY }: MouseEvent) => [clientX, clientY] as const }, state = new SheetState(options);
  const commands = sheetCommands(options, state, undefined, (command) => { late.push(command); }), [clientX, clientY] = middle('C3');
  const down = { clientX, clientY } as MouseEvent, { document, selection } = editor;
  expect(commands.point!(document, selection, { event: down, down, phase: 'down', clicks: 1, before: selection })).toBeUndefined();
  await state.begin();
  expect(late.map((command) => command(document, selection!)?.selection)).toMatchObject([{ ranges: 'C3', active: 'C3' }]);
});
