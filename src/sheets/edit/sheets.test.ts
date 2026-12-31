import { describe, expect, test } from 'vitest';
import { move, remove, duplicate, reorder, shape } from '../../core/drawing/edit/index.ts';
import { applyAll } from '../../core/document/op.ts';
import { frameOfDrawing } from '../layout/anchors.ts';
import { geometryOf } from '../layout/geometry.ts';
import { environment, workbookOf } from '../layout/testing.ts';
import type { Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import { addSparklines, editDrawings, insertChart, insertDrawings, removeSparklines, setAnchoring } from './drawings.ts';
import { clearPageBreaks, freezePanes, isEditable, protectSheet, setPage, setPrintArea, setPrintTitles, togglePageBreak } from './page.ts';
import {
  addSheet, deleteSheets, duplicateSheet, moveSheet, renameSheet, setTabColor, sheetNameProblem, showSheets,
} from './sheets.ts';
import type { SheetCommand } from './selection.ts';
import { after, at, cellsOf, sheet, workbook } from './testing.ts';

const { fonts } = environment;
const book = workbook(
  [sheet('A', { A1: 1 }), sheet('B', { A1: '=A!A1+A1', B1: '=SUM(A:C!A1)' }), sheet('C', { A1: '=B!A1' })],
  { names: [{ name: 'n', formula: 'B!$A$1' }, { name: 'own', sheet: 'B', formula: 'B!$A$2' }] },
);
const names = ({ sheets }: Workbook): string[] => sheets.map(({ name }) => name);
const on = (index: number) => at('B2', 'B2', index);

describe('sheets', () => {
  test('new', () => {
    const edit = addSheet(book, on(0)), result = after(book, edit);
    expect(names(result)).toEqual(['A', 'Sheet4', 'B', 'C']);
    expect(edit.selection).toEqual(at('A1', 'A1', 1));
    expect(names(after(book, addSheet(book, on(0), { at: 0, name: 'b' })))[0]).toBe('b (2)');
  });
  test('names', () => {
    const result = after(book, renameSheet(book, on(1), 'My B'));
    expect(cellsOf(result.sheets[2]!)).toEqual({ A1: "='My B'!A1" });
    expect(result.names[0]!.formula).toBe("'My B'!$A$1");
    const blank = after(book, renameSheet(book, on(1), ' '));
    expect(blank.sheets[1]!.name).toBe(' ');
    expect(blank.names[0]!.formula).toBe("' '!$A$1");
    expect(['', 'a', 'x/y', "'x", 'x'.repeat(32), 'ok'].map((name) => sheetNameProblem(book, name))).toEqual([
      'empty', 'taken', 'character', 'character', 'long', undefined,
    ]);
    expect(renameSheet(book, on(1), 'b').ops).toHaveLength(4);
    expect(() => renameSheet(book, on(1), 'a')).toThrow("A sheet cannot be called 'a': there is one already");
    expect(() => renameSheet(book, on(1), 'z', 7)).toThrow('There is no sheet 7');
  });
  test('order', () => {
    const edit = moveSheet(book, on(0), 3);
    expect(names(after(book, edit))).toEqual(['B', 'C', 'A']);
    expect(edit.selection.path).toEqual(['sheets', 2]);
    expect(moveSheet(book, on(1), 0, 2).selection.path).toEqual(['sheets', 2]);
  });
  test('hidden, but never all', () => {
    const edit = showSheets(book, on(0), [0], false), hidden = after(book, edit);
    expect(edit.selection.path).toEqual(['sheets', 1]);
    expect(showSheets(hidden, on(1), [1, 2], false).ops).toEqual([]);
    expect(deleteSheets(hidden, on(1), [1, 2]).ops).toEqual([]);
    expect(after(hidden, showSheets(hidden, on(1), [0], true)).sheets[0]!.state).toBeUndefined();
  });
  test('gone, with their names, and #REF! where they were called', () => {
    const edit = deleteSheets(book, on(1)), result = after(book, edit);
    expect(names(result)).toEqual(['A', 'C']);
    expect(cellsOf(result.sheets[1]!)).toEqual({ A1: '=#REF!A1' });
    expect(result.names).toEqual([{ name: 'n', formula: '#REF!$A$1' }]);
    expect(edit.selection).toEqual(at('A1', 'A1', 1));
    expect(deleteSheets(book, on(2)).selection.path).toEqual(['sheets', 1]);
  });
  test('the one that is open first stays so, at whatever place it is', () => {
    const second = { ...book, activeSheet: 1 }, third = { ...book, activeSheet: 2 };
    const active = (from: Workbook, command: SheetCommand): number | undefined => after(from, command).activeSheet;
    expect(active(second, addSheet(second, on(0)))).toBe(2);
    expect(active(second, moveSheet(second, on(0), 3, 1))).toBe(2);
    expect(active(third, deleteSheets(third, on(0), [0]))).toBe(1);
    expect(active(third, deleteSheets(third, on(0), [2]))).toBe(1); // gone: the nearest
    expect(active(second, deleteSheets(second, on(2), [2]))).toBe(1);
    expect(active(book, moveSheet(book, on(0), 3))).toBeUndefined();
  });
  test('a color', () => {
    const red = { rgb: 'FF0000' }, { sheets } = after(book, setTabColor(book, on(0), red, [0, 1]));
    expect(sheets.map(({ tabColor }) => tabColor)).toEqual([red, red, undefined]);
  });
  test('a copy stands on its own', () => {
    const table = { id: '1', name: 'Sales1', range: 'C1:C2', columns: [{ name: 'c' }] };
    const source = workbook(
      [
        sheet('B', { A1: '=B!A2+SUM(Sales1[c])', C1: 'c' }, { tables: [table], comments: [{ id: 'x', cell: 'A1', text: { blocks: [] } }] }),
        sheet('C', { A1: '=B!A1' }),
      ],
      { names: [{ name: 'n', formula: 'B!$A$1' }] },
    );
    const result = after(source, duplicateSheet(source, on(0))), copy = result.sheets[1]!;
    expect(names(result)).toEqual(['B', 'B (2)', 'C']);
    expect(cellsOf(copy)).toEqual({ A1: "='B (2)'!A2+SUM(Sales2[c])", C1: 'c' });
    expect(copy.tables![0]!.name).toBe('Sales2');
    expect(copy.comments![0]!.id).not.toBe('x');
    expect(result.names[1]).toEqual({ name: 'n', formula: "'B (2)'!$A$1", sheet: copy.id });
    expect(cellsOf(result.sheets[2]!)).toEqual({ A1: '=B!A1' });
  });
});

describe('the page', () => {
  test('frozen before the active cell', () => {
    const frozen = after(book, freezePanes(book, at('C2')));
    expect(frozen.sheets[0]!.view).toEqual({ frozenRows: 1, frozenColumns: 2 });
    expect(after(frozen, freezePanes(frozen, at('C2'), { rows: 0 })).sheets[0]!.view).toEqual({});
  });
  test('what is printed', () => {
    const area = after(book, setPrintArea(book, at('A1:B2 D4'))), more = after(area, setPrintArea(area, at('C1:C2'), 'add'));
    const titles = after(more, setPrintTitles(more, at('A1'), { rows: [0, 1], columns: [0, 0] }));
    expect(area.names[2]).toEqual({ name: '_xlnm.Print_Area', sheet: 'A', formula: 'A!$A$1:$B$2,A!$D$4' });
    expect(more.names[2]!.formula).toBe('A!$A$1:$C$2,A!$D$4');
    expect(titles.names[3]!.formula).toBe('A!$A:$A,A!$1:$2');
    expect(after(titles, setPrintTitles(titles, at('A1'), { columns: null })).names[3]!.formula).toBe('A!$1:$2');
    expect(after(titles, setPrintArea(titles, at('A1'), null)).names).toHaveLength(3);
  });
  test('page breaks', () => {
    const one = after(book, togglePageBreak(book, at('C5'))), two = after(one, togglePageBreak(one, at('9:9', 'A9')));
    expect(two.sheets[0]!.page).toEqual({ rowBreaks: [4, 8], columnBreaks: [2] });
    expect(after(two, togglePageBreak(two, at('C5'))).sheets[0]!.page).toEqual({ rowBreaks: [8] });
    expect(after(two, clearPageBreaks(two, at('A1'))).sheets[0]!.page).toEqual({});
  });
  test('protected but for some cells', () => {
    const open = workbook([sheet('A', { B2: { value: 1, format: { locked: false } } })]);
    const closed = after(open, protectSheet(open, at('A1'), ['sort']));
    expect([isEditable(open, at('A1')), isEditable(closed, at('B2')), isEditable(closed, at('B2:B3'))]).toEqual([true, true, false]);
  });
});

describe('drawings', () => {
  const plain = workbookOf([{ cells: { A1: 'x', B1: 'Sales', A2: 'a', B2: 1, A3: 'b', B3: 2 } }]);
  const frame = { x: 60, y: 20, width: 100, height: 50 };
  const placed = (from: Workbook) =>
    from.sheets[0]!.drawings!.map((item) => frameOfDrawing(item, geometryOf(from, from.sheets[0]!, fonts)));
  const made = insertDrawings(plain, 0, [shape('rect', frame), shape('ellipse', { ...frame, y: 40, rotation: 90 })], fonts);
  const two = applyAll(plain, made.ops);

  test('hang on cells where they are put', () => {
    expect(two.sheets[0]!.drawings![0]!.anchor).toMatchObject({ from: { cell: 'B2' }, to: { cell: 'D6' } });
    for (const [i, one] of placed(two).entries()) {
      for (const key of ['x', 'y', 'width', 'height'] as const) {
        expect(one[key], `${i} ${key}`).toBeCloseTo(i && key === 'y' ? 40 : frame[key], 1);
      }
    }
    expect(made.selection.drawings[1]!.path).toEqual(['sheets', 0, 'drawings', 1, 'drawing']);
  });
  test('stay in the sheet', () => {
    const out = applyAll(
      two,
      editDrawings(two, 0, { drawings: made.selection.drawings.slice(0, 1) }, fonts, (page, own) => move(page, own, [-100, 0])).ops,
    );
    expect(placed(out)[0]).toMatchObject({ x: 0, width: expect.closeTo(100, 1) });
  });
  test('are moved, doubled, reordered and removed by the commands for all drawings', () => {
    const chosen = { drawings: made.selection.drawings.slice(0, 1) };
    const moved = applyAll(two, editDrawings(two, 0, chosen, fonts, (page, own) => move(page, own, [30, 40])).ops);
    expect(placed(moved)[0]!.x).toBeCloseTo(90, 1);
    expect(placed(moved)[0]!.y).toBeCloseTo(60, 1);
    expect(moved.sheets[0]!.drawings![1]).toBe(two.sheets[0]!.drawings![1]);
    const copied = applyAll(two, editDrawings(two, 0, chosen, fonts, (page, own) => duplicate(page, own, { by: [10, 10] })).ops);
    expect(placed(copied)[2]!.x).toBeCloseTo(70, 1);
    expect(copied.sheets[0]!.drawings![2]!.drawing.id).not.toBe(copied.sheets[0]!.drawings![0]!.drawing.id);
    const front = editDrawings(two, 0, chosen, fonts, (page, own) => reorder(page, own, 'front'));
    expect(applyAll(two, front.ops).sheets[0]!.drawings![1]).toEqual(two.sheets[0]!.drawings![0]);
    expect(front.selection.drawings[0]!.path[3]).toBe(1);
    const { ops: without } = editDrawings(two, 0, chosen, fonts, (page, own) => remove(page, own));
    expect(applyAll(two, without).sheets[0]!.drawings).toEqual([two.sheets[0]!.drawings![1]]);
  });
  test('keep their size if they are to', () => {
    const { drawings } = applyAll(two, setAnchoring(two, 0, made.selection, 'oneCell').ops).sheets[0]!;
    expect(drawings!.map(({ move }) => move)).toEqual(['oneCell', 'oneCell']);
  });
  test('a chart of a list refers to its cells', () => {
    const { ops } = insertChart(plain, at('A2'), 'column', { fonts }), { drawing } = applyAll(plain, ops).sheets[0]!.drawings![0]!;
    expect(drawing).toMatchObject({
      type: 'chart', name: 'Chart 1',
      chart: {
        series: [{
          name: { formula: 'Sheet1!$B$1' }, categories: { formula: 'Sheet1!$A$2:$A$3', values: ['a', 'b'] },
          values: { formula: 'Sheet1!$B$2:$B$3', values: [1, 2] },
        }],
      },
    });
  });
  test('sparklines', () => {
    const lines = after(plain, addSparklines(plain, at('D2:D3'), parseRange('A2:B3')!));
    expect(lines.sheets[0]!.sparklines![0]!.lines).toEqual([
      { cell: 'D2', source: 'Sheet1!A2:B2' }, { cell: 'D3', source: 'Sheet1!A3:B3' },
    ]);
    expect(after(lines, removeSparklines(lines, at('D2'))).sheets[0]!.sparklines![0]!.lines).toHaveLength(1);
    expect(after(lines, removeSparklines(lines, at('D1:D9'))).sheets[0]!.sparklines).toEqual([]);
  });
});

test('a scale for printing ends the fitting to pages, which it would not count beside', () => {
  const fitted = after(book, setPage(book, on(0), { fitWidth: 1, fitHeight: 0 })), pageOf = ({ sheets }: Workbook) => sheets[0]!.page;
  expect(pageOf(after(fitted, setPage(fitted, on(0), { landscape: true })))).toEqual({ fitWidth: 1, fitHeight: 0, landscape: true });
  expect(pageOf(after(fitted, setPage(fitted, on(0), { scale: 0.8 })))).toEqual({ scale: 0.8 });
  expect(setPage(book, on(0), { scale: 0.8 }).ops).toEqual([{ path: ['sheets', 0, 'page'], set: { scale: 0.8 } }]);
});

test('a chart of whole columns has as many points as there are values, though a cell in the last row has a look', () => {
  const long = workbook([sheet('S', { A1: 'Sales', A2: 3, A3: 4, B1048576: { format: { font: { bold: true } } } })]);
  const { ops } = insertChart(long, at('A:B'), 'column', { fonts }), { drawing } = applyAll(long, ops).sheets[0]!.drawings![0]!;
  expect(drawing).toMatchObject({ type: 'chart', chart: { series: [{ values: { formula: 'S!$A$2:$A$3', values: [3, 4] } }] } });
});
