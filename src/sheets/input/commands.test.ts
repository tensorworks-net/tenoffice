import { expect, test, vi } from 'vitest';
import type { Clipboard, Commands, Pointer, Press } from '../../core/text/edit/input/index.ts';
import { insertLines } from '../edit/structure.ts';
import { editWorkbook } from '../edit/index.ts';
import { select, type SheetCommand, type SheetSelection } from '../edit/selection.ts';
import { cellRect } from '../layout/geometry.ts';
import { fillHandleRect } from '../layout/hit.ts';
import { visibleParts, windowOf } from '../layout/panes.ts';
import { environment, type SheetInput, workbookOf } from '../layout/testing.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import { parseCell, parseRange } from '../refs.ts';
import { sheetCommands, SheetState } from './commands.ts';
import type { WorkbookSelection } from './selection.ts';

// Somebody at a sheet: each call does what a key or the button would, and what comes of it is kept.
function sit(sheet: SheetInput = {}, at = 'A1') {
  const start = workbookOf(sheet), editor = editWorkbook<WorkbookSelection>(start);
  editor.selection = select(0, at);
  const view = () => ({ window: windowOf(editor.document, 0, { row: 0, column: 0 }, { width: 600, height: 300 }, environment), environment });
  const options = { editor, view, pointAt: ({ clientX, clientY }: MouseEvent) => [clientX, clientY] as const, scale: () => 1 }, writing = new SheetState(options);
  const commands = sheetCommands(options, writing) as Required<Commands<Workbook, WorkbookSelection>>;
  const done = (edit: ReturnType<typeof commands.press>): boolean => {
    if (edit) editor.apply(edit.ops, { selection: edit.selection });
    return edit !== undefined;
  };
  const middle = (name: string): readonly [number, number] => {
    const { window } = view(), { row, column } = parseCell(name)!, { x, y, width, height } = cellRect(window.geometry, row, column);
    return [window.cells.x + x + width / 2, window.cells.y + y + height / 2];
  };
  const cells = () => editor.selection as SheetSelection;
  const rectOf = (range: string) => visibleParts(view().window, parseRange(range)!)[0]!.rect;
  return {
    writing, editor, view,
    type: (text: string) => done(commands.type(editor.document, editor.selection!, { from: 0, to: 0, text, select: [0, 0] })),
    press: (press: Press) => done(commands.press(editor.document, editor.selection!, press)),
    enter: () => done(commands.input(editor.document, editor.selection!, { does: 'enter' })),
    // From one place to others, and let go of at the last. A place is a cell, or a point.
    drag(places: readonly (string | readonly [number, number])[], { clicks = 1, ...keys }: { readonly clicks?: number; readonly shiftKey?: boolean; readonly ctrlKey?: boolean } = {}) {
      const before = editor.selection, eventAt = (place: string | readonly [number, number]): MouseEvent => {
        const [clientX, clientY] = typeof place === 'string' ? middle(place) : place;
        return { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, clientX, clientY, ...keys } as MouseEvent;
      };
      const down = eventAt(places[0]!), tell = (place: string | readonly [number, number], phase: Pointer<WorkbookSelection>['phase']): void => {
        done(commands.point(editor.document, editor.selection!, { event: eventAt(place), phase, clicks, down, before }));
      };
      tell(places[0]!, 'down');
      for (const place of places.slice(1)) tell(place, 'drag');
      tell(places.at(-1)!, 'up');
    },
    handle: (range: string): readonly [number, number] => { const { x, y, width, height } = fillHandleRect(rectOf(range)); return [x + width / 2, y + height / 2]; },
    edge: (range: string, side: 'left' | 'right' = 'left'): readonly [number, number] => { const { x, y, width, height } = rectOf(range); return [side === 'left' ? x : x + width, y + height / 4]; }, // by the first row
    change: (command: (workbook: Workbook) => SheetCommand) => { // by somebody else
      const other = editWorkbook<WorkbookSelection>(start);
      other.merge(editor.changes(other.version));
      other.apply(command(other.document).ops);
      editor.merge(other.changes(editor.version));
    },
    focus: () => { commands.field(editor.document, editor.selection!); },
    copy: () => commands.copy(editor.document, editor.selection!)!,
    cut: () => { const clipboard = commands.copy(editor.document, editor.selection!)!; commands.input(editor.document, editor.selection!, { does: 'cut' }); return clipboard; },
    paste: async (clipboard: Clipboard) => { const command = await commands.paste(clipboard, []); done(command?.(editor.document, editor.selection!)); },
    value: (name: string) => { const { row, column } = parseCell(name)!, cell = editor.document.sheets[0]!.grid.cell(row, column); return cell?.formula === undefined ? cell?.value : `=${cell.formula}`; },
    selected: () => `${cells().ranges} ${cells().active}`,
  };
}

