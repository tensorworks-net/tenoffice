import { expect, test } from 'vitest';
import { dice } from '../../../../test/dice.ts';
import { applyAll, type Edit } from '../../document/op.ts';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import type { GroupItem, Item, Scene } from '../../paint/scene.ts';
import { richText } from '../../text/text.ts';
import { table as newTable } from '../edit/insert.ts';
import { cellPath, deleteRows, insertColumns, insertRows, mergeCells, resizeColumn, selectCells, setCellBorders, setCellFill, setTableStyle, type CellSelection } from '../edit/table.ts';
import type { TableFrame } from '../model.ts';
import { OFFICE_THEME } from '../office-theme.ts';
import type { DrawingEnvironment } from './environment.ts';
import { asListStyle, shapeParagraphs } from './paragraphs.ts';
import { paintTable } from './table.ts';

const environment: DrawingEnvironment = {
  fonts: fixedFonts(), theme: OFFICE_THEME, colors: { theme: OFFICE_THEME.colors },
  paragraphs: (text, { defaults, box }) => shapeParagraphs(text, { styles: [asListStyle({ size: 10 }), asListStyle(defaults)], box }, environment),
};
type Doc = { readonly shapes: readonly TableFrame[] };
const start: Doc = { shapes: [{ ...newTable(3, 3, { x: 0, y: 0, width: 300 }), id: '1' }] }, path = ['shapes', 0];
const at = (top: number, left: number, bottom = top, right = left): CellSelection => selectCells(path, { top, left, bottom, right });
const write = (row: number, column: number, text: string) => ({ ops: [{ path: [...cellPath(path, row, column), 'text'], set: richText(text) }] });
const after = (document: Doc, { ops }: Pick<Edit<unknown>, 'ops'>): Doc => applyAll(document, ops);
const itemsOf = ({ shapes: [frame] }: Doc): Scene => (paintTable(frame!, environment)[0] as GroupItem).items;

test('who writes in one cell gets the same fills, borders and other texts again', () => {
  const texts = (items: Scene): readonly Scene[] => items.flatMap((item) => (item.type === 'group' && item.tag?.role === 'TR' ? item.items.map((cell) => (cell as GroupItem).items) : []));
  const ground = (items: Scene): Scene => items.filter((item) => item.type === 'path');
  const filled = after(after(start, write(0, 0, 'a')), write(2, 1, 'b')), before = itemsOf(filled), written = itemsOf(after(filled, write(0, 0, 'ab')));
  expect(ground(before).length).toBeGreaterThan(9);
  expect(ground(written).every((item, i) => item === ground(before)[i])).toBe(true);
  expect(texts(written).flatMap((text, i) => (text === texts(before)[i] ? [] : [i]))).toEqual([0]);
  const higher = itemsOf(after(filled, write(0, 0, 'a\n\n\n\n'))); // which moves the rows below
  expect(ground(higher)).not.toEqual(ground(before));
});

test('whatever is remembered of a table, it looks as if it were painted for the first time', () => {
  const plain = (items: Scene): unknown[] => items.map(({ ...item }: Item) => (item.type === 'group' ? { ...item, tag: item.tag?.role, items: plain(item.items) } : item));
  for (let seed = 1; seed <= 25; seed++) {
    const roll = dice(seed);
    let document = start;
    for (let step = 0; step < 12; step++) {
      const { rows, columns } = document.shapes[0]!.table, [row, column] = [roll(rows.length), roll(columns.length)], one = at(row, column), some = at(roll(rows.length), roll(columns.length), roll(rows.length), roll(columns.length));
      const color = { rgb: ['FF0000', '00FF00'][roll(2)]! };
      const edits = [
        () => write(row, column, ['x', 'one two three four five six seven', 'a\nb\nc', ''][roll(4)]!), () => write(row, column, 'y'), () => setCellFill(document, some, { type: 'solid', color }),
        () => setCellBorders(document, some, 'all', { fill: { type: 'solid', color }, width: 1 + roll(3) }), () => mergeCells(document, some), () => insertRows(document, one, 'below'), () => insertColumns(document, one, 'before'),
        () => (rows.length > 1 ? deleteRows(document, one) : { ops: [] }), () => resizeColumn(document, one, column, roll(60) - 20), () => setTableStyle(document, { path }, { parts: { firstRow: roll(2) === 0, bandedRows: roll(2) === 0 } }),
      ];
      document = after(document, edits[roll(edits.length)]!());
      expect(plain(itemsOf(document)), `seed ${seed}, step ${step}`).toEqual(plain(itemsOf(structuredClone(document))));
    }
  }
});

test('the line between two cells is said by the one on the left or above, as PowerPoint has it', () => {
  const line = (rgb: string) => ({ width: 3, fill: { type: 'solid', color: { rgb } } }) as const, none = { fill: { type: 'none' } } as const, NO_GRID = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}';
  const drawn = (first: object, second: object, style: string): string => {
    const cell = (borders: object) => ({ text: richText(''), borders }), columns = [{ id: 'a', width: 50 }, { id: 'b', width: 50 }];
    const table = { style, columns, rows: [{ id: 'r', height: 20, cells: [cell(first), cell(second)] }] };
    const items = itemsOf({ shapes: [{ type: 'table', id: '1', frame: { x: 0, y: 0, width: 100, height: 20 }, table }] });
    return items.flatMap((item) => (item.type === 'path' && item.stroke && item.path[0]?.[1] === 50 && item.path[1]?.[1] === 50 ? [JSON.stringify(item.stroke.paint)] : [])).join();
  };
  const red = drawn({ right: line('FF0000') }, {}, NO_GRID), grid = drawn({}, {}, 'unknown'); // a style that is not there is a grid
  expect([red, grid].map((found) => found !== '')).toEqual([true, true]);
  expect(drawn({ right: line('FF0000') }, { left: line('0000FF') }, NO_GRID)).toBe(red);
  expect(drawn({ right: line('FF0000') }, { left: none }, NO_GRID)).toBe(red);
  expect(drawn({}, { left: line('0000FF') }, NO_GRID)).toBe('');
  expect(drawn({}, { left: line('0000FF') }, 'unknown')).toBe(grid);
  expect(drawn({ right: none }, { left: line('0000FF') }, 'unknown')).toBe('');
});
