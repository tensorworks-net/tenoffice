import { expect, test } from 'vitest';
import type { ConditionalRule, Scalar, Workbook } from '../../model.ts';
import { parseRange } from '../../refs.ts';
import { Calculation } from '../../formula/calculation.ts';
import { environment, workbookOf } from '../testing.ts';
import { type CellConditions, conditionsIn } from './rules.ts';

const MARK = { font: { bold: true } };
const at = (value: string) => ({ type: 'number' as const, value });

// What one rule makes of values in a column, by row.
function judge(values: readonly (Scalar | undefined)[], ...rules: readonly ConditionalRule[]): (CellConditions | undefined)[] {
  const cells = Object.fromEntries(values.flatMap((value, i) => (value === undefined ? [] : [[`A${i + 1}`, value] as const])));
  const workbook = workbookOf({ cells, conditions: rules.map((rule, i) => ({ ranges: `A1:A${values.length}`, priority: i + 1, format: { ...MARK, number: String(i) }, rule })) });
  const source = conditionsIn(workbook, 0, parseRange('A1:C100')!, { ...environment, cells: new Calculation(workbook), now: new Date(2026, 6, 15) });
  return values.map((value, row) => source?.(row, 0, value));
}
const marked = (values: readonly (Scalar | undefined)[], rule: ConditionalRule): number[] => judge(values, rule).flatMap((found, i) => (found ? [i] : []));

test('comparisons with constants', () => {
  expect(marked([1, 5, 9, 'x', undefined], { type: 'cell', operator: 'greaterThan', formulas: ['4'] })).toEqual([1, 2, 3]); // text is more than any number
  expect(marked([1, 5, 9], { type: 'cell', operator: 'between', formulas: ['9', '5'] })).toEqual([1, 2]);
  expect(marked(['Yes', 'no'], { type: 'cell', operator: 'equal', formulas: ['"yes"'] })).toEqual([0]);
});

test('TRUE is 1 only where the file is an OpenDocument', () => {
  const book = workbookOf({ cells: { A1: true }, conditions: [{ ranges: 'A1', priority: 1, format: MARK, rule: { type: 'cell', operator: 'equal', formulas: ['1'] } }] });
  const isMarked = (workbook: Workbook): boolean => conditionsIn(workbook, 0, parseRange('A1')!, { ...environment, cells: new Calculation(workbook) })?.(0, 0, true) !== undefined;
  expect(isMarked(book)).toBe(false);
  expect(isMarked({ ...book, dialect: 'opendocument' })).toBe(true);
});

test('formulas are read as from the first cell of the range', () => {
  expect(marked([1, 2, 3, 4], { type: 'formula', formulas: ['A1>2'] })).toEqual([2, 3]);
});

test('with several ranges the first cell is that at the top left of all, whatever their order', () => {
  const workbook = workbookOf({ cells: { A1: 1, A2: 9, A5: 9 }, conditions: [{ ranges: 'A5 A1:A2', priority: 1, format: MARK, rule: { type: 'formula', formulas: ['A1>2'] } }] });
  const source = conditionsIn(workbook, 0, parseRange('A1:A5')!, { ...environment, cells: new Calculation(workbook) })!;
  expect([0, 1, 4].map((row) => source(row, 0, undefined) !== undefined)).toEqual([false, true, true]);
});

test('duplicates, whatever the case', () => {
  expect(marked(['a', 'b', 'A', 1, 1, undefined], { type: 'duplicates' })).toEqual([0, 2, 3, 4]);
  expect(marked(['a', 'b', 'A'], { type: 'unique' })).toEqual([1]);
});

test('top, bottom and average', () => {
  const values = [5, 1, 4, 2, 3];
  expect(marked(values, { type: 'top', rank: 2 })).toEqual([0, 2]);
  expect(marked(values, { type: 'top', rank: 40, percent: true, bottom: true })).toEqual([1, 3]);
  expect(marked(values, { type: 'average' })).toEqual([0, 2]);
  expect(marked(values, { type: 'average', below: true, orEqual: true })).toEqual([1, 3, 4]);
});

test('text, blanks and errors', () => {
  const values: (Scalar | undefined)[] = ['Apple pie', '', undefined, { error: '#N/A' }, 7];
  expect(marked(values, { type: 'text', operator: 'contains', text: 'PIE' })).toEqual([0]);
  expect(marked(values, { type: 'blanks' })).toEqual([1, 2]);
  expect(marked(values, { type: 'errors' })).toEqual([3]);
});

test('dates around today', () => {
  const today = 46_218;                              // 15 July 2026, a Wednesday
  expect(marked([today, today - 1, today - 6, today - 7], { type: 'date', period: 'last7Days' })).toEqual([0, 1, 2]);
  expect(marked([today - 3, today + 3, today + 4], { type: 'date', period: 'thisWeek' })).toEqual([0, 1]);
  expect(marked([today - 15, today + 16, today + 17], { type: 'date', period: 'thisMonth' })).toEqual([1]);
});

test('the first of two rules wins, and may be the last', () => {
  const rule: ConditionalRule = { type: 'cell', operator: 'greaterThan', formulas: ['0'] };
  expect(judge([1], rule, rule)[0]!.format!.number).toBe('0');
});

test('a scale of three colors', () => {              // the median is 62.5, so 75 is a third of the way from it to the end
  const colors = judge([0, 50, 75, 100], {
    type: 'scale',
    stops: [{ at: { type: 'min' }, color: { rgb: 'FF0000' } }, { at: { type: 'percentile', value: '50' }, color: { rgb: 'FFFF00' } }, { at: { type: 'max' }, color: { rgb: '00FF00' } }],
  })
    .map((found) => (found?.format?.fill?.type === 'pattern' && found.format.fill.color && 'rgb' in found.format.fill.color ? found.format.fill.color.rgb : undefined));
  expect(colors).toEqual(['FF0000', 'FFCC00', 'AAFF00', '00FF00']);
});

test('bars begin at zero where there are negative numbers', () => {
  const bars = judge([-10, 0, 30], { type: 'bar', min: { type: 'autoMin' }, max: { type: 'autoMax' }, color: { rgb: '0000FF' } }).map((found) => found?.bar && [found.bar.from, found.bar.to]);
  expect(bars).toEqual([[0, 0.25], [0.25, 0.25], [0.25, 1]]);
});

test('icons by thresholds, also turned around', () => {
  const rule: ConditionalRule = { type: 'icons', set: '3Arrows', thresholds: [{ type: 'percent', value: '0' }, { type: 'percent', value: '33' }, { type: 'percent', value: '67' }] };
  expect(judge([0, 50, 100], rule).map((found) => found?.icon?.icon)).toEqual([0, 1, 2]);
  expect(judge([0, 50, 100], { ...rule, reverse: true }).map((found) => found?.icon?.icon)).toEqual([2, 1, 0]);
  expect(judge([3, 4], { ...rule, thresholds: [at('0'), at('3'), { ...at('4'), exclusive: true }] }).map((found) => found?.icon?.icon)).toEqual([1, 1]);
});