test('what is written is in the workbook after Enter, and not before', () => {
  const at = sit({ cells: { A1: 1 } });
  at.type('4');
  at.type('2');
  expect([at.writing.editing?.text, at.value('A1')]).toEqual(['42', 1]);
  at.enter();
  expect([at.writing.editing, at.value('A1'), at.selected()]).toEqual([undefined, 42, 'A2 A2']);
});

test('Escape gives it up, an arrow enters it, but within a text that was there an arrow moves the caret', () => {
  const at = sit({ cells: { A1: 'one' } });
  at.type('x');
  at.press({ does: 'escape' });
  expect([at.writing.editing, at.value('A1')]).toEqual([undefined, 'one']);
  at.type('two');
  at.press({ does: 'move', to: 'right', extend: false });
  expect([at.value('A1'), at.selected()]).toEqual(['two', 'B1 B1']);
  at.press({ does: 'move', to: 'left', extend: false });
  at.press({ does: 'edit' });
  expect(at.writing.editing).toMatchObject({ text: 'two', from: 3, to: 3 });
  expect(at.press({ does: 'move', to: 'left', extend: false })).toBe(false); // which is left to the field
});

test('a formula that cannot be read stays open, to be put right', () => {
  const at = sit();
  at.type('=1+*');
  at.enter();
  expect([at.writing.editing?.text, at.value('A1'), at.selected()]).toEqual(['=1+*', undefined, 'A1 A1']);
});

test('entering what was there already goes on to the next cell', () => {
  const at = sit({ cells: { A1: 'one' } });
  at.press({ does: 'edit' });
  at.enter();
  expect([at.writing.editing, at.selected()]).toEqual([undefined, 'A2 A2']);
});

test('the pointer selects, and what was being written is entered', () => {
  const at = sit();
  at.type('5');
  at.drag(['B2', 'C4']);
  expect([at.value('A1'), at.selected()]).toEqual([5, 'B2:C4 B2']);
  at.drag(['E5'], { ctrlKey: true });
  expect(at.selected()).toBe('B2:C4 E5 E5');
  at.drag(['F6'], { shiftKey: true });
  expect(at.selected()).toBe('E5:F6 E5');
  at.drag(['A1'], { clicks: 2 });
  expect(at.writing.editing?.text).toBe('5');
});

test('the handle fills, once it is let go of', () => {
  const at = sit({ cells: { A1: 1, A2: 2 } }, 'A1:A2');
  at.drag([at.handle('A1:A2'), 'A3', 'A5']);
  expect(['A3', 'A4', 'A5', 'A6'].map(at.value)).toEqual([3, 4, 5, undefined]);
  expect(at.selected()).toBe('A1:A5 A1');
});

test('copied cells keep their formulas here, cut ones go, and those of others are text', async () => {
  const at = sit({ cells: { A1: 1, B1: { formula: 'A1*2' } } }, 'B1'), copied = at.copy();
  at.drag(['B2']);
  await at.paste(copied);
  expect(at.value('B2')).toBe('=A2*2');
  at.drag(['A1']);
  const cut = at.cut();
  at.drag(['D4']);
  await at.paste(cut);
  expect([at.value('A1'), at.value('D4'), at.value('B1')]).toEqual([undefined, 1, '=D4*2']);
  await at.paste({ 'text/plain': '7\t8\n9' });
  expect([at.value('D4'), at.value('E4'), at.value('D5')]).toEqual([7, 8, 9]);
});

test('and the edge takes the cells along', () => {
  const at = sit({ cells: { B2: 1, B3: 2 } }, 'B2:B3');
  at.drag([at.edge('B2:B3'), 'C4', 'D5']);
  expect(['B2', 'B3', 'D5', 'D6'].map(at.value)).toEqual([undefined, undefined, 1, 2]);
});

test('a click on the edge or the handle moves and fills nothing', () => {
  const at = sit({ cells: { A1: 1, B1: 2, C1: 3 } }, 'A1:C1');
  at.drag([at.edge('A1:C1', 'right')]);
  at.drag([at.handle('A1:C1')]);
  expect(['A1', 'B1', 'C1', 'D1', 'A2'].map(at.value)).toEqual([1, 2, 3, undefined, undefined]);
  expect(at.selected()).toBe('A1:C1 A1');
});

test('cells go as far as they are dragged, by whichever edge', () => {
  const at = sit({ cells: { A1: 1, B1: 2, C1: 3 } }, 'A1:C1');
  at.drag([at.edge('A1:C1', 'right'), 'D1']);
  expect(['A1', 'B1', 'C1', 'D1', 'E1'].map(at.value)).toEqual([undefined, 1, 2, 3, undefined]);
});

