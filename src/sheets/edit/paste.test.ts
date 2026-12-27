import { describe, expect, test, vi } from 'vitest';
import { Calculation } from '../formula/calculation.ts';
import type { Sheet, Workbook } from '../model.ts';
import { copy } from './clip.ts';
import { fill } from './fill.ts';
import { filterColumn } from './filter.ts';
import { moveCells, moveLines } from './move.ts';
import { paste, type PasteOptions } from './paste.ts';
import type { SheetSelection } from './selection.ts';
import { after, at, cellsOf, sheet, workbook } from './testing.ts';

const bold = { font: { bold: true } };
const copied = (book: Workbook, from: SheetSelection, to: SheetSelection, options: PasteOptions = {}): Sheet => {
  const calculation = new Calculation(book);
  calculation.calculate();
  return after(book, paste(book, to, copy(book, from, { calculation })!, options)).sheets[to.path[1] as number]!;
};

describe('pasting', () => {
  const book = workbook([sheet('S', { A1: { value: 1, format: bold }, B1: '=A1*2+$A$1', A2: 2, D1: 5, D2: '=A2' }), sheet('T')]);
  const D1: unknown = 5, D2: unknown = '=A2';

  test('formulas count from where they are now', () => {
    expect(cellsOf(copied(book, at('A1:B1'), at('B3')))).toMatchObject({ B3: { value: 1, format: bold }, C3: '=B3*2+$A$1' });
    expect(cellsOf(copied(book, at('B1'), at('A1', 'A1', 1)))).toEqual({ A1: '=#REF!*2+$A$1' });
  });
  test('as often as it fits into what is selected', () => {
    expect(Object.keys(cellsOf(copied(book, at('A1:A2'), at('E1:F4'))))).toEqual([
      'A1', 'B1', 'D1', 'E1', 'F1', 'A2', 'D2', 'E2', 'F2', 'E3', 'F3', 'E4', 'F4',
    ]);
    expect(Object.keys(cellsOf(copied(book, at('A1:A2'), at('E1:E3')))).filter((name) => name.startsWith('E'))).toEqual(['E1', 'E2']);
  });
  test('only values, formats or formulas', () => {
    expect(cellsOf(copied(book, at('A1:B1'), at('D1'), { what: 'values' }))).toMatchObject({ D1: 1, E1: 3 });
    expect(cellsOf(copied(book, at('A1:B1'), at('D1'), { what: 'formats' }))['D1']).toEqual({ value: 5, format: bold });
    expect(cellsOf(copied(book, at('A1:B1'), at('D1'), { what: 'formulas' }))).toMatchObject({ D1: 1, E1: '=D1*2+$A$1' });
  });
  test('blank cells clear, or not', () => {
    expect(cellsOf(copied(book, at('B1:B2'), at('D1')))).not.toHaveProperty('D2');
    expect(cellsOf(copied(book, at('B1:B2'), at('D1'), { skipBlanks: true }))['D2']).toBe(D2);
  });
  test('nothing gets under merged cells, neither links nor what is not pasted over', () => {
    const merged = workbook([sheet('S', { A1: 1, D1: 5, E1: 6 }, { merges: ['A1:B1'] })]);
    expect(cellsOf(copied(merged, at('A1:B1'), at('D1'), { skipBlanks: true }))).toEqual({ A1: 1, D1: 1 });
    expect(cellsOf(copied(merged, at('A1:B1'), at('D1'), { link: true }))).toEqual({ A1: 1, D1: '=A1' });
    expect(cellsOf(copied(merged, at('A1:B1'), at('D1'), { operation: '+' }))).toEqual({ A1: 1, D1: 6 });
  });
  test('pasting formats from a merged cell leaves the contents of the target alone', () => {
    const merged = workbook([sheet('S', { A1: 'head', D1: 'keep', E1: '=D1' }, { merges: ['A1:B2'] })]);
    const partial = copied(merged, at('A2:B2'), at('D1'), { what: 'formats', operation: '+' });
    expect(cellsOf(partial)).toMatchObject({ D1: 'keep', E1: '=D1' });
    const whole = copied(merged, at('A1:B2'), at('D1'), { what: 'formats' });
    expect(whole.merges).toEqual(['A1:B2']);
    expect(cellsOf(whole)).toMatchObject({ D1: 'keep', E1: '=D1' });
  });
  test.each([false, true])('pasted formats cannot merge unsaved array results (dynamic = %s)', (dynamic) => {
    const array = { formula: '{1,2,3}', array: 'D1:F1', ...(dynamic && { dynamic }) };
    const book = workbook([sheet('S', { A1: { value: 'head', format: bold }, D1: array }, { merges: ['A1:B1'] })]);
    for (const range of ['D1:E1', 'E1:F1', 'F1:G1']) {
      const pasted = copied(book, at('A1:B1'), at(range), { what: 'formats' });
      expect(pasted.merges).toEqual(['A1:B1']);
      expect(pasted.grid.cell(0, 3)).toMatchObject(array);
    }
    expect(copied(book, at('A1:B1'), at('G1:H1'), { what: 'formats' }).merges).toEqual(['A1:B1', 'G1:H1']);
  });
  test('computing with what is there', () => {
    expect(cellsOf(copied(book, at('A2'), at('D1:D2'), { what: 'values', operation: '*' }))).toMatchObject({ D1: 10, D2: '=(A2)*2' });
    expect(D1).toBe(5);
  });
  test('turned', () => {
    expect(cellsOf(copied(book, at('A1:B1'), at('D4'), { transpose: true }))).toMatchObject({
      D4: { value: 1, format: bold }, D5: '=D4*2+$A$1',
    });
  });
  test('as links', () => {
    expect(cellsOf(copied(book, at('A1:B1'), at('A1', 'A1', 1), { link: true })))
      .toEqual({ A1: { formula: 'S!A1', format: bold }, B1: '=S!B1' });
  });
  test('one format for whole columns is that of the columns', () => {
    const { ops } = paste(book, at('F:G'), copy(book, at('A1'))!, { what: 'formats' });
    expect(ops).toEqual([{ path: ['sheets', 0, 'grid'], edit: { columns: { format: bold }, at: 5, count: 2 } }]);
  });
  test('what would be more cells than there is room for is not done', () => {
    const cells = { A1: 'x', B1: 'y', E1048576: 'last' }, used = workbook([sheet('S', cells)]);
    expect(cellsOf(copied(used, at('A1:B1'), at('A:F', 'A1')))).toEqual(cells);
    expect(cellsOf(copied(used, at('A1'), at('A:F', 'A1')))).toEqual(cells);
    expect(cellsOf(after(used, fill(used, at('A:F', 'A1'), 'down')).sheets[0]!)).toEqual(cells);
  });

  test('of more cells than can be gone through only those that have something', () => {
    const large = workbook([sheet('S', { A1: 1, B900000: 'x', D2: 5, E1048575: 'last' })]);
    expect(cellsOf(copied(large, at('A1:C1048575'), at('D1')))).toEqual({ A1: 1, B900000: 'x', D1: 1, E900000: 'x' });
    const wide = workbook([sheet('S', { A1: 1, B900: 'x', AAA2: 5 })]);
    expect(cellsOf(copied(wide, at('A1:ALM1000'), at('A2000'), { transpose: true }))).toEqual({ A1: 1, B900: 'x', AAA2: 5, A2000: 1, AHP2001: 'x', B2702: 5 });
  });

  test('whole columns come with their widths', () => {
    const grid = book.sheets[0]!.grid.edited({ columns: { width: 20, custom: true }, at: 0, count: 1 });
    const wide = workbook([{ ...book.sheets[0]!, grid }]);
    const result = copied(wide, at('A:A'), at('D1'));
    expect(result.grid.column(3)).toEqual({ width: 20, custom: true });
    expect(cellsOf(result)).toMatchObject({ D1: { value: 1, format: bold }, D2: 2 });
  });
  test('pasting a width many times tells all the columns in one edit', () => {
    const grid = book.sheets[0]!.grid.edited({ columns: { width: 20, custom: true }, at: 0, count: 1 });
    const wide = workbook([{ ...book.sheets[0]!, grid }]);
    const { ops } = paste(wide, at('D1:Z10'), copy(wide, at('A1'))!, { what: 'widths' });
    expect(ops).toEqual([{ path: ['sheets', 0, 'grid'], edit: { columns: { width: 20, custom: true }, at: 3, count: 23 } }]);
  });
  test('merged cells it covers are merged no longer, and into one it goes at its first cell', () => {
    const merged = workbook([sheet('S', { A1: 1, B1: 2, A2: 3, D1: 'x' }, { merges: ['D1:E2'] })]);
    const over = copied(merged, at('A1:B2'), at('D1')), into = copied(merged, at('A1'), at('D1:E2'), { what: 'values' });
    expect(over.merges).toEqual([]);
    expect(cellsOf(over)).toMatchObject({ D1: 1, E1: 2, D2: 3 });
    expect(into.merges).toEqual(['D1:E2']);
    expect(Object.keys(cellsOf(into))).toEqual(['A1', 'B1', 'D1', 'A2']);
  });
  test('nothing over the end of the sheet, over itself or into a part of an array formula', () => {
    const array = workbook([sheet('S', { A1: 1, A2: 2, C1: { formula: 'A1:A2', array: 'C1:C2' } })]);
    expect(paste(book, at('XFD1'), copy(book, at('A1:B1'))!).ops).toEqual([]);
    expect(paste(array, at('C1'), copy(array, at('A1'))!).ops).toEqual([]);
    expect(paste(book, at('F1 G1'), copy(book, at('A1:B1'))!).ops).toEqual([]);
    expect(cellsOf(copied(array, at('C1:C2'), at('E1')))).toMatchObject({ E1: { formula: 'C1:C2', array: 'E1:E2' } });
    expect(cellsOf(copied(array, at('C2'), at('E1')))).toMatchObject({ E1: 2 });
  });
  test('the results of an array count as values even where no cell has yet been saved', () => {
    const array = workbook([sheet('S', { A1: 1, A2: 2, C1: { formula: 'A1:A2*2', array: 'C1:C2' }, E2: 7 })]);
    expect(cellsOf(copied(array, at('C1:C2'), at('E1'), { what: 'values', skipBlanks: true }))).toMatchObject({ E1: 2, E2: 4 });
    expect(cellsOf(copied(array, at('C:C'), at('F1'), { what: 'values' }))).toMatchObject({ F1: 2, F2: 4 });
  });
  test('an uncalculated array needs only the cells with results stored in the file', () => {
    const array = workbook([sheet('S', { A1: { formula: '1', array: 'A1:Z10', value: 1 }, Z10: 9 })]);
    const reads = vi.spyOn(array.sheets[0]!.grid, 'cell');
    expect([...copy(array, at('A1:Z10'))!.results.values()]).toEqual([1, 9]);
    expect(reads.mock.calls.length).toBeLessThanOrEqual(2);
  });
  test('calculated results still go along near the end of the sheet', () => {
    const array = workbook([sheet('S', { A2: { formula: '{2;4}', array: 'A2:A3' } })]);
    expect(cellsOf(copied(array, at('A2:A1048576'), at('C2'), { what: 'values' }))).toMatchObject({ C2: 2, C3: 4 });
  });
  test('when a filter splits an array only its visible results are pasted', () => {
    const grid = sheet('S', { A1: 'h', A2: { formula: '{1;2;3}', array: 'A2:A4' } })
      .grid.edited({ rows: { hidden: true }, at: 2, count: 1 });
    const filtered = workbook([{ ...sheet('S'), grid, filter: { range: 'A1:A4', columns: { 0: { type: 'top', count: 1 } } } }]);
    expect(cellsOf(copied(filtered, at('A2:A4'), at('C1')))).toMatchObject({ C1: 1, C2: 3 });
  });
  test('leaves out what a filter hides', () => {
    const grid = sheet('S', { A1: 'h', A2: 1, A3: 2, A4: 3 }).grid.edited({ rows: { hidden: true }, at: 2, count: 1 });
    const filtered = workbook([{ ...sheet('S'), grid, filter: { range: 'A1:A4', columns: { 0: { type: 'top', count: 1 } } } }]);
    expect(cellsOf(copied(filtered, at('A1:A4'), at('C1')))).toMatchObject({ C1: 'h', C2: 1, C3: 3 });
  });
  test('from another workbook the look is kept though its style is missing', () => {
    const other = workbook(
      [sheet('S', { A1: { value: 1, format: { style: 'Big' } } })],
      { styles: { Normal: { format: {} }, Big: { format: { font: { size: 30 } } } } },
    );
    expect(cellsOf(after(book, paste(book, at('C3'), copy(other, at('A1'))!)).sheets[0]!)['C3']).toEqual({
      value: 1, format: { font: { size: 30 } },
    });
  });
});

