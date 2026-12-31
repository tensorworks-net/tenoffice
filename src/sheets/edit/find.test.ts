import { describe, expect, test } from 'vitest';
import { paragraph, richText, run } from '../../core/text/text.ts';
import { cellName } from '../refs.ts';
import { find, findNext, replaceAll, type CellQuery, type Replacement } from './find.ts';
import { removeDuplicates, splitText, textToColumns } from './lists.ts';
import { select } from './selection.ts';
import { after, at, cellsOf, sheet, workbook } from './testing.ts';

const bold = { font: { bold: true } };
const book = workbook([
  sheet(
    'S',
    {
      A1: 'Apple pie', B1: { value: 0.5, format: { number: '0%' } }, A2: { value: 11, formula: 'SUM(C1:C9)' },
      B2: { value: 'apple', format: bold }, C1: 11,
    },
    { comments: [{ id: 'c', cell: 'D4', text: richText('an apple') }] },
  ),
  sheet('T', { A1: 'apple' }),
]);
const found = (query: CellQuery, selection = at('A1')): string[] =>
  find(book, selection, query).map(({ sheet: index, row, column }) => (index ? `T!` : '') + cellName(row, column));

describe('finding', () => {
  test.each<[string, CellQuery, string[]]>([
    ['a part, whatever the case', { text: 'APPLE' }, ['A1', 'B2']], ['the case', { text: 'apple', matchCase: true }, ['B2']], [
      'all of a cell', { text: 'apple', whole: true }, ['B2'],
    ],
    ['with * and ?', { text: 'a*e p?e' }, ['A1']], ['in formulas', { text: 'sum' }, ['A2']],
    ['in what is shown', { text: '11', lookIn: 'values' }, ['C1', 'A2']], ['percent as typed', { text: '50%' }, ['B1']],
    ['regular expressions', { text: '^a\\w+$', regex: true }, ['B2']], ['a format', { format: bold }, ['B2']], [
      'comments', { text: 'apple', lookIn: 'comments' }, ['D4'],
    ],
    ['any of some words', { text: 'pié appl', anyWord: true }, ['A1', 'B2']], ['everywhere', { text: 'apple', within: 'workbook' }, ['A1', 'B2', 'T!A1']], [
      'down the columns', { text: '1', byColumn: true }, ['A2', 'C1'],
    ],
  ])('%s', (_, query, cells) => expect(found(query)).toEqual(cells));
  test('only among the selected cells, if there are several', () => expect(found({ text: 'apple' }, at('A1:A9'))).toEqual(['A1']));
});

test('from one to the next, round and round, and only within several selected cells', () => {
  const next = (cells: string, query: CellQuery, direction?: 1 | -1, index = 0) => {
    const { path, active, ranges } = findNext(book, select(index, cells), query, direction) ?? { path: [] };
    return [path[1], active, ranges];
  };
  expect(next('A1', { text: 'apple' })).toEqual([0, 'B2', 'B2']);
  expect(next('B2', { text: 'apple' })).toEqual([0, 'A1', 'A1']);
  expect(next('B2', { text: 'apple', within: 'workbook' })).toEqual([1, 'A1', 'A1']);
  expect(next('A1', { text: 'apple', within: 'workbook' }, -1)).toEqual([1, 'A1', 'A1']);
  expect(next('A1:B4', { text: 'apple' })).toEqual([0, 'B2', 'A1:B4']);
  expect(next('A1', { text: 'pear' })).toEqual([undefined, undefined, undefined]);
});

describe('replacing', () => {
  const replaced = (query: CellQuery, by: Replacement) =>
    cellsOf(after(book, replaceAll(book, at('A1'), query, by)).sheets[0]!);
  test('gives what would have been typed', () => {
    expect(replaced({ text: '1' }, { text: '2' })).toMatchObject({ C1: 22, A2: '=SUM(C2:C9)' });
    expect(replaced({ text: '(\\w+) pie', regex: true }, { text: 'pie of $1' })).toMatchObject({ A1: 'pie of Apple' });
    expect(replaced({ text: 'apple' }, { text: '$1' })).toMatchObject({ A1: '$1 pie' });
  });
  test('formats too', () => {
    expect(replaced({ text: 'pie' }, { format: bold })).toMatchObject({ A1: { value: 'Apple pie', format: bold } });
  });
  test('rich text keeps the look of the rest', () => {
    const rich = workbook([sheet(
      'S', { A1: { value: richText([paragraph([run('one ', {}), run('two', { bold: true }), run(' three', {})])]) } },
    )]);
    const query = { text: 'two' };
    const edit = replaceAll(rich, at('A1'), query, { text: '2' });
    const { value } = after(rich, edit).sheets[0]!.grid.cell(0, 0)!;
    expect(value).toEqual(richText([paragraph([run('one ', {}), run('2', { bold: true }), run(' three', {})])]));
  });
});

