// The widths are those that Word 16 has in its PDFs of the trial documents that are named with them.
import { expect, test } from 'vitest';
import { richText } from '../../core/text/text.ts';
import type { RowProps, TableProps, TableWidth } from '../model.ts';
import { fittedEdges, fixedEdges, narrowedEdges } from './columns.ts';
import type { TableFormat } from './format.ts';

const MARGINS = 10.8, PAGE = 451.3;
// How narrow and how wide a cell can be, what it asks for, and over how many columns it goes.
type Cell = readonly [min: number, max: number, width?: TableWidth, span?: number];
interface Row { readonly cells: readonly Cell[]; readonly props?: RowProps }

const formatOf = (rows: readonly (Row | readonly Cell[])[], props: TableProps = {}, columns: readonly number[] = []): TableFormat => {
  const all = rows.map((row): Row => ('cells' in row ? row : { cells: row }));
  const table = { type: 'table', columns, props, rows: all.map(({ cells, props = {} }) => ({ props, cells: cells.map(([, , width, span]) =>
    ({ props: { ...(width !== undefined && { width }), ...(span && { span }) }, content: richText('') })) })) };
  return { kind: 'table', table, props, rows: table.rows } as unknown as TableFormat;
};
const needsOf = (rows: readonly (Row | readonly Cell[])[], space = 0) => (r: number, c: number) => {
  const row = rows[r]!, [min, max] = ('cells' in row ? row.cells : row)[c]!;
  return { min: min + space, max: max + space, around: MARGINS + space, space };
};
const widthsOf = (edges: readonly number[]): readonly number[] => edges.slice(1).map((edge, i) => edge - edges[i]!);
const fitted = (rows: readonly (Row | readonly Cell[])[], props?: TableProps, room = PAGE): readonly number[] =>
  widthsOf(fittedEdges(formatOf(rows, props), room, PAGE, needsOf(rows)));
// To a quarter of a point, which is as exact as the PDFs are.
const near = (widths: readonly number[]) => widths.map((width) => expect.closeTo(width, 0) as number);

const LONG: Cell = [40.8, 503.8], LONGER: Cell = [40.8, 999.3], ONE: Cell = [27.9, 27.9], TWO_WORDS: Cell = [38.4, 58.2], THREE: Cell = [38.4, 91];

test('columns are as wide as their text, and in a wider table all grow by the same part', () => { // word-autofit A1, A2
  expect(fitted([[ONE, TWO_WORDS, THREE]])).toEqual(near([27.9, 58.2, 91]));
  expect(fitted([[[33, 33], TWO_WORDS, THREE]], { width: { percent: 1 } })).toEqual(near([81.7, 144.2, 225.4]));
});

test('an empty cell narrower than its own margins still has finite edges', () => {
  expect(fitted([[[MARGINS, MARGINS], [MARGINS, MARGINS]]], {}, 5)).toEqual([MARGINS, MARGINS]);
});

test('a gap beyond the grid limit ends at the same column as the grid does', () => {
  const rows: Row[] = [
    { cells: [[24, 24]], props: { columnsAfter: 50_000, widthAfter: 1000 } },
    { cells: [[12, 12]], props: { columnsBefore: 50_000 } },
  ];
  const matched: Row[] = [{ ...rows[0]!, props: { columnsAfter: 1000, widthAfter: 1000 } }, { ...rows[1]!, props: { columnsBefore: 1000 } }];
  expect(fitted(rows, {}, 5000)).toEqual(fitted(matched, {}, 5000));
});

test('the row count of a long table is independent of the maximum argument count', () => {
  const start = formatOf([[ONE]]), rows = 140_000;
  const format = { ...start, rows: Array(rows).fill(start.rows[0]), table: { ...start.table, rows: Array(rows).fill(start.table.rows[0]) } };
  expect(fittedEdges(format, PAGE, PAGE, () => ({ min: 20, max: 34, around: MARGINS, space: 0 }))).toEqual([0, 34]);
});

