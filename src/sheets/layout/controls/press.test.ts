import { expect, test } from 'vitest';
import type { Shape } from '../../../core/drawing/model.ts';
import type { SheetDrawing, Workbook } from '../../model.ts';
import { geometryOf } from '../geometry.ts';
import { draggedTo, drawingAt } from '../hit.ts';
import { environment, type SheetInput, workbookOf } from '../testing.ts';
import { controlChange, type ControlPress } from './change.ts';
import { controlEntries } from './press.ts';

const drawing: Shape = { type: 'shape', id: '1', name: 'one', geometry: { preset: 'rect' } };
const control = (settings: string, box = { x: 0, y: 0, width: 100, height: 100 }): SheetDrawing => ({ anchor: box, drawing, control: `<x14:formControlPr ${settings}/>` });

const bookOf = (drawings: readonly SheetDrawing[], cells: SheetInput['cells'] = {}): Workbook => workbookOf({ cells, drawings });
const geometryIn = (book: Workbook) => geometryOf(book, book.sheets[0]!, environment.fonts);
const hitIn = (book: Workbook, x: number, y: number) => drawingAt(book, 0, geometryIn(book), x, y, environment);
const pressIn = (book: Workbook, x: number, y: number): ControlPress | undefined => {
  const { on: _, ...press } = { ...hitIn(book, x, y)?.press } as { on?: 'control' } & ControlPress;
  return press;
};
const click = (settings: string, x: number, y: number, cells?: SheetInput['cells']): ControlPress | undefined => pressIn(bookOf([control(settings)], cells), x, y);

test('a click turns a check box on and off, whatever its cell held', () => {
  expect(click('objectType="CheckBox"', 50, 50)).toEqual({ value: true });
  expect(click('objectType="CheckBox" checked="Checked"', 50, 50)).toEqual({ value: false });
  expect(click('objectType="CheckBox" fmlaLink="A1"', 50, 50, { A1: true })).toEqual({ value: false });
});

test('the arrows of a spinner go by its step and end at its limits', () => {
  const spin = 'objectType="Spin" min="1" max="10" inc="3" val="5"';
  expect([click(spin, 50, 10), click(spin, 50, 90)]).toEqual([{ value: 8 }, { value: 2 }]);
  expect([click(spin.replace('5"', '9"'), 50, 10), click(spin.replace('5"', '10"'), 50, 10)]).toEqual([{ value: 10 }, {}]);
});

test('a scroll bar goes by steps, by pages beside its thumb, and to where that is dragged', () => {
  const book = bookOf([control('objectType="Scroll" max="50" inc="2" page="20" val="0" fmlaLink="A1"', { x: 0, y: 0, width: 12, height: 124 })], { A1: 25 });
  expect(pressIn(book, 6, 5)).toEqual({ value: 23 });
  expect(pressIn(book, 6, 120)).toEqual({ value: 27 });
  expect(pressIn(book, 6, 20)).toEqual({ value: 5 });
  expect(pressIn(book, 6, 105)).toEqual({ value: 45 });
  expect(pressIn(book, 6, 64)).toEqual({ drags: 2 });
  const { drawings: [item] = [] } = book.sheets[0]!, to = (y: number) => draggedTo(book, 0, geometryIn(book), item!, 2, 90, y, environment);
  expect([to(64), to(300), to(-50)]).toEqual([{ on: 'control', drags: 2 }, { on: 'control', drags: 2, value: 50 }, { on: 'control', drags: 2, value: 0 }]);
});

test('a click on a list is for an entry, and beside it scrolls', () => {
  const cells = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`B${i + 1}`, `entry ${i + 1}`])), list = 'objectType="List" fmlaRange="$B$1:$B$30"';
  expect(click(`${list} val="4"`, 20, 2, cells)).toEqual({ value: 5 });
  expect(click(`${list} val="4" seltype="multi" multiSel="2, 5, 9"`, 20, 2, cells)).toEqual({ value: [2, 9] });
  expect(click(`${list} val="4" seltype="multi" multiSel="2, 9"`, 20, 2, cells)).toEqual({ value: [2, 5, 9] });
  expect([click(`${list} val="4"`, 95, 3, cells), click(`${list} val="4"`, 95, 97, cells)]).toEqual([{ first: 3 }, { first: 5 }]);
  expect(click(`${list.replace('30"', '2"')}`, 20, 90, cells)).toEqual({});
});

test('a drop-down opens, with the texts of its cells', () => {
  const drop = control('objectType="Drop" fmlaRange="$B$1:$B$2"'), book = bookOf([drop], { B1: 'one', B2: { value: 0.5, format: { number: '0%' } } });
  expect(pressIn(book, 5, 5)).toEqual({ opens: true });
  expect(controlEntries(book, 0, drop, environment)).toEqual(['one', '50%']);
});

test('through a group box one reaches what is under it, but not through its line', () => {
  const book = bookOf([control('objectType="CheckBox"', { x: 20, y: 40, width: 50, height: 15 }), control('objectType="GBox"')]);
  expect(hitIn(book, 30, 45)?.item).toBe(book.sheets[0]!.drawings![0]);
  expect(hitIn(book, 2, 45)?.item).toBe(book.sheets[0]!.drawings![1]);
  expect(hitIn(book, 2, 45)?.press).toBeUndefined();
});

test('the cell gets the value, and the control keeps it in its settings', () => {
  const change = (settings: string, press: ControlPress) => { const item = control(settings); return controlChange(bookOf([item]), 0, item, press); };
  const cell = { sheet: 0, row: 2, column: 1 };
  expect(change('objectType="CheckBox" fmlaLink="$B$3"', { value: true }))
    .toEqual({ cell: { ...cell, value: true }, controls: [{ item: 0, control: '<x14:formControlPr objectType="CheckBox" fmlaLink="$B$3" checked="Checked"/>' }] });
  expect(change('objectType="CheckBox" checked="Checked"', { value: false }).controls[0]!.control).not.toContain('checked');
  expect(change('objectType="Spin" fmlaLink="B3" val="1"', { value: 4 })).toMatchObject({ cell: { ...cell, value: 4 }, controls: [{ control: expect.stringContaining('val="4"') }] });
  expect(change('objectType="List" fmlaLink="B3" sel="1"', { value: 4 })).toMatchObject({ cell: { ...cell, value: 4 }, controls: [{ control: expect.stringContaining('sel="4"') }] });
  expect(change('objectType="List" fmlaLink="B3" seltype="multi"', { value: [2, 5] })).toMatchObject({ controls: [{ control: expect.stringContaining('multiSel="2, 5"') }] });
  expect(change('objectType="List" fmlaLink="B3" seltype="multi"', { value: [2, 5] }).cell).toBeUndefined();
});

test('of option buttons one is on, and its number goes into the cell of the first', () => {
  const options = ['firstButton="1" fmlaLink="$A$1" checked="Checked"', '', '', 'firstButton="1" checked="Checked"'].map((more) => control(`objectType="Radio" ${more}`));
  const { cell, controls } = controlChange(bookOf(options), 0, options[2]!, { value: true });
  expect(cell).toEqual({ sheet: 0, row: 0, column: 0, value: 3 });
  expect(controls.map(({ item, control }) => [item, control.includes('checked')])).toEqual([[0, false], [2, true]]);
});
