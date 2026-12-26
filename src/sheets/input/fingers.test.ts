import { expect, test } from 'vitest';
import { shape } from '../../core/drawing/edit/insert.ts';
import { insertDrawings } from '../edit/drawings.ts';
import { environment } from '../layout/testing.ts';
import { sit } from './testing.ts';

type Desk = ReturnType<typeof sit>;
type At = readonly [x: number, y: number];
const on = (desk: Desk, x: number, y: number): At => { const { cells } = desk.view().window; return [cells.x + x, cells.y + y]; };
const corner = (desk: Desk, range: string, isEnd = true): At => {
  const { geometry: { rows, columns } } = desk.view().window, [from, to = from] = range.split(':'), [left, top] = desk.middle(from!), [right, bottom] = desk.middle(to!);
  return isEnd ? [right + columns.size(1) / 2, bottom + rows.size(1) / 2] : [left - columns.size(1) / 2, top - rows.size(1) / 2];
};

test('a tap selects a cell, and by the knobs at its corners a finger selects more and less', () => {
  const desk = sit();
  expect(desk.grabs(desk.middle('C3'))).toBe(false); // that scrolls
  expect(desk.input.marks()).not.toEqual([]);
  desk.drag(['C3'], { touch: 'tap' });
  expect(desk.selected()).toBe('C3 C3');
  expect(desk.grabs(corner(desk, 'C3'))).toBe(true);
  desk.drag([corner(desk, 'C3'), desk.middle('D5'), desk.middle('E6')], { touch: 'drag' });
  expect(desk.selected()).toBe('C3:E6 C3');
  desk.drag([corner(desk, 'C3:E6', false), desk.middle('D5')], { touch: 'drag' });
  expect(desk.selected()).toBe('D5:E6 E6');
  expect(desk.editor.canUndo).toBe(false);
});

test('there are no knobs for a mouse, nor while a cell is written', () => {
  const desk = sit();
  desk.drag(['C3']);
  expect(desk.input.marks()).toEqual([]);
  desk.drag(['C3'], { touch: 'tap' });
  expect(desk.input.marks().length).toBeGreaterThan(0);
  desk.drag(['C3'], { touch: 'tap', clicks: 2 });
  expect([desk.text(), desk.input.marks()]).toEqual(['|', []]);
});

test('a column is selected by a tap on its heading, wider by its knobs, and sized by its edge once it is selected', () => {
  const desk = sit(), { cells, geometry } = desk.view().window, edge: At = [cells.x + geometry.columns.end(1), 5], before = geometry.columns.size(1);
  expect(desk.grabs(edge)).toBe(false);
  desk.drag([edge], { touch: 'tap' });
  expect(desk.selected()).toBe('B:B B1');
  expect(desk.grabs(edge)).toBe(true);
  desk.drag([edge, [edge[0] + 30, 5]], { touch: 'drag' });
  expect(desk.view().window.geometry.columns.size(1)).toBeCloseTo(before + 30, 0);
  desk.editor.undo();
  const knob: At = [edge[0], cells.y + cells.height / 2];
  expect(desk.grabs(knob)).toBe(true);
  desk.drag([knob, desk.middle('D4')], { touch: 'drag' });
  expect(desk.selected()).toBe('B:D B1');
  desk.drag([[desk.middle('D4')[0] + geometry.columns.size(3) / 2, knob[1]], desk.middle('C4')], { touch: 'drag' });
  expect(desk.selected()).toBe('B:C B1');
});

test('a finger that is held keeps what is selected if it is on that, and otherwise selects from there on', () => {
  const desk = sit({}, 'B2:C4');
  desk.drag(['C3'], { touch: 'hold', clicks: 2 });
  expect([desk.selected(), desk.text()]).toEqual(['B2:C4 B2', '|']);
  desk.drag(['D6', 'E7'], { touch: 'hold', clicks: 2 });
  expect([desk.selected(), desk.writing.editing]).toEqual(['D6:E7 D6', undefined]);
});

test('a drawing goes along with a finger once it is selected, and two fingers size it', async () => {
  const desk = sit(), { editor } = desk, frame = { x: 100, y: 50, width: 100, height: 40 };
  await desk.input.drawings();
  editor.apply(insertDrawings(editor.document, 0, [shape('rect', frame)], environment.fonts).ops);
  const size = () => { const [one] = editor.document.sheets[0]!.drawings!, { frame } = one!.drawing; return [Math.round(frame!.x), Math.round(frame!.y), Math.round(frame!.width), Math.round(frame!.height)]; };
  const inside = on(desk, 150, 70);
  expect(desk.grabs(inside)).toBe(false);
  desk.drag([inside], { touch: 'tap' });
  expect(desk.grabs(inside)).toBe(true);
  desk.drag([inside, on(desk, 180, 90)], { touch: 'drag' });
  expect(editor.canUndo).toBe(true);
  expect(size().slice(2)).toEqual([100, 40]);
  expect(desk.pinch([on(desk, 160, 90), on(desk, 200, 90)], [on(desk, 140, 90), on(desk, 220, 90)])).toBe(true);
  expect(size().slice(2)).toEqual([200, 80]);
  desk.drag(['H1'], { touch: 'tap' });
  expect(desk.pinch([on(desk, 160, 90), on(desk, 200, 90)], [on(desk, 140, 90), on(desk, 220, 90)])).toBe(false); // the page is zoomed
});

test('what is being dragged is called off by Escape, and when something else comes between', () => {
  const desk = sit({ cells: { A1: 1, A2: 2 } }, 'A1:A2');
  const seen: string[] = [];
  desk.drag([desk.handle('A1:A2'), desk.middle('A5'), desk.middle('A6')], { step: () => { seen.push(desk.selected()); if (seen.length === 2) desk.press({ does: 'escape' }); } });
  expect([seen[1], desk.selected(), desk.editor.canUndo]).toEqual(['A1:A5 A1', 'A1:A2 A1', false]);
  desk.drag([desk.edge('A1:A2', 'right'), desk.middle('D5')], { step: () => { if (desk.selected() !== 'A1:A2 A1') desk.leave(); } });
  expect([desk.selected(), desk.editor.canUndo]).toEqual(['A1:A2 A1', false]);
});
