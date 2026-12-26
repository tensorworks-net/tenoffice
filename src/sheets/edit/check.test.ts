import { describe, expect, test } from 'vitest';
import { sourceFromCells } from '../../core/chart/cells.ts';
import { createChart } from '../../core/chart/create.ts';
import { applyAll } from '../../core/document/op.ts';
import { plainText, richText } from '../../core/text/text.ts';
import type { CellComment, Sheet, SheetTable, Workbook } from '../model.ts';
import { repair, validate } from './check.ts';
import { cellsOf, sheet, workbook, type Cells } from './testing.ts';

const mended = (book: Workbook): Workbook => applyAll(book, repair(book));
const table = (name: string, range: string, columns: readonly string[], more: Partial<SheetTable> = {}): SheetTable =>
  ({ id: name, name, range, columns: columns.map((column) => ({ name: column })), ...more });
const LIST = { A1: 'a', B1: 'b', A2: 1, B2: 2 };
const one = (cells: Cells, more: Partial<Sheet>, rest?: Partial<Workbook>): Workbook => workbook([sheet('S', cells, more)], rest);
const note = (id: string, words: string, more: Partial<CellComment> = {}): CellComment =>
  ({ id, cell: 'A1', text: richText(words), ...more });
const texts = ({ comments = [] }: Sheet) => comments.map(({ id, parent, text }) => [id, parent, plainText(text)]);

test('a workbook in which nothing is wrong stays as it is', () => {
  const book = one({ ...LIST, D1: { formula: 'A2*2', array: 'D1:D2' }, D2: 4 }, {
    tables: [table('T', 'A1:B2', ['a', 'b'], { filter: { range: 'A1:B2' } })], merges: ['F1:G1', 'F2:F3'],
    validations: ['A1:A5 C1', 'B1:B5'].map((ranges) => ({ ranges, type: 'whole', formulas: ['1'] })),
    links: [{ range: 'A1', link: { url: 'x' } }],
    comments: [note('1', 'x', { threaded: true }), note('2', 'y', { threaded: true, parent: '1' }), note('3', 'z', { cell: 'B1' })],
  }, { names: [{ name: 'N', formula: '1' }, { name: 'N', formula: '2', sheet: 'S' }] });
  expect([...validate(book)]).toEqual([]);
  expect(repair(book)).toEqual([]);
});