test('dragging the handle back empties cells, and back to where it was does nothing', () => {
  const at = sit({ cells: { A1: 1, B1: 2, C1: 3 } }, 'A1:C1'), handle = at.handle('A1:C1');
  at.drag([handle, 'E1', handle]);
  expect([['A1', 'B1', 'C1', 'D1'].map(at.value), at.selected()]).toEqual([[1, 2, 3, undefined], 'A1:C1 A1']);
  at.drag([handle, 'B1']);
  expect([['A1', 'B1', 'C1'].map(at.value), at.selected()]).toEqual([[1, 2, undefined], 'A1:B1 A1']);
});

test('what was cut goes from where it is by then', async () => {
  const at = sit({ cells: { A2: 'cut', A3: 'other' } }, 'A2'), cut = at.cut();
  at.change((workbook) => insertLines(workbook, select(0, 'A1'), 'rows'));
  at.drag(['C5']);
  await at.paste(cut);
  expect(['A3', 'A4', 'C5'].map(at.value)).toEqual([undefined, 'other', 'cut']);
});

test('a copy has the look for other programs as well', async () => {
  const at = sit({ cells: { A1: 1, B1: 2 } }, 'A1:B1');
  at.focus();
  await vi.waitFor(() => { expect(at.copy()['text/html']).toContain('<table'); });
  expect(at.copy()['text/plain']).toBe('1\t2\r\n');
});

// ---- drawings ----

const frame = (x: number, y: number, width: number, height: number) => ({ anchor: { x, y, width, height }, drawing: { type: 'shape', id: `${x}`, frame: { x, y, width, height }, fill: { type: 'solid', color: { rgb: 'FF0000' } } } }) as SheetDrawing;
async function sitWithDrawings() {
  const at = sit({ cells: { A1: 1, B2: 4 }, drawings: [frame(100, 50, 40, 30), frame(200, 50, 40, 30)] }, 'B2');
  await at.writing.load();
  const { window } = at.view(), pointAt = (x: number, y: number) => [window.cells.x + x, window.cells.y + y] as const;
  return { ...at, pointAt, drawings: () => at.editor.document.sheets[0]!.drawings!.map(({ anchor }) => anchor), chosen: () => at.editor.selection };
}
const drawn = (...indexes: number[]): WorkbookSelection => ({ drawings: indexes.map((index) => ({ path: ['sheets', 0, 'drawings', index, 'drawing'] })) });

test('a drawing is selected by a click and moved by dragging it, and a cell again by a click there', async () => {
  const { drag, pointAt, drawings, chosen, editor } = await sitWithDrawings();
  drag([pointAt(110, 60), pointAt(120, 65), pointAt(130, 70)]);
  expect(chosen()).toEqual(drawn(0));
  expect(drawings()).toMatchObject([{ x: 120, y: 60, width: 40, height: 30 }, { x: 200 }]);
  drag([pointAt(160, 90), pointAt(170, 95), pointAt(180, 100)]);  // by its corner, which lies over the cells
  expect(drawings()[0]).toMatchObject({ x: 120, y: 60, width: 60, height: 40 });
  editor.undo();
  editor.undo();
  expect(drawings()[0]).toMatchObject({ x: 100, y: 50, width: 40, height: 30 });
  drag(['A1']);
  expect(chosen()).toMatchObject({ active: 'A1' });
});

test('the keys go to the drawings and back to the cells that were selected', async () => {
  const { press, drawings, chosen } = await sitWithDrawings();
  press({ does: 'drawings' });
  press({ does: 'tab', back: false });
  expect(chosen()).toEqual(drawn(1));
  press({ does: 'move', to: 'down', extend: false });
  expect(drawings()[1]).toMatchObject({ x: 200, y: 56 });
  press({ does: 'delete', back: true });
  expect([drawings().length, chosen()]).toMatchObject([1, { active: 'B2' }]);
  press({ does: 'drawings' });
  press({ does: 'escape' });
  expect(chosen()).toMatchObject({ active: 'B2' });
});

test('a drawing is copied, also where text was copied elsewhere since', async () => {
  const { press, copy, paste, drawings, chosen } = await sitWithDrawings();
  press({ does: 'drawings' });
  const clipboard = copy();
  await paste(clipboard);
  expect(drawings()[2]).toMatchObject({ from: expect.anything() });
  expect(chosen()).toEqual(drawn(2));
  await paste({ 'text/plain': 'x', 'text/html': '<b>x</b>' });
  expect(drawings()).toHaveLength(3);
});
