import { expect, test } from 'vitest';
import { applyAll } from '../../../core/document/op.ts';
import type { BorderLine } from '../../../core/text/properties.ts';
import type { WordDocument } from '../../model.ts';
import { at, document, done, table, tableIn } from '../testing.ts';
import { autoFit, distributeColumns, resizeColumn, setBorders, setCellProps, setColumnWidth, setRowProps, tableAt } from './look.ts';

const line: BorderLine = { style: 'single', width: 1 };
const three = document([table([['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']])]), here = at(three, '|a');
const borders = (value: WordDocument): string[][] => tableIn(value).rows.map(({ cells }) => cells.map(({ props }) => Object.keys(props.borders ?? {}).map((side) => side.slice(0, 1)).sort().join('')));

test('shading, for a rectangle of cells', () => {
  const after = done(three, setCellProps(three, at(three, '[b', 'f]'), { shading: { fill: { rgb: '00FF00' } } })).document;
  expect(tableIn(after).rows.map(({ cells }) => cells.map(({ props }) => ('shading' in props ? 1 : 0)))).toEqual([[0, 1, 1], [0, 1, 1], [0, 0, 0]]);
});

test('lines around a cell are on both sides of its edges', () => {
  expect(borders(done(three, setBorders(three, at(three, '|e'), 'outside', line)).document)).toEqual([['', 'b', ''], ['e', 'best', 's'], ['', 't', '']]);
  expect(borders(done(three, setBorders(three, at(three, '[a', 'e]'), 'inside', line)).document)).toEqual([['be', 'bs', ''], ['et', 'st', ''], ['', '', '']]);
});

test('lines for the whole table are its own, and no longer those of its cells', () => {
  const some = done(three, setBorders(three, at(three, '|e'), 'outside', line)).document;
  const after = done(some, setBorders(some, at(some, '[a', 'i]'), 'all', null)).document;
  expect(Object.keys(tableIn(after).props.borders!)).toHaveLength(6);
  expect(borders(after).flat().join('')).toBe('');
});

test('widths: of a column, of the edge between two, and all alike', () => {
  const columns = (value: WordDocument) => tableIn(value).columns;
  expect(columns(done(three, setColumnWidth(three, at(three, '|b'), 50)).document)).toEqual([100, 50, 100]);
  expect(columns(applyAll(three, resizeColumn(three, here, ['body', 0], 0, 30).ops))).toEqual([130, 70, 100]);
  expect(columns(applyAll(three, resizeColumn(three, here, ['body', 0], 0, 500).ops))).toEqual([190, 10, 100]);
  expect(columns(applyAll(three, resizeColumn(three, here, ['body', 0], 2, 50).ops))).toEqual([100, 100, 150]);
  const uneven = document([table([['a', 'b']], {}, [50, 150])]);
  expect(columns(done(uneven, distributeColumns(uneven, at(uneven, '|a'))).document)).toEqual([100, 100]);
});

test('cells with a width of their own follow the columns', () => {
  const start = document([table([[{ text: 'a', props: { span: 2, width: 200 } }], [{ text: 'b', props: { width: 100 } }, 'c']])]);
  const after = done(start, setColumnWidth(start, at(start, '|b'), 60)).document;
  expect(tableIn(after).rows.map(({ cells }) => cells.map(({ props }) => props.width))).toEqual([[160], [60, undefined]]);
});

test('as wide as the page', () => {
  const after = tableIn(done(three, autoFit(three, at(three, '|a'), 'window')).document);
  expect([after.props.width, after.columns, after.rows[0]!.cells[0]!.props.width]).toEqual([{ percent: 1 }, [156, 156, 156], { percent: 1 / 3 }]);
});

test('rows that are headings, and what a cell looks like with its style', () => {
  const after = done(three, setRowProps(three, at(three, '|a'), { header: true })).document;
  expect(tableAt(after, at(after, '|a'))).toMatchObject({ row: { header: true }, cell: { margins: { start: 5.4 } } });
  expect(tableAt(document('x'), { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } })).toBeUndefined();
});
