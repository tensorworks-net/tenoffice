import { describe, expect, test } from 'vitest';
import { plainText } from '../../core/text/text.ts';
import { Calculation } from '../formula/calculation.ts';
import type { ConditionalFormat, Workbook } from '../model.ts';
import { parseRanges } from '../refs.ts';
import { FormulaError } from '../formula/parse.ts';
import { addComment, changeComment, removeComment, replyToComment, resolveComment } from './comments.ts';
import {
  addCondition, changeCondition, clearConditions, conditionsAt, invalidCells, isValid, listOf, orderConditions, removeCondition,
  setValidation, validationsAt, validChoices, type NewValidation,
} from './conditions.ts';
import { after, at, sheet, workbook } from './testing.ts';

const bold = { font: { bold: true } };

describe('conditional formats', () => {
  const book = workbook([sheet('S')]), rule = (formula: string) => ({ type: 'formula', formulas: [formula] }) as const;
  const one = after(book, addCondition(book, at('B2:C5', 'C3'), { rule: rule('=c3>$a$1'), format: bold }));
  const list = (from: Workbook): readonly ConditionalFormat[] => from.sheets[0]!.conditions!;

  test('are written for their first cell, and shown for the active one', () => {
    expect(list(one)).toEqual([{ ranges: 'B2:C5', priority: 1, rule: rule('B2>$A$1'), format: bold }]);
    expect(conditionsAt(one, at('D9'))).toEqual([]);
    expect(conditionsAt(one, at('B4:D9', 'B4'))[0]!.value.rule).toEqual(rule('B4>$A$1'));
  });
  test('a formula that cannot be read is an error', () => expect(() => addCondition(book, at('A1'), { rule: rule('1+*2') })).toThrow(FormulaError));
  test('the last one added is the first in order, which can be changed', () => {
    const two = after(one, addCondition(one, at('B2'), { rule: { type: 'duplicates' } }));
    const order = (from: Workbook) => conditionsAt(from, at('B2')).map(({ item }) => item);
    expect(order(two)).toEqual([1, 0]);
    expect(order(after(two, orderConditions(two, at('B2'), [0, 1])))).toEqual([0, 1]);
    expect(list(after(two, removeCondition(two, at('B2'), 0)))).toMatchObject([{ rule: { type: 'duplicates' } }]);
  });
  test('change, and go from some cells only', () => {
    const red = { font: { color: { rgb: 'FF0000' } } };
    const now = after(one, changeCondition(one, at('A1'), 0, { ranges: 'A1:C5', format: red }));
    expect(list(now)).toEqual([{ ranges: 'A1:C5', priority: 1, rule: rule('A1>$A$1'), format: red }]);
    expect(list(after(one, changeCondition(one, at('B3'), 0, { rule: rule('=b3=1') })))[0]!.rule).toEqual(rule('B2=1'));
    expect(list(after(one, clearConditions(one, at('B2:C2'))))).toMatchObject([{ ranges: 'B3:C5', rule: rule('B3>$A$1') }]);
    expect(list(after(one, clearConditions(one, at('Z1'), true)))).toEqual([]);
  });
  test('have each cell once, however it was selected', () => {
    const made = after(book, addCondition(book, at('A1:B3 B2:C4'), { rule: { type: 'duplicates' } }));
    const [{ ranges } = { ranges: '' }] = list(made), cells = parseRanges(ranges).reduce(
      (sum, { top, left, bottom, right }) => sum + (bottom - top + 1) * (right - left + 1), 0,
    );
    expect(cells).toBe(10);
  });
});

