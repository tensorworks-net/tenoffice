import { expect, test, vi } from 'vitest';
import { select } from '../edit/selection.ts';
import { insertLines } from '../edit/structure.ts';
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import { frameOfDrawing } from '../layout/anchors.ts';
import { geometryOf } from '../layout/geometry.ts';
import { COLUMN, environment } from '../layout/testing.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import type { WorkbookSelection } from './selection.ts';
import { sit } from './testing.ts';

test('beyond the edge the selection goes on, the further away the pointer is the further', () => {
  const { drag, middle, selected } = sit(), [x] = middle('A1'), last = (y: number) => { drag(['A1', [x, y]]); return Number(selected().split(' ')[0]!.split(':A')[1]); };
  const [edge, near, far] = [last(299), last(305), last(400)];
  expect([near - edge, far - edge]).toEqual([1, 7]);
  drag(['A3', [x, -500]]);
  expect(selected()).toBe('A1:A3 A3');
});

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

const placeOf = ({ document, selection }: { readonly document: Workbook; readonly selection: WorkbookSelection | undefined }) => {
  const { path } = (selection as DrawingSelection).drawings[0]!, [, sheet, , item] = path as [string, number, string, number], { sheets } = document;
  const { x, y } = frameOfDrawing(sheets[sheet]!.drawings![item]!, geometryOf(document, sheets[sheet]!, environment.fonts));
  return [Math.round(x), Math.round(y)];
};

test('a copy lies beside the drawing it is of, one more beside that, and where a cell is selected there', async () => {
  const { press, copy, paste, editor } = await sitWithDrawings();
  press({ does: 'drawings' });
  const clipboard = copy();
  await paste(clipboard);
  expect(placeOf(editor)).toEqual([112, 62]);
  await paste(clipboard);
  expect(placeOf(editor)).toEqual([124, 74]);
  editor.selection = select(0, 'B3');
  await paste(clipboard);
  expect(placeOf(editor)).toEqual([Math.round(COLUMN), 26]);
});

test('drawings of another document come with their files, and to another workbook without what they did in theirs', async () => {
  const one = await sitWithDrawings(), other = await sitWithDrawings(), { editor } = one;
  editor.apply([
    { path: ['media', 'a.png'], set: { type: 'image/png', data: new Uint8Array([1]) } }, { path: ['sheets', 0, 'drawings', 0, 'macro'], set: 'Refresh' },
    { path: ['sheets', 0, 'drawings', 0, 'drawing', 'fill'], set: { type: 'image', media: 'a.png' } },
  ]);
  one.press({ does: 'drawings' });
  const clipboard = one.copy();
  await one.paste(clipboard);
  expect(editor.document.sheets[0]!.drawings![2]).toMatchObject({ macro: 'Refresh' });
  await other.paste(clipboard);
  const { media, sheets } = other.editor.document, made = sheets[0]!.drawings![2]!, { fill } = made.drawing as { readonly fill?: { readonly media?: string } };
  expect([made.macro, media[fill?.media ?? '']?.type]).toEqual([undefined, 'image/png']);
  expect(other.chosen()).toEqual(drawn(2));
});