describe('text to columns', () => {
  test('fields', () => {
    expect(splitText('a, "b,c",,d', { delimiters: [','] })).toEqual(['a', ' "b', 'c"', '', 'd']);
    expect(splitText('a,"b,""c",,d', { delimiters: [','] })).toEqual(['a', 'b,"c', '', 'd']);
    expect(splitText('a, ,b', { delimiters: [',', ' '], together: true })).toEqual(['a', 'b']);
    expect(splitText('abcdef gh', { widths: [3, 7] })).toEqual(['abc', 'def', 'gh']);
  });
  test('each as its kind says', () => {
    const list = workbook([sheet('S', { A1: '1,007,3.4.24,x,5%', A2: 7, A3: '2' })]);
    const edit = textToColumns(list, at('A1:A3'), { delimiters: [','], kinds: ['general', 'text', 'DMY', 'skip'] });
    expect(cellsOf(after(list, edit).sheets[0]!)).toEqual({
      A1: 1, B1: { value: '007', format: { number: '@' } }, C1: { value: 45385, format: { number: 'm/d/yyyy' } },
      D1: { value: 0.05, format: { number: '0%' } }, A2: 7, A3: 2,
    });
  });
  test('a merge inside the output opens up so each field is visible', () => {
    const list = workbook([sheet('S', { A1: 'a,b,c' }, { merges: ['A1:B1', 'E1:F1'] })]);
    const result = after(list, textToColumns(list, at('A1'), { delimiters: [','] })).sheets[0]!;
    expect(cellsOf(result)).toEqual({ A1: 'a', B1: 'b', C1: 'c' });
    expect(result.merges).toEqual(['E1:F1']);
  });
  test('a partial merge blocks the whole output, including after leading empty rows', () => {
    const list = workbook([sheet('S', { A3: 'a,b,c' }, { merges: ['F4:G4'] })]);
    const split = (row: number) => textToColumns(list, at('A1:A3'), { delimiters: [','], to: { row, column: 3 } });
    expect(split(1).ops).toEqual([]);
    expect(split(0).selection.ranges).toBe('D1:F3');
    expect(split(1_048_575).ops).toEqual([]);
  });
  test('skipped fields leave a merge alone', () => {
    const list = workbook([sheet('S', { A1: 'a,b' }, { merges: ['A1:B1'] })]);
    expect(textToColumns(list, at('A1'), { delimiters: [','], kinds: ['skip', 'skip'] }).ops).toEqual([]);
  });
});

describe('duplicates', () => {
  test('the first of each stays, and those below move up', () => {
    const list = workbook([sheet('S', { A1: 'h', B1: 'n', A2: 'a', B2: 1, A3: 'A', B3: 1, A4: 'b', B4: 2, A5: 'a', B5: 3, D3: 'beside' })]);
    const result = removeDuplicates(list, at('A1:B5'));
    expect(result.removed).toBe(1);
    expect(cellsOf(after(list, result).sheets[0]!)).toEqual({
      A1: 'h', B1: 'n', A2: 'a', B2: 1, A3: 'b', B3: 2, D3: 'beside', A4: 'a', B4: 3,
    });
    expect(removeDuplicates(list, at('A1:B5'), { columns: [0] }).removed).toBe(2);
  });
  test('a table gets shorter, and its totals follow', () => {
    const table = { id: '1', name: 'T', range: 'A1:A5', totals: true, columns: [{ name: 'h' }] };
    const list = workbook([sheet('S', { A1: 'h', A2: 1, A3: 1, A4: 2, A5: 'sum' }, { tables: [table] })]);
    const result = after(list, removeDuplicates(list, at('A2'))).sheets[0]!;
    expect(cellsOf(result)).toEqual({ A1: 'h', A2: 1, A3: 2, A4: 'sum' });
    expect(result.tables![0]!.range).toBe('A1:A4');
  });
  test('nothing moves across the header of a table', () => {
    const table = { id: '1', name: 'T', range: 'A4:A5', columns: [{ name: 'h' }] };
    const list = workbook([sheet('S', { A1: 'x', A2: 'x', A3: 'y', A4: 'h', A5: 1 }, { tables: [table] })]);
    expect(removeDuplicates(list, at('A1:A5'), { header: false }).ops).toEqual([]);
  });
});

test('long wildcard searches find and replace in plain and styled cells without exhausting the regex stack', () => {
  const letters = 'Aa'.repeat(2000);
  const data = workbook([sheet('S', {
    A1: 'one ' + letters + '! end', B1: { value: richText([paragraph([run('one ', {}), run(letters + '!', { bold: true }), run(' end', {})])]) },
  })]);
  const query = { text: 'a*'.repeat(4000) + '!' };
  expect(find(data, at('A1'), { ...query, whole: true })).toHaveLength(0);
  expect(find(data, at('A1'), { ...query, matchCase: true })).toHaveLength(0);
  const edit = replaceAll(data, at('A1'), query, { text: '$1' });
  expect(edit.count).toBe(2);
  const grid = after(data, edit).sheets[0]!.grid;
  expect(grid.cell(0, 0)?.value).toBe('one $1 end');
  expect(grid.cell(0, 1)?.value).toEqual(richText([paragraph([run('one ', {}), run('$1', { bold: true }), run(' end', {})])]));
});