describe('validations', () => {
  const list: NewValidation = { type: 'list', formulas: [listOf(['a', 'b,c'])] };
  const book = workbook([sheet('S', { A1: 1, A2: 12, D1: 'x', D2: 'y' })]);

  test('replace each other, and cells with the same one share it', () => {
    const one = after(book, setValidation(book, at('A1:A3'), { type: 'custom', formulas: ['=B1>0'] }));
    const two = after(one, setValidation(one, at('A2'), list));
    const three = after(two, setValidation(two, at('A2'), { type: 'custom', formulas: ['=B2>0'] }));
    expect(two.sheets[0]!.validations).toEqual([{ ranges: 'A1 A3', type: 'custom', formulas: ['B1>0'] }, { ranges: 'A2', ...list }]);
    expect(three.sheets[0]!.validations).toEqual([{ ranges: 'A1:A3', type: 'custom', formulas: ['B1>0'] }]);
    expect(validationsAt(three, at('A3'))[0]!.value.formulas).toEqual(['B3>0']);
    expect(after(three, setValidation(three, at('A1:A3'), null)).sheets[0]!.validations).toEqual([]);
  });
  test('the choices of a list', () => {
    const typed = after(book, setValidation(book, at('A1'), { type: 'list', formulas: ['"a, b"'] }));
    const cells = after(book, setValidation(book, at('A1'), { type: 'list', formulas: ['=$D$1:$D$3'] }));
    const calculation = new Calculation(cells);
    expect(validChoices(typed, at('A1'))).toEqual(['a', 'b']);
    expect(validChoices(cells, at('A1'), { calculation })).toEqual(['x', 'y']);
    expect(isValid(cells, at('A1'), 'Y', { calculation })).toBe(true);
    expect(isValid(cells, at('A1'), 'z', { calculation })).toBe(false);
  });
  test('a comma or quote within one validation choice survives listOf', () => {
    const items = ['1', '2,3', 'a "quote"', ' b ', 'c\nd'];
    const typed = after(book, setValidation(book, at('A1'), { type: 'list', formulas: [listOf(items)] }));
    expect(validChoices(typed, at('A1'))).toEqual(items);
    expect(isValid(typed, at('A1'), '2,3')).toBe(true);
    expect(isValid(typed, at('A1'), '2')).toBe(false);
  });
  test('what is valid', () => {
    const whole = after(
      book,
      setValidation(book, at('A1:A9'), { type: 'whole', operator: 'between', formulas: ['1', '=$A$1+9'], allowBlank: true }),
    );
    const calculation = new Calculation(whole);
    calculation.calculate();
    expect([1, 10, 11, 1.5, 'x', undefined].map((value) => isValid(whole, at('A2'), value, { calculation }))).toEqual([
      true, true, false, false, false, true,
    ]);
    expect(invalidCells(whole, at('A1'), { calculation })).toEqual([{ row: 1, column: 0 }]);
    const short = after(book, setValidation(book, at('A1'), { type: 'textLength', operator: 'lessThan', formulas: ['3'] }));
    expect(['ab', 'abc'].map((value) => isValid(short, at('A1'), value))).toEqual([true, false]);
    const open = after(book, setValidation(book, at('A3'), { type: 'whole', operator: 'between', formulas: ['1', '=1/0'] }));
    expect(isValid(open, at('A3'), 5, { calculation: new Calculation(open) })).toBe(true);
  });
});

describe('comments', () => {
  const book = workbook([sheet('S', {}, { merges: ['A1:B2'] })]), date = new Date(Date.UTC(2026, 0, 2));
  test('threads have people and answers, and go as a whole', () => {
    const one = after(book, addComment(book, at('B2'), { text: 'Why?', author: 'Ann', date }));
    const two = after(one, addComment(one, at('A1'), { text: 'So.', author: 'Bob' }));
    const [first, second] = two.sheets[0]!.comments!;
    expect(first).toMatchObject({ cell: 'A1', threaded: true, date: '2026-01-02T00:00:00.000' });
    expect([two.people![first!.author!], two.people![second!.author!]]).toEqual(['Ann', 'Bob']);
    expect(second!.parent).toBe(first!.id);
    const three = after(two, replyToComment(two, at('C3'), second!.id, { text: 'I see.', author: 'Ann' }));
    expect(three.sheets[0]!.comments!.map(({ cell, parent }) => [cell, parent])).toEqual([['A1', undefined], ['A1', first!.id], ['A1', first!.id]]);
    const settled = resolveComment(two, at('C3'), second!.id), said = after(two, changeComment(two, at('A1'), first!.id, { text: 'Why not?' })).sheets[0]!.comments![0]!;
    expect([settled.id, after(two, settled).sheets[0]!.comments!.map(({ resolved }) => resolved), plainText(said.text)]).toEqual([second!.id, [true, undefined], 'Why not?']);
    expect(after(two, removeComment(two, at('A1'), first!.id)).sheets[0]!.comments).toEqual([]);
  });
  test('a cell has one note', () => {
    const one = after(book, addComment(book, at('C3'), { text: 'n', author: 'Ann' }, false));
    expect(one.sheets[0]!.comments).toMatchObject([{ cell: 'C3', author: 'Ann' }]);
    expect(addComment(one, at('C3'), { text: 'm' }, false).ops).toEqual([]);
    expect(replyToComment(one, at('C3'), one.sheets[0]!.comments![0]!.id, { text: 'm' })).toMatchObject({ id: '', ops: [] });
  });
});
