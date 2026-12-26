import { expect, test } from 'vitest';
import { select, type TextSelection } from '../../core/text/edit/index.ts';
import { paragraph } from '../../core/text/text.ts';
import { table } from '../edit/testing.ts';
import { lay, wordDocument } from '../layout/testing.ts';
import { moveTo, pointTo, selectedRects } from './moving.ts';

// Lines of twenty letters, 5 wide and 10 high, that begin at 10,10.
const layout = lay(wordDocument([paragraph('one two three four five six seven'), paragraph('eight'), table([['a', 'b'], ['c', 'd']]), paragraph('nine')]));
const at = (offset: number, path: TextSelection['anchor']['path'] = ['body']): TextSelection => select(path, offset);
const go = (from: TextSelection, to: Parameters<typeof moveTo>[2]['to'], more: Partial<Parameters<typeof moveTo>[2]> = {}, x?: number): TextSelection => moveTo(layout, from, { does: 'move', to, extend: false, ...more }, x).selection;

test('Home and End are the ends of the line, and with Ctrl those of the document', () => {
  expect(go(at(5), 'end').focus).toEqual({ path: ['body'], offset: 19, side: -1 });
  expect(go(go(at(5), 'end'), 'home').focus.offset).toBe(0); // from the end of the first line, not the start of the second
  expect(go(at(25), 'home').focus.offset).toBe(19);
  expect(go(at(25), 'home', { reach: 'far' }).focus.offset).toBe(0);
  expect(go(at(0, ['body', 40, 'rows', 0, 'cells', 0, 'content']), 'end', { reach: 'far' }).focus).toEqual({ path: ['body'], offset: 45 });
});

test('up and down keep to a column over lines that are shorter', () => {
  const first = moveTo(layout, at(31), { does: 'move', to: 'down', extend: false }), second = moveTo(layout, first.selection, { does: 'move', to: 'up', extend: false }, first.x);
  expect([first.selection.focus.offset, second.selection.focus.offset]).toEqual([39, 31]);
});

test('on the last line down goes to its end', () => { expect(go(at(42), 'down').focus.offset).toBe(45); });

test('what is selected ends where an arrow points, and grows with Shift', () => {
  const selection = select(['body'], 4, 7);
  expect(go(selection, 'left').focus.offset).toBe(4);
  expect(go(selection, 'right', { extend: true })).toEqual(select(['body'], 4, 8));
  expect(go(selection, 'right', { reach: 'far' }).focus.offset).toBe(8);
});

test('a click finds the letter, the word and the paragraph', () => {
  const place = { page: 0, x: 37, y: 14 }, letters = (selection: TextSelection | undefined): number[] => [selection!.anchor.offset, selection!.focus.offset];
  expect(letters(pointTo(layout, place))).toEqual([5, 5]);
  expect(letters(pointTo(layout, place, 2))).toEqual([4, 8]);
  expect(letters(pointTo(layout, place, 3))).toEqual([0, 34]);
});

test('dragging by words goes both ways and keeps the word that it began with', () => {
  const begun = pointTo(layout, { page: 0, x: 37, y: 14 }, 2)!, letters = ({ anchor, focus }: TextSelection): number[] => [anchor.offset, focus.offset];
  expect(letters(pointTo(layout, { page: 0, x: 66, y: 14 }, 2, begun)!)).toEqual([4, 14]);
  expect(letters(pointTo(layout, { page: 0, x: 12, y: 14 }, 2, begun)!)).toEqual([8, 0]);
});

test('dragging over all letters of a paragraph takes its end too, unless it is the last before something else', () => {
  const lines = lay(wordDocument(['one', 'two', '', 'four'].map((text) => paragraph(text)))), from = (offset: number, line: number, x: number) => {
    const { anchor, focus } = pointTo(lines, { page: 0, x, y: 14 + 10 * line }, 1, at(offset))!;
    return [anchor.offset, focus.offset];
  };
  expect([from(4, 1, 100), from(0, 1, 100), from(5, 1, 100)]).toEqual([[4, 8], [0, 8], [5, 7]]);
  expect([from(7, 1, 0), from(7, 1, 16), from(9, 3, 100)]).toEqual([[8, 4], [7, 5], [9, 13]]);
});

test('from one cell to another cells are selected, and their texts are marked', () => {
  const cell = (row: number, column: number) => ['body', 40, 'rows', row, 'cells', column, 'content'], selection = { anchor: { path: cell(0, 0), offset: 0 }, focus: { path: cell(1, 1), offset: 1 } };
  expect(selectedRects(layout, selection).flatMap(({ rects }) => rects)).toHaveLength(4);
  expect(selectedRects(layout, at(3))).toEqual([]);
});
