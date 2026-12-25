import { describe, expect, test } from 'vitest';
import { createWorkbook } from '../create.ts';
import { copy } from './clip.ts';
import { clipHtml, pasteHtml } from './clipboard/index.ts';
import { clipText, pasteText } from './exchange.ts';
import { after, at, cellsOf, sheet, workbook } from './testing.ts';

const book = {
  ...createWorkbook(),
  sheets: [sheet(
    'S',
    { A1: { value: 0.5, format: { number: '0%', font: { bold: true } } }, B1: 'a\tb', A2: { value: 7, formula: '3+4' }, B2: 'x' },
    { merges: ['A3:B3'] },
  )],
};

describe('to other applications', () => {
  test('text shows what cells show', () => {
    expect(clipText(copy(book, at('A1:B2'))!)).toBe('50%\t"a\tb"\r\n7\tx\r\n');
    expect(clipText(copy(book, at('A1:A2'))!, { locale: 'de-DE' })).toBe('50%\r\n7\r\n');
  });
  test('a page has the look, without what a filter hides', () => {
    const page = clipHtml(copy(book, at('A1:B3'))!);
    expect(page).toContain('50%');
    expect(page).toContain('colspan="2"');
    expect(page).not.toContain('3+4');
    const read = cellsOf(after(workbook([sheet('T')]), pasteHtml(workbook([sheet('T')]), at('B2'), page)).sheets[0]!);
    expect(read).toMatchObject({ B2: { value: 0.5, format: { number: '0%', font: { bold: true } } }, B3: { value: 7 } });
  });
  test('a table comes with the look of its style', () => {
    const table = { id: '1', name: 'T', range: 'A1:A2', columns: [{ name: 'a' }], style: { name: 'TableStyleMedium2', rowStripes: true } };
    expect(clipHtml(copy({ ...book, sheets: [sheet('S', { A1: 'a', A2: 1 }, { tables: [table] })] }, at('A1:A2'))!)).toMatch(/background/);
  });
});

describe('from other applications', () => {
  test('text is as if it was typed', () => {
    expect(cellsOf(after(book, pasteText(book, at('D1'), '1/2/2024\t=D1+1\n"two\nlines"\t007')).sheets[0]!)).toMatchObject({
      D1: { value: 45293, format: { number: 'm/d/yyyy' } }, E1: '=D1+1',
      D2: { value: 'two\nlines', format: { align: { wrap: true } } }, E2: 7,
    });
    expect(cellsOf(after(book, pasteText(book, at('D1'), '1,5', { locale: 'de-DE' })).sheets[0]!)).toMatchObject({ D1: 1.5 });
  });
  test('it goes in as often as it fits, and keeps formats', () => {
    const edit = pasteText(book, at('A1:B2'), '3\n');
    expect(cellsOf(after(book, edit).sheets[0]!)).toEqual({
      A1: { value: 0.03, format: { number: '0%', font: { bold: true } } }, B1: 3, A2: 3, B2: 3,
    });
    expect(pasteText(book, at('D1'), 'a\tb\nc').selection.ranges).toBe('D1:E2');
  });
  test('a page changes nothing that it says nothing about', () => {
    const own = createWorkbook(), page = '<table><tr><td>x</td><td></td></tr></table>';
    expect(pasteHtml(own, at('A1'), page).ops).toEqual([{ path: ['sheets', 0, 'grid'], edit: { cells: [[0, 0, { value: 'x' }]] } }]);
  });
  test('formulas of a page stay out', () => {
    const page = '<table><tr><td x:fmla="=A1">5</td><td><b>x</b></td></tr></table>';
    expect(cellsOf(after(book, pasteHtml(book, at('D1'), page, { what: 'values' })).sheets[0]!)).toMatchObject({ D1: 5, E1: 'x' });
  });
  test('nothing', () => {
    expect(pasteText(book, at('A1'), '').ops).toEqual([]);
    expect(pasteHtml(book, at('A1'), '').ops).toEqual([]);
  });
});