describe('what is attached to cells', () => {
  const source = sheet('S', { A1: 1 }, {
    merges: ['A2:B2'], links: [{ range: 'A1:A2', link: { url: 'u' } }], comments: [
      { id: 'a', cell: 'A1', text: { blocks: [] } }, { id: 'b', cell: 'A1', parent: 'a', text: { blocks: [] } },
    ],
    conditions: [{ ranges: 'A1:A2', priority: 1, rule: { type: 'formula', formulas: ['B1>$C$1'] } }],
  });
  test('comes along to another sheet', () => {
    const { merges, links, comments, conditions } = copied(workbook([source, sheet('T')]), at('A1:B2'), at('D5', 'D5', 1));
    expect({ merges, links, conditions }).toEqual({
      merges: ['D6:E6'], links: [{ range: 'D5:D6', link: { url: 'u' } }],
      conditions: [{ ranges: 'D5:D6', priority: 1, rule: { type: 'formula', formulas: ['E5>$C$1'] } }],
    });
    expect(comments!.map(({ cell }) => cell)).toEqual(['D5', 'D5']);
    expect(comments![1]!.parent).toBe(comments![0]!.id);
    expect(comments![0]!.id).not.toBe('a');
  });
  test('in the same sheet a condition reaches further, and gives way to another', () => {
    expect(copied(workbook([source]), at('A1'), at('D1:D9')).conditions).toEqual([{
      ranges: 'A1:A2 D1:D9', priority: 1, rule: { type: 'formula', formulas: ['B1>$C$1'] },
    }]);
    expect(copied(workbook([source]), at('C1'), at('A1')).conditions).toMatchObject([{ ranges: 'A2', rule: { formulas: ['B2>$C$1'] } }]);
  });
  test('a filtered fill keeps the hidden formulas and their own rules between repeated copies', () => {
    const rows = Array.from({ length: 257 }, (_, i) => i + 2);
    const cells = Object.fromEntries(rows.flatMap((n) => [[`A${n}`, `=C${n}+${n}`], [`B${n}`, String(n % 2)]]));
    const validations = rows.map((n) => ({ ranges: `A${n}`, type: 'whole' as const, formulas: [String(n)] }));
    const list = workbook([sheet('S', cells, {
      filter: { range: 'A1:B258' }, validations, conditions: [
        { ranges: 'A2', priority: 1, rule: { type: 'formula', formulas: ['D2>1'] } },
        { ranges: 'A4:A257', priority: 2, rule: { type: 'formula', formulas: ['E4>1'] } },
      ],
    })]);
    const book = after(list, filterColumn(list, at('A1'), 1, { type: 'values', values: ['0'] }));
    const result = after(book, fill(book, at('A2:A258'))).sheets[0]!;
    const inRows = (some: number[]) => some.map((n) => `A${n}`).join(' ');
    const visible = inRows(rows.filter((n) => n % 2 === 0)), hidden = rows.filter((n) => n % 2 === 1);
    expect(result.validations).toEqual([{ ...validations[0], ranges: visible }, ...hidden.map((n) => validations[n - 2])]);
    expect(result.conditions).toMatchObject([
      { ranges: visible, rule: { formulas: ['D2>1'] } },
      { ranges: inRows(hidden.slice(1)), rule: { formulas: ['E5>1'] } },
    ]);
    for (const n of rows) expect(result.grid.cell(n - 1, 0)?.formula).toBe(`C${n}+${n % 2 ? n : 2}`);
  });
  test('a copy of a whole table is a table with another name', () => {
    const table = { id: '1', name: 'T', range: 'A1:B2', columns: [{ name: 'a' }, { name: 'b', formula: 'T[@a]' }] };
    const result = copied(workbook([sheet('S', { A1: 'a', B1: 'b', A2: 1, B2: '=T[@a]' }, { tables: [table] })]), at('A1:B2'), at('D1'));
    expect(result.tables![1]).toMatchObject({ name: 'T2', range: 'D1:E2', columns: [{ name: 'a' }, { name: 'b', formula: 'T2[@a]' }] });
    expect(cellsOf(result)['E2']).toBe('=T2[@a]');
  });
});

