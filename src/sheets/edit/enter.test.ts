import { describe, expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { richText } from '../../core/text/text.ts';
import { Calculation } from '../formula/calculation.ts';
import { FormulaError } from '../formula/parse.ts';
import type { Cell, Workbook } from '../model.ts';
import { editableText, enterText, enterValue, toggleBoxes, type EnterOptions } from './enter.ts';
import { readFormula, toLocal } from './formulas.ts';
import { after, at, cellsOf, sheet, workbook } from './testing.ts';

const book = workbook([sheet(
  'S',
  {
    A1: 1, B1: { value: 5, format: { number: '0%' } }, C1: { value: 45000, format: { number: 'm/d/yyyy' } },
    D1: { value: 'x', format: { number: '@' } },
  },
)]);
const enter = (text: string, where = 'A5', options: EnterOptions = {}, from: Workbook = book) =>
  cellsOf(after(from, enterText(from, at(where), text, options)).sheets[0]!);

describe('what is typed becomes', () => {
  test.each<[string, string, unknown]>([
    ['12', 'A5', 12], ['1/2/2024', 'A5', { value: 45293, format: { number: 'm/d/yyyy' } }], [
      '7', 'B1', { value: 0.07, format: { number: '0%' } },
    ],
    ['1/2/2024', 'B1', { value: 45293, format: { number: '0%' } }], ['0123', 'D1', { value: '0123', format: { number: '@' } }],
    ["'12", 'A5', { value: '12', format: { quotePrefix: true } }], ['a\nb', 'A5', { value: 'a\nb', format: { align: { wrap: true } } }], [
      '=sum(a1:a3', 'A5', '=SUM(A1:A3)',
    ],
    ['=B1+1', 'A5', { formula: 'B1+1', format: { number: '0%' } }], ['=c1-c1', 'A5', '=C1-C1'], [
      '=C1+A1', 'A5', { formula: 'C1+A1', format: { number: 'm/d/yyyy' } },
    ],
    ['TRUE', 'A5', true], ['', 'A1', undefined],
  ])('%j in %s', (text, where, result) => expect(enter(text, where)[where]).toEqual(result));
});

test('a formula that cannot be read is not entered', () => {
  expect(() => enterText(book, at('A5'), '=1+*2')).toThrow(FormulaError);
  expect(() => readFormula('1+*2', book)).toThrow();
});

test('into all selected cells formulas go as copies, and into merged ones once', () => {
  const merged = workbook([sheet('S', {}, { merges: ['B1:B2'] })]);
  expect(cellsOf(after(merged, enterText(merged, at('A1:B2'), '=C1', { all: true })).sheets[0]!)).toEqual({
    A1: '=C1', B1: '=D1', A2: '=C2',
  });
});

test('under a merged cell means that cell', () => {
  const merged = workbook([sheet('S', { A1: 1 }, { merges: ['A1:B2'] })]);
  expect(cellsOf(after(merged, enterText(merged, at('A1:B2', 'B2'), '5')).sheets[0]!)).toEqual({ A1: 5 });
  expect(editableText(merged, at('A1:B2', 'B2'))).toBe('1');
});

test('an array formula fills its range, and is not changed in part', () => {
  const array = after(book, enterText(book, at('A5:A6'), '=A1:A2*2', { array: true }));
  expect(cellsOf(array.sheets[0]!)['A5']).toEqual({ formula: 'A1:A2*2', array: 'A5:A6' });
  expect(enterText(array, at('A6'), '1').ops).toEqual([]);
});

test('an array in a whole column starts at the top even when only a later cell was in use', () => {
  const old = workbook([sheet('S', { B5: '=A5', B8: { value: 8, format: { number: '0%' } } })]);
  expect(enter('=A:A*2', 'B:B', { array: true }, old)).toEqual({
    B1: { formula: 'A:A*2', array: 'B:B' }, B8: { format: { number: '0%' } },
  });
});

test('as in Excel, an array cannot be entered over merged cells, even over the whole merge', () => {
  const merged = workbook([sheet('S', { B1: 1, B3: 2 }, { merges: ['B1:C2'] })]);
  for (const range of ['B1', 'B1:C3', 'C1:C3']) {
    expect(enterText(merged, at(range), '=D1:D3*3', { array: true }).ops).toEqual([]);
  }
});

test('formulas that may have several results spill', () => {
  const calculation = new Calculation(book);
  calculation.calculate();
  expect(enter('=A1:B1*2', 'A5', { calculation })['A5']).toEqual({ formula: 'A1:B1*2', dynamic: true });
  expect(enter('=SUM(A1:B1)', 'A5', { calculation })['A5']).not.toHaveProperty('dynamic');
});

test('in other countries', () => { // whose words are not at hand: there are none for Italian
  expect(enter('1,5', 'A5', { locale: 'it-IT' })['A5']).toBe(1.5);
  expect(enter('=sum(1,5;A1)&"a;b"', 'A5', { locale: 'it-IT' })['A5']).toBe('=SUM(1.5,A1)&"a;b"');
  expect(toLocal('SUM(1.5,{1,2;3,4},T[a,b])', 'it-IT')).toBe('SUM(1,5;{1\\2;3\\4};T[a,b])');
  expect(readFormula('SUM(1,5;{1\\2;3\\4};T[a,b])', book, 'it-IT')).toBe('SUM(1.5,{1,2;3,4},T[a,b])');
});

test.each<[Cell, string]>([
  [{ value: 1234.5 }, '1234.5'], [{ value: 0.075, format: { number: '0%' } }, '7.5%'], [
    { value: 45293, format: { number: 'd-mmm' } }, '1/2/2024',
  ],
  [{ value: 45293.5, format: { number: 'd-mmm' } }, '1/2/2024 12:00 PM'], [{ value: 0.75, format: { number: 'h:mm' } }, '6:00 PM'], [
    { value: '12', format: { quotePrefix: true } }, "'12",
  ],
  [{ formula: 'A1+1' }, '=A1+1'], [{ value: { error: '#N/A' } }, '#N/A'], [{ value: false }, 'FALSE'], [{ value: 0.1 + 0.2 }, '0.3'],
])('%j is edited as %s, which entered again gives the same', (cell, text) => {
  const one = workbook([sheet('S', { A1: cell })]);
  expect(editableText(one, at('A1'))).toBe(text);
  expect(enterText(one, at('A1'), text).ops).toEqual([]);
});

test('text without formatting is plain text again', () => {
  const formatted = richText([{ type: 'paragraph', props: {}, content: [{ text: 'a', props: { bold: true } }] }] as never);
  expect(cellsOf(after(book, enterValue(book, at('A1'), richText('plain'))).sheets[0]!)['A1']).toBe('plain');
  expect(cellsOf(after(book, enterValue(book, at('A1'), formatted)).sheets[0]!)['A1']).toEqual(formatted);
});

test('boxes are all ticked, or all not', () => {
  const box = { format: { checkbox: true } };
  const boxes = workbook([sheet('S', { A1: { value: false, ...box }, A2: { value: true, ...box }, A3: 3 })]);
  const ticked = after(boxes, toggleBoxes(boxes, at('A1:A3')));
  expect(cellsOf(ticked.sheets[0]!)).toEqual({ A1: { value: true, ...box }, A2: { value: true, ...box }, A3: 3 });
  expect(cellsOf(after(ticked, toggleBoxes(ticked, at('A1:A2'))).sheets[0]!)['A2']).toEqual({ value: false, ...box });
});

test('an address becomes a link', () => {
  const linked = after(book, enterText(book, at('A5'), 'www.example.com', { links: true }));
  expect(linked.sheets[0]!.links).toEqual([{ range: 'A5', link: { url: 'http://www.example.com' } }]);
});

describe('beside a table', () => {
  const table = {
    id: '1', name: 'T', range: 'A1:B3', columns: [{ name: 'a' }, { name: 'b', formula: 'T[@a]*2' }],
    filter: { range: 'A1:B3' },
  };
  const from = workbook([sheet('S', { A1: 'a', B1: 'b', A2: 1, A3: 2, D9: '=SUM(T[a])' }, { tables: [table] })]);
  const type = (text: string, where: string) => after(from, enterText(from, at(where), text)).sheets[0]!;

  test('a row below is taken in, with the formulas of its columns', () => {
    const result = type('5', 'A4');
    expect(result.tables).toEqual([{ ...table, range: 'A1:B4', filter: { range: 'A1:B4' } }]);
    expect(cellsOf(result)['B4']).toBe('=T[@a]*2');
  });
  test('but not over merged cells', () => {
    const merged = applyAll(from, [{ path: ['sheets', 0, 'merges'], set: ['A4:B4', 'C2:C3'] }]);
    for (const where of ['A4', 'C2']) expect(after(merged, enterText(merged, at(where), '5')).sheets[0]!.tables).toEqual([table]);
  });
  test('a column on the right gets a name, and a formula in it fills it', () => {
    const result = type('=A2+1', 'C2');
    expect(result.tables![0]).toMatchObject({
      range: 'A1:C3', columns: [{ name: 'a' }, { name: 'b' }, { name: 'Column1', formula: 'A2+1' }],
    });
    expect(cellsOf(result)).toMatchObject({ C1: 'Column1', C2: '=A2+1', C3: '=A3+1' });
  });
  test('a header names its column everywhere, once', () => {
    const result = type('c', 'A1');
    expect(result.tables![0]!.columns).toEqual([{ name: 'c' }, { name: 'b', formula: 'T[@c]*2' }]);
    expect(cellsOf(result)['D9']).toBe('=SUM(T[c])');
    expect(type('unit price', 'A1').tables![0]!.columns[1]!.formula).toBe('T[@[unit price]]*2');
    expect(cellsOf(type('b', 'A1'))['A1']).toBe('b2');
  });
});