test('a table with nothing in it has the width it asks for, as far as there is room', () => { // n780563.docx
  expect(fitted([[[0, 0], [0, 0]]], { width: 1440 }, 560)).toEqual([280, 280]);
  expect(fitted([[[0, 0]]], { width: 100 })).toEqual([100]);
});

test('where there is not room for all text, it is shared in proportion to what each has beyond its longest word', () => { // B1
  expect(fitted([[[32.6, 32.6], LONG, LONGER]])).toEqual(near([32.6, 150.5, 268.1]));
});

test('a column that asks for a width has it, but never less than its longest word', () => { // C1, C2, TW1
  expect(fitted([[[24.7, 24.7, 100], LONG, LONGER]])).toEqual(near([100, 128.6, 222.7]));
  expect(fitted([[[76.7, 76.7, 25], LONG]])).toEqual(near([76.7, 374.6]));
  expect(fitted([[[31.5, 51.1, 150], [38.4, 81.4, 301.3]], [[31.5, 51.1, 200], [38.4, 81.4, 251.3]]])).toEqual(near([180.5, 270.8]));
});

test('words that do not fit on the page are broken, all by the same part of their width without the margins', () => { // LW1b, LW6c
  expect(fitted([[[62.3, 62.3], [462.8, 462.8]]])).toEqual(near([54.7, 396.6]));
  expect(fitted([[[66, 66], [461.7, 461.7]]], { width: { percent: 0.5 } })).toEqual(near([57.7, 393.6]));
});

test('a table grows beyond the width it is given for its longest words', () => { // TW15
  expect(fitted([[[133.8, 162.6, 50], [38.4, 110.5, 100]]], { width: 150 })).toEqual(near([133.8, 38.4]));
});

test('an absolute table width lets a single long word run past the page edge, even without cell widths', () => { // TW11 to TW14
  const asked: Cell[][] = [[[38.4, 104.5, 150], [608.3, 637.1, 301.3]]];
  const plain: Cell[][] = [[[38.4, 104.5], [608.3, 637.1]]];
  expect(fitted(asked, { width: PAGE })).toEqual(near([38.4, 608.3]));
  expect(fitted(plain, { width: PAGE })).toEqual(near([38.4, 608.3]));
  expect(fitted(asked, { width: { percent: 1 } })).toEqual(near([29.8, 421.5]));
  expect(fitted(plain)).toEqual(near([29.8, 421.5]));
});

test('an indent takes room from the table', () => { // word-stops-compat2-15 CN8a
  expect(fitted([[[34.6, 42.4], [88.7, 115], [57.6, 916.7]]], {}, PAGE - 36)).toEqual(near([36.6, 95.7, 283]));
});

test('text across columns makes them wider in proportion to what they want', () => { // word-autofit D1, word-probes U1
  expect(fitted([[[40.8, 503.8, undefined, 2], ONE], [[33.4, 33.4], TWO_WORDS, [35, 35]]])).toEqual(near([153.2, 263.1, 35]));
  expect(fitted([[[37.3, 198.6, undefined, 2]], [[27.9, 27.9, 75], TWO_WORDS]])).toEqual(near([111.8, 86.8]));
});

test('a long word across columns, in proportion to the least and the most they want', () => { // TW16, TW18, U1e
  expect(fitted([[[256.8, 256.8, 150, 2], [37.1, 37.1, 50]], [[37.1, 44.9, 50], [37.1, 45.4, 100], [37.1, 37.1, 50]]])).toEqual(near([99.8, 157, 50]));
  expect(fitted([[[309.6, 309.6, 200, 2], [37.1, 60.6, 251.3]], [[37.1, 44.9, 50], [37.1, 45.4, 150], [37.1, 44.2, 251.3]]], { width: PAGE }))
    .toEqual(near([98.4, 211.3, 141.7]));
  expect(fitted([[[226.9, 226.9, undefined, 2]], [ONE, TWO_WORDS]])).toEqual(near([83.1, 143.8]));
});