describe('moving', () => {
  const book = workbook([
    sheet(
      'S', { A1: { value: 1, format: bold }, B1: '=A1', C1: 9 },
      { merges: ['A2:B2'], conditions: [{ ranges: 'A1', priority: 1, rule: { type: 'duplicates' } }] },
    ),
    sheet('T', { A1: '=S!A1' }),
  ]);

  test('cells take along what refers to them, and leave nothing', () => {
    const result = after(book, moveCells(book, at('A1:B2'), at('C1')));
    expect(cellsOf(result.sheets[0]!)).toEqual({ C1: { value: 1, format: bold }, D1: '=C1' });
    expect(cellsOf(result.sheets[1]!)).toEqual({ A1: '=S!C1' });
    expect(result.sheets[0]).toMatchObject({ merges: ['C2:D2'], conditions: [{ ranges: 'C1' }] });
  });
  test('to another sheet, with what is attached', () => {
    const [from, to] = after(book, moveCells(book, at('A1:B2'), at('C3', 'C3', 1))).sheets;
    expect(cellsOf(from!)).toEqual({ C1: 9 });
    expect(cellsOf(to!)).toEqual({ A1: '=T!C3', C3: { value: 1, format: bold }, D3: '=C3' });
    expect(from).toMatchObject({ merges: [], conditions: [] });
    expect(to).toMatchObject({ merges: ['C4:D4'], conditions: [{ ranges: 'C3' }] });
  });
  test('over a part of merged cells takes them apart', () => {
    expect(after(book, moveCells(book, at('C1'), at('B2'))).sheets[0]!.merges).toEqual([]);
    const link = { url: 'https://example.com' };
    const linked = workbook([sheet('S', { A1: 1 }, { links: [{ range: 'A1', link }, { range: 'C1:E1', link }] })]);
    expect(after(linked, moveCells(linked, at('A1'), at('D1'))).sheets[0]!.links!.map(({ range }) => range)).toEqual(['D1', 'C1', 'E1']);
    expect(moveCells(book, at('A2'), at('F1')).ops).toEqual([]);
  });
  test('columns between others', () => {
    const three = workbook([sheet('S', { A1: 'a', B1: 'b', C1: '=A1&B1' })]), edit = moveLines(three, at('A:A'), 'columns', 2);
    expect(cellsOf(after(three, edit).sheets[0]!)).toEqual({ A1: 'b', B1: 'a', C1: '=B1&A1' });
    expect(edit.selection.ranges).toBe('B:B');
    expect(cellsOf(after(three, moveLines(three, at('C:C'), 'columns', 0)).sheets[0]!)).toEqual({ A1: '=B1&C1', B1: 'a', C1: 'b' });
  });
});