describe('put right:', () => {
  test.each<[string, Workbook, (book: Workbook) => unknown, unknown]>([
    ['no sheet', workbook([]), ({ sheets }) => sheets.map(({ name }) => name), ['Sheet1']],
    ['only hidden sheets', workbook([sheet('A', {}, { state: 'hidden' }), sheet('B', {}, { state: 'veryHidden' })]),
      ({ sheets }) => sheets.map(({ state }) => state), [undefined, 'veryHidden']],
    ['sheets of one id and name', workbook([sheet('A'), sheet('A'), sheet('A')]),
      ({ sheets }) => sheets.map(({ id, name }) => [id, name]), [['A', 'A'], ['A-2', 'A (2)'], ['A-3', 'A (3)']]],
    ['names', one({}, {}, { names: [
      { name: 'Rate', formula: '1' }, { name: 'rate', formula: '2' }, { name: 'RATE', formula: '1' },
      { name: 'Lost', formula: '1', sheet: 'gone' },
    ] }), ({ names }) => names, [{ name: 'Rate', formula: '1' }, { name: 'rate2', formula: '2' }]],
    ['tables of one name, each formula with its own', one({
      ...LIST, D1: 'a', D2: '=T[[#This Row],[e]]', E1: 'e', E2: 5, G1: '=SUM(T[a])',
    }, {
      tables: [table('T', 'A1:B2', ['a', 'b']), table('T', 'D1:E2', ['a', 'e'])],
    }), ({ sheets: [s] }) => [s!.tables!.map(({ name }) => name), cellsOf(s!)['D2'], cellsOf(s!)['G1']],
    [['T', 'T2'], '=T2[[#This Row],[e]]', '=SUM(T[a])']],
    ['tables over each other', one({ ...LIST, C1: 'c', C2: 3, E1: '=SUM(U[c])' }, {
      tables: [table('T', 'A1:B2', ['a', 'b']), table('U', 'B1:C2', ['b', 'c'])],
    }), ({ sheets: [s] }) => [s!.tables!.length, cellsOf(s!)['E1']], [1, '=SUM($C$2)']],
    ['more columns than are named', one({ ...LIST, C1: 'c' }, { tables: [table('T', 'A1:C2', ['a', 'b'])] }),
      ({ sheets: [s] }) => s!.tables![0]!.columns, [{ name: 'a' }, { name: 'b' }, { name: 'c' }]],
    ['fewer columns than are named', one(LIST, { tables: [table('T', 'A1:B2', ['a', 'b', 'c'])] }),
      ({ sheets: [s] }) => s!.tables![0]!.columns, [{ name: 'a' }, { name: 'b' }]],
    ['columns of one name', one({ ...LIST, B1: 'a', D1: '=SUM(T[a])' }, { tables: [table('T', 'A1:B2', ['a', 'a'])] }),
      ({ sheets: [s] }) => [s!.tables![0]!.columns, cellsOf(s!)['B1'], cellsOf(s!)['D1']],
      [[{ name: 'a' }, { name: 'a2' }], 'a2', '=SUM(T[a])']],
    ['a table without rows', one({ A1: 'a', B1: 'b', A3: 'below' }, { tables: [table('T', 'A1:B1', ['a', 'b'])] }),
      ({ sheets: [s] }) => s!.tables![0]!.range, 'A1:B2'],
    ['a filter over a table', one(LIST, { tables: [table('T', 'A1:B2', ['a', 'b'])], filter: { range: 'A1:C9' } }),
      ({ sheets: [s] }) => s!.filter, undefined],
    ['merged cells', one(LIST, { tables: [table('T', 'A1:B2', ['a', 'b'])], merges: ['D1:E2', 'E2:F3', 'F3:G4', 'B2:C2', 'H1'] }),
      ({ sheets: [s] }) => s!.merges, ['D1:E2', 'F3:G4']],
    ['validations', one({}, { validations: [
      { ranges: 'A1:A3 A2:A4', type: 'whole', formulas: ['1'] }, { ranges: 'A3:A6', type: 'custom', formulas: ['A3>1'] },
      { ranges: 'A2', type: 'date', formulas: ['1'] },
    ] }), ({ sheets: [s] }) => s!.validations,
    [{ ranges: 'A1:A3 A4', type: 'whole', formulas: ['1'] }, { ranges: 'A5:A6', type: 'custom', formulas: ['A5>1'] }]],
    ['links', one({}, { links: [{ range: 'A1:A3', link: { url: 'x' } }, { range: 'A2', link: { url: 'y' } }] }),
      ({ sheets: [s] }) => s!.links,
      [{ range: 'A1', link: { url: 'x' } }, { range: 'A3', link: { url: 'x' } }, { range: 'A2', link: { url: 'y' } }]],
    ['two notes', one({}, { comments: [note('1', 'one'), note('2', 'two'), note('3', 'three')] }), ({ sheets: [s] }) => texts(s!),
      [['1', undefined, 'one\ntwo\nthree']]],
    ['two threads and a note', one({}, { comments: [
      note('1', 'note'), note('2', 'thread', { threaded: true }), note('3', 'other', { threaded: true }),
      note('4', 'answer', { threaded: true, parent: '3' }), note('5', 'to nothing', { threaded: true, parent: '0' }),
    ] }), ({ sheets: [s] }) => texts(s!), [['1', '2', 'note'], ['2', undefined, 'thread'], ['3', '2', 'other'], ['4', '2', 'answer']]],
    ['a pivot table over a table', one({ A1: 'a', B1: 'b' }, {
      tables: [{ id: '1', name: 'Table1', range: 'A1:B4', columns: [{ name: 'a' }, { name: 'b' }] }],
      pivots: [{ name: 'P1', range: 'B3:C5', cache: '1' }, { name: 'P2', range: 'C1:D3', cache: '1' }, { name: 'P3', range: 'D3:E5', cache: '1' }],
    }), ({ sheets: [s] }) => s!.pivots!.map(({ name }) => name), ['P2', 'P3']], // over another pivot table Excel opens it
    ['formulas that fill the same cells', one({
      A1: { formula: 'C1:C3', array: 'A1:A3' }, A2: '=1', A3: { formula: 'D1:D3', array: 'A3:A5', value: 7 },
      B4: { formula: 'E1', array: 'B3:B9' },
    }, {}), ({ sheets: [s] }) => cellsOf(s!), { A1: { formula: 'C1:C3', array: 'A1:A3' }, A3: 7, B4: { formula: 'E1', array: 'B4' } }],
  ])('%s', (_, book, read, expected) => {
    expect([...validate(book)]).not.toEqual([]);
    const now = mended(book);
    expect(read(now)).toEqual(expected);
    expect([...validate(now)]).toEqual([]);
    expect(repair(now)).toEqual([]);
  });
});

test('put right: a chart in a group whose axes are gone', () => {
  const cells = [['', 'a'], ['x', 1], ['y', 2]].map((row) => row.map((value) => ({ value })));
  const chart = { ...createChart('column', sourceFromCells(cells)), axes: [] }, frame = { x: 0, y: 0, width: 9, height: 9 };
  const group = { type: 'group', id: '1', inner: frame, children: [{ type: 'chart', id: '2', chart }] } as const;
  const book = one({}, { drawings: [{ anchor: frame, drawing: group }] }), now = mended(book);
  expect([...validate(book)]).not.toEqual([]);
  expect([...validate(now)]).toEqual([]);
  expect(now.sheets[0]!.drawings![0]!.drawing).toMatchObject({ children: [{ chart: { axes: [{}, {}] } }] });
});