test('a long word across columns with room to spare: one after the other takes its part', () => { // LW2f, LW2i, LW2c
  const wide: Cell = [57.6, 697.4], less: Cell = [57.6, 488.4];
  expect(fitted([[[165, 165, undefined, 2], [45.5, 45.5]], [wide, wide, [54.4, 54.4]]])).toEqual(near([203.5, 193.4, 54.4]));
  expect(fitted([[[314.6, 314.6, undefined, 3]], [less, less, less]])).toEqual(near([162.8, 148.9, 139.6]));
  expect(fitted([[[186.3, 186.3, undefined, 2], [46.8, 46.8]], [[63.9, 230.5], [113.2, 113.2], [55.7, 55.7]]])).toEqual(near([230.5, 113.2, 55.7]));
});

test('what a wide cell asks for beyond its columns goes to those that ask for nothing, or to the last', () => { // word-probes U1h, TW19
  expect(fitted([[[27.9, 27.9, 300, 2]], [ONE, TWO_WORDS]])).toEqual(near([97.2, 202.8]));
  expect(fitted([[[39, 67.7, 250, 2], [37.1, 60.6, 201.3]], [[37.1, 44.9, 100], [37.1, 45.4, 100], [37.1, 44.2, 251.3]]], { width: PAGE }))
    .toEqual(near([91.9, 135.6, 223.8]));
});

test('a row that begins further in asks for that room', () => { // LW7a
  expect(fitted([[[36.1, 72.7, 150], [36.1, 72.7, 301.3]], { cells: [[36.1, 72.7, 251.3]], props: { columnsBefore: 1, widthBefore: 200 } }], { width: PAGE }))
    .toEqual(near([180.5, 270.8]));
});

test('a later row that cuts across fitted cells leaves the earlier spans their share', () => { // 0330-doc.doc
  const rows: Row[] = [
    { props: { columnsAfter: 1, widthAfter: 107.1 }, cells: [[57.6, 254.25, 'auto', 2], [49, 146.35, 'auto', 2], [68.8, 451.1, 282.9]] },
    { props: { columnsBefore: 1, widthBefore: 48.8 }, cells: [[10.8, 10.8, 101.55, 2], [10.8, 10.8, 442.7, 3]] },
  ];
  const format: TableFormat = { ...formatOf(rows, { width: 593.05 }), autofitToFirstFixedWidthCell: true };
  expect(fittedEdges(format, PAGE, PAGE, needsOf(rows))).toEqual(near([0, 61.05, 122.15, 162.6, 203.05, 485.95, 593.05]));
});

test('the space between cells comes on top of what they ask for', () => { // LW5c
  const rows: Cell[][] = [[[35.4, 72.1, 200], [35.4, 72.1, 301.3]]];
  expect(widthsOf(fittedEdges(formatOf(rows, { width: PAGE }), PAGE, PAGE, needsOf(rows, 9)))).toEqual(near([182.9, 268.4]));
});

test('a fixed layout goes by the cells, and is brought to the width of the table', () => { // TW2, TW4, TW10
  const fixed = (width?: number) => widthsOf(fixedEdges(formatOf([[[0, 0, 100], [0, 0, 251.3]], [[0, 0, 150], [0, 0, 201.3]]],
    { layout: 'fixed', ...(width && { width }) }, [100, 251.3]), PAGE));
  expect(fixed()).toEqual([150, 251.3]);
  expect(fixed(PAGE)).toEqual(near([168.7, 282.6]));
});

test('on a narrow screen columns give way as far as their longest words let them, and then all', () => {
  const rows: Cell[][] = [[[30, 0, 100], [60, 0, 100]]], format = formatOf(rows);
  expect(widthsOf(narrowedEdges(format, [0, 100, 200], 145, needsOf(rows)))).toEqual([65, 80]);
  expect(narrowedEdges(format, [0, 100, 200], 60, needsOf(rows)).at(-1)).toBeCloseTo(60);
});

test('columns that no row has a cell in take no room', () => {
  const row: Row = { cells: [[20, 60], [20, 60]], props: { columnsAfter: 1 } };
  expect(fitted([row, row])).toEqual([...near([60, 60]), 0]);
});
