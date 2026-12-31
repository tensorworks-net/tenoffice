import { expect, test } from 'vitest';
import { embedded, LINE_BREAK, paragraph, richText, run, type Block, type Embed } from '../../core/text/text.ts';
import type { CellProps, RowProps, Table, TableProps } from '../model.ts';
import { bodiesOf, bodyOf, lay, textsOf, SECTION, wordDocument, type Parts } from './testing.ts';
import type { TableFragment } from './types.ts';

type CellSpec = string | readonly Block[] | { readonly text: string | readonly Block[]; readonly props: CellProps };
const NO_MARGINS = { cellMargins: { start: 0, end: 0 } };

function table(columns: readonly number[],
  rows: readonly (readonly CellSpec[] | { readonly cells: readonly CellSpec[]; readonly props: RowProps })[],
  props: TableProps = {}): Block {
  const made: Table = {
    type: 'table', block: true, columns, props: { ...NO_MARGINS, layout: 'fixed', ...props },
    rows: rows.map((row) => {
      const { cells, props: own } = 'cells' in row ? row : { cells: row, props: {} };
      return { props: own, cells: cells.map((cell) => (typeof cell === 'object' && 'props' in cell
        ? { props: cell.props, content: richText(cell.text) } : { props: {}, content: richText(cell) })) };
    }),
  };
  return made as unknown as Block;
}
const end = paragraph('end');
const layBlocks = (blocks: readonly Block[], parts?: Parts) => lay(wordDocument(blocks, parts));
const places = (blocks: readonly Block[], parts?: Parts): string[][] => bodiesOf(layBlocks(blocks, parts));
const tableOf = (blocks: readonly Block[], page = 0, parts?: Parts): TableFragment =>
  layBlocks(blocks, parts).pages[page]!.bands[0]!.columns[0]!.blocks.find((block) => block.type === 'table')!;
const rowsOf = (count: number, from = 0): string[][] => Array.from({ length: count }, (_, i) => [`r${from + i}`]);

test('cells stand side by side, rows are as high as their highest cell', () => {
  expect(places([table([40, 60], [['a', 'one two three four'], ['b', 'c']]), end])).toEqual([['10,10 a', '50,10 one two',
    '50,20 three four', '10,30 b', '50,30 c', '10,40 end']]);
});

const inColumns = (...blocks: Block[]): Block[] => [
  { type: 'controlStart', block: true, kind: 'richText', columns: { count: 2, gap: 10 } } as never,
  ...blocks, { type: 'controlEnd', block: true } as never,
];

test('a section inside a table cell balances columns and sets the height of its row (tdf#118058)', () => {
  const content = inColumns(paragraph('one'), paragraph('two\vthree\vfour'));
  expect(places([table([90], [[content], ['below']]), end])).toEqual([
    ['10,10 one', '60,10 two', '60,20 three', '60,30 four', '10,40 below', '10,50 end'],
  ]);
});

test('a section of a cell continues on the next page after both columns fill', () => {
  const content = inColumns(...Array.from({ length: 24 }, (_, i) => paragraph(String(i + 1))));
  const pages = places([table([90], [[content]]), end]);
  expect(pages.map((page) => page.length)).toEqual([20, 5]);
  expect(pages[0]?.[10]).toBe('60,10 11');
  expect(pages[1]).toEqual(['10,10 21', '10,20 22', '60,10 23', '60,20 24', '10,30 end']);
  const afterText = places([paragraph('above'), table([90], [[content]]), end]);
  expect(afterText.map((page) => page.length)).toEqual([19, 7]);
  expect(afterText[0]?.[10]).toBe('60,20 10');
  expect(afterText[1]?.[0]).toBe('10,10 19');
});

test('tables have space above and below them if they say so, which goes together with that of paragraphs', () => {
  const blocks = [paragraph('a', { spaceAfter: 5 }), table([50], [['b']], { spaceBefore: 8, spaceAfter: 6 }), paragraph('c', { spaceBefore: 2 })];
  const topsWith = (compatibility: Record<string, boolean>): number[] => layBlocks(blocks, { settings: { defaultTabSize: 36, compatibility } }).pages[0]!.bands[0]!.columns[0]!.blocks.map(({ y }) => y);
  expect(topsWith({})).toEqual([0, 18, 34]);
  expect(topsWith({ doNotUseHTMLParagraphAutoSpacing: true })).toEqual([0, 23, 41]);
});

test('automatic space vanishes at the edges of cells and pages, but not where it is no more than a number', () => { // asked of Word 2021
  const auto = { spaceBefore: 'auto', spaceAfter: 'auto' } as const;
  const tops = (compatibilityMode: string, isFixed = false): (string | undefined)[][] => places([table([50, 50], [[[paragraph('a', auto)], 'b']]), paragraph('c', { ...auto, pageBreakBefore: true })],
    { section: { height: 100 }, settings: { compatibility: { compatibilityMode, ...(isFixed && { doNotUseHTMLParagraphAutoSpacing: true }) } } });
  expect([tops('15'), tops('14')]).toEqual([[['10,10 a', '60,10 b'], ['10,10 c']], [['10,10 a', '60,10 b'], ['10,24 c']]]);
  expect(tops('14', true)).toEqual([['10,15 a', '60,10 b'], ['10,15 c']]);
});

test('cell margins keep the text off the edge of the cell', () => {
  expect(places([table([50, 50], [['a', 'b']], { cellMargins: { start: 6, end: 6, top: 2, bottom: 3 } }),
    end])).toEqual([['16,12 a', '66,12 b', '10,25 end']]);
});

test('a noWrap cell with a fixed width keeps that width while other cells can shrink (TS7b)', () => {
  const text = 'one two one two one', props = { width: 40, noWrap: true };
  const widths = (width: number) => tableOf([table([40, 80], [[{ text, props }, { text: 'right', props: { width: 80 } }]],
    { layout: 'auto', width }), end]).rows[0]!.cells.map((cell) => cell.width);
  expect(widths(120)).toEqual([40, 80]);
  expect(widths(90)).toEqual([40, 50]);
  expect(widths(55)).toEqual([30, 25]);
  const across = table([20, 20, 80], [
    [{ text, props: { ...props, span: 2 } }, 'right'],
    [20, 20, 80].map((width) => ({ text: 'a', props: { width } })),
  ], { layout: 'auto', width: 90 });
  expect(tableOf([across, end]).rows[0]!.cells.map((cell) => cell.width)).toEqual([40, 50]);
});

test('a fitted cell of automatic width uses the grid for short and long text beside it (TS13)', () => {
  for (const text of ['ok', 'one two three four five six seven']) {
    const block = table([40, 60], [[{ text: 'one two three four', props: { fitText: true } }, text]], { layout: 'auto' });
    const [first, second] = tableOf([block, end]).rows[0]!.cells;
    expect(first!.width).toBe(40);
    expect(second!.x).toBe(40);
  }
});

test('fitted cells spread and compress each paragraph to the cell width, with room for its margins', () => {
  const fit = { fitText: true }, text = [paragraph('AB'), paragraph('CDEFGHIJKL')];
  const block = table([40, 60], [[{ text, props: fit }, { text, props: fit }], [text, text]], { cellMargins: { start: 2, end: 2 } });
  const widths = tableOf([block, end]).rows.map(({ cells }) => cells.map(({ content }) =>
    content.blocks.flatMap((part) => part.type === 'paragraph' ? part.layout.lines.map((line) => line.width) : [])));
  expect(widths).toEqual([[[35, 35], [55, 55]], [[10, 35, 15], [10, 50]]]);
});

test('fitted cell text wraps at the smallest scale and breaks remain breaks', () => {
  const fit = { fitText: true };
  const block = table([30, 70], [[{ text: 'a'.repeat(45), props: fit }, { text: 'AB' + LINE_BREAK + 'CDEF', props: fit }]]);
  expect(places([block, end])).toEqual([['10,10 ' + 'a'.repeat(40), '10,20 aaaaa', '40,10 AB', '40,20 CDEF', '10,30 end']]);
});

test('what counts below the text of a cell', () => { // in Word all that is there, in older documents of OpenOffice less
  const props = { spaceAfter: 5, lineSpacing: { multiple: 2 } }, blocks = [table([50], [[[paragraph('a', props)]], ['b']]), end];
  const second = (belowCellText?: 'space' | 'nothing') => places(blocks, { settings: { ...(belowCellText && { olderSpacing: { belowCellText } }) } })[0]![1];
  expect([second(), second('space'), second('nothing')]).toEqual(['10,35 b', '10,25 b', '10,20 b']);
});

test('paragraphs in cells stay in the text, though they speak of a frame', () => { // BusinessCard1_TP10072668.dotx
  const frame = { wrap: 'around', marginX: 9, y: { relativeTo: 'paragraph', align: 'bottom' } } as const;
  expect(places([table([50], [[[paragraph('one'), paragraph('two', { frame }), paragraph('three')]]]), end])).toEqual([['10,10 one', '10,20 two', '10,30 three', '10,40 end']]);
});

test('rows go on on the next page, header rows are repeated there', () => {
  const header = { cells: ['head'], props: { header: true } };
  expect(textsOf(layBlocks([table([100], [header, ...rowsOf(12)]), end]))).toEqual([['head', ...rowsOf(9).flat()],
    ['head', ...rowsOf(3, 9).flat(), 'end']]);
});

test('a cell merged over several header rows is repeated with them', () => {
  const header = { header: true }, rows = [{ cells: [{ text: 'both', props: { merge: 'start' } }, 'up'], props: header },
    { cells: [{ text: '', props: { merge: 'continue' } }, 'down'], props: header }, ...rowsOf(10).map((row) => [...row, ''])] as const;
  const [, second] = places([table([50, 50], rows), end]);
  expect(second!.slice(0, 4)).toEqual(['10,10 both', '60,10 up', '60,20 down', '10,30 r8']);
});

test('a merged header that reaches the body continues across pages without duplicate text', () => { // word-stops-tables.docx RW10
  const rows: Parameters<typeof table>[1] = Array.from({ length: 4 }, (_, i) => ({ cells: [
    { text: i ? '' : lines(16), props: { merge: i ? 'continue' : 'start' } }, `row ${i + 1}`,
  ], props: { header: i < 2 } }));
  const body = textsOf(layBlocks([paragraph('above'), table([50, 50], rows), end]));
  expect(body.map((page) => page.length)).toEqual([1, 6, 11, 4]);
  expect(body.flat().filter((text) => text.startsWith('row '))).toEqual(['row 1', 'row 2', 'row 3', 'row 4']);
  expect(body.flat().filter((text) => text.startsWith('l'))).toEqual(lines(16).split('\v'));
});

test('header rows go to the next page together, also if there are no others', () => {
  const headers = Array.from({ length: 4 }, (_, i) => ({ cells: [`h${i}`], props: { header: true } })),
    before = paragraph('1\v2\v3\v4\v5\v6\v7');
  expect(textsOf(layBlocks([before, table([100], headers), end]))[1]).toEqual(['h0', 'h1', 'h2', 'h3', 'end']);
  expect(textsOf(layBlocks([before, table([100], [...headers, ['row']]), end]))[1]).toEqual(['h0', 'h1', 'h2', 'h3', 'row', 'end']);
});

test('a row breaks across pages, unless it is told not to', () => {
  const tall = 'one two three four five six seven eight', before = rowsOf(8);
  expect(textsOf(layBlocks([table([50], [...before, [tall]]), end]))[1]).toEqual(['five six', 'seven', 'eight', 'end']);
  expect(textsOf(layBlocks([table([50], [...before, { cells: [tall], props: { cantSplit: true } }]),
    end]))[1]).toEqual(['one two', 'three four', 'five six', 'seven', 'eight', 'end']);
});

test('the line below a table takes room, also below a last row of an exact height', () => { // asked Word with 80 tables
  const below = (height: RowProps['height']) => places([table([100], [['a'], { cells: ['b'], props: { height } }], { borders: { bottom: { style: 'single', width: 6 } } }), paragraph('end')])[0];
  expect(below({ points: 20, rule: 'atLeast' })).toEqual(['10,10 a', '10,20 b', '10,46 end']);
  expect(below({ points: 20, rule: 'exactly' })).toEqual(['10,10 a', '10,20 b', '10,46 end']);
});

test('row heights: at least, or exactly', () => {
  const { rows } = tableOf([table([100], [{ cells: ['a'], props: { height: { points: 25, rule: 'atLeast' } } },
    { cells: ['one two three four five six'], props: { height: { points: 12, rule: 'exactly' } } }]), end]);
  expect(rows.map(({ y, height }) => [y, height])).toEqual([[0, 25], [25, 12]]);
});

test('the border above a row comes on top of a height it has at least, not of an exact one', () => {
  const borders = { top: { style: 'single', width: 4 } }, row = (rule: 'atLeast' | 'exactly') =>
    ({ cells: [{ text: 'a', props: { borders } }], props: { height: { points: 25, rule } } });
  expect(tableOf([table([100], [row('atLeast'), row('exactly')]), end]).rows.map(({ height }) => height)).toEqual([29, 25]);
});

test('a line thinner than half a point makes no row higher', () => {
  const row = (width: number) => [{ text: 'a', props: { borders: { top: { style: 'single', width } } } }];
  expect(tableOf([table([100], [row(0.25), row(0.5)]), end]).rows.map(({ height }) => height)).toEqual([10, 10.5]);
});

test('before Word 2013 the margins of the cells come on top of a height a row has at least, and the lower ones of an exact one', () => {
  const rows = (compatibilityMode: string) => tableOf([table([100], (['atLeast', 'exactly'] as const).map((rule) =>
    ({ cells: [{ text: 'a', props: { margins: { top: 3, bottom: 2 } } }], props: { height: { points: 25, rule } } }))), end], 0,
  { settings: { compatibility: { compatibilityMode } } }).rows.map(({ height }) => height);
  expect(rows('14')).toEqual([30, 27]);
  expect(rows('15')).toEqual([25, 25]);
});

test('a merged cell reaches over the rows below, which grow for it if need be', () => {
  const { rows } = tableOf([table([50, 50], [[{ text: 'one two three four five six', props: { merge: 'start' } }, 'a'],
    [{ text: '', props: { merge: 'continue' } }, 'b']]), end]);
  expect(rows.map(({ height, cells }) => [height, cells.length])).toEqual([[10, 2], [20, 1]]);
  expect(rows[0]!.cells[0]).toMatchObject({ y: 0, height: 30 });
});

test('space between cells, and as much at the edges of the table', () => {
  const [page] = places([table([30, 40], [['a', 'b'], ['c', 'd']], { cellSpacing: 2 }), end]);
  expect(page).toEqual(['14,14 a', '42,14 b', '14,28 c', '42,28 d', '10,42 end']);
  expect(places([table([20, 20], [['wwwwww', 'b']], { cellSpacing: 2, layout: 'auto' }), end])[0]!.slice(0, 2)).toEqual(['14,14 wwwwww', '48,14 b']);
});

test('Word leaves the space between cells out of their share of a wider or narrower table', () => {
  const columns = [60, 120, 180], row = columns.map((width) => ({ text: 't', props: { width } }));
  const placed = (props: TableProps, compatibilityMode = '15') => tableOf([table(columns, [row],
    { cellMargins: { start: 5, end: 10 }, cellSpacing: 6, ...props }), end], 0,
  { section: { width: 488 }, settings: { compatibility: { compatibilityMode } } });
  const widths = (props: TableProps) => {
    const { edges } = placed(props).grid;
    return edges.slice(1).map((x, i) => x - edges[i]!);
  };
  // Word 2021's saved grid, to the nearest twip.
  expect(widths({})).toEqual([78, 132, 198]);
  expect(widths({ width: 360 })).toEqual([expect.closeTo(71.25, 1), 116, expect.closeTo(172.75, 1)]);
  for (const layout of ['fixed', 'auto'] as const) {
    const props = { layout, width: { percent: 1 } };
    expect(widths(props)).toEqual([88, 152, 228]);
    expect(placed(props, '14')).toMatchObject({ x: -17, width: 507 });
    expect(placed({ ...props, rtl: true }, '14')).toMatchObject({ x: -16, width: 495 });
  }
  expect(placed({ align: 'end' }, '14')).toMatchObject({ x: 77, width: 408 });
});

test('right-to-left columns keep physical left and right cell margins', () => {
  const positions = (compatibilityMode: string, align: 'start' | 'end') => places([table([30, 30], [['a', 'b']],
    { rtl: true, align, cellMargins: { start: 2, end: 6 } }), end], { settings: { compatibility: { compatibilityMode } } })[0]!.slice(0, 2);
  expect(positions('15', 'start')).toEqual(['82,10 a', '52,10 b']);
  expect(positions('14', 'start')).toEqual(['84,10 a', '54,10 b']);
  expect(positions('14', 'end')).toEqual(['40,10 a', '10,10 b']);
});

test('text at the middle or bottom of a cell', () => {
  const cell = (verticalAlign: CellProps['verticalAlign']) => ({ text: 'x', props: { verticalAlign } });
  const row = { cells: [cell('top'), cell('center'), cell('bottom')], props: { height: { points: 30, rule: 'exactly' as const } } };
  expect(places([table([30, 30, 30], [row]), end])[0]!.slice(0, 3)).toEqual(['10,10 x', '40,20 x', '70,30 x']);
});

test('spans, and columns left out before the first cell', () => {
  expect(places([table([20, 30, 50], [[{ text: 'ab', props: { span: 2 } }, 'c'], { cells: ['d'], props: { columnsBefore: 2 } }]),
    end])[0]).toEqual(['10,10 ab', '60,10 c', '60,20 d', '10,30 end']);
});

test('widths by content, by percent and evenly', () => {
  const widths = (props: TableProps, cells: readonly CellSpec[], columns = [10, 10]) =>
    tableOf([table(columns, [cells], props), end]).rows[0]!.cells.map(({ width }) => Math.round(width));
  expect(widths({ layout: 'auto' }, ['abcdefgh', 'ab'])).toEqual([40, 10]);
  expect(widths({ layout: 'auto', width: { percent: 1 } }, ['a', 'b'], [30, 30])).toEqual([50, 50]);
});

test('until Word 2010 tables stand out by the margins of their cells, but not those in cells', () => {
  const props: TableProps = { layout: 'auto', width: { percent: 1 }, cellMargins: { start: 5, end: 5 } };
  const spans = (compatibilityMode: string) => {
    const layout = lay(wordDocument([table([50], [[[table([50], [['b']], props), paragraph('')]]], props), end],
      { settings: { compatibility: { compatibilityMode } } }));
    const outer = layout.pages[0]!.bands[0]!.columns[0]!.blocks[0] as TableFragment;
    const inner = outer.rows[0]!.cells[0]!.content.blocks[0] as TableFragment;
    return [outer, inner].map((one) => [one.x, one.width]);
  };
  expect([spans('14'), spans('15')]).toEqual([[[-5, 110], [0, 100]], [[0, 100], [0, 90]]]);
});

test('alignment, indent, and columns from the right', () => {
  const x = (props: TableProps) => tableOf([table([20, 20], [['a', 'b']], props), end]).x;
  expect([x({}), x({ align: 'center' }), x({ align: 'end' }), x({ indent: 15 })]).toEqual([0, 30, 60, 15]);
  expect(places([table([20, 40], [['a', 'b']], { rtl: true }), end])[0]!.slice(0, 2)).toEqual(['90,10 a', '50,10 b']);
});

test('a table in a cell', () => {
  expect(places([table([20, 80], [['a', [table([30, 30], [['b', 'c']]), paragraph('d')]]]), end])).toEqual([['10,10 a', '30,10 b',
    '60,10 c', '30,20 d', '10,30 end']]);
});

test('text goes around a table that floats', () => {
  const floating = table([40], [['T']],
    { floating: { x: { relativeTo: 'margin', align: 'right' }, y: { relativeTo: 'paragraph', offset: 0 } } });
  expect(places([floating, paragraph('one two three four')])).toEqual([['10,10 one two', '10,20 three four', '70,10 T']]);
});

test('a row that is higher than a page goes on until it is done', () => {
  const text = Array.from({ length: 25 }, (_, i) => paragraph(`p${i}`));
  const layout = layBlocks([table([100], [[text]]), end]);
  expect(layout.pages.map((page) => bodyOf(page).length)).toEqual([10, 10, 6]);
});

test('turned text wraps to the height of its row, which only other text makes higher than one line', () => { // word-table-formats.docx VT1 to VT3
  const turned = { text: 'abcd ef', props: { direction: 'up' } } as const;
  const { rows } = tableOf([table([50, 50], [[turned, 'one two three'], [turned, turned]]), end]);
  expect(rows.map(({ height }) => height)).toEqual([20, 10.35]);
  expect(rows[0]!.cells[0]!.content.blocks[0]).toMatchObject({ layout: { lines: [{ start: 0 }, { start: 5 }] } });
});

test('since Word 2013 a row breaks only where the paragraphs in it may', () => {
  const before = paragraph(Array.from({ length: 9 }, (_, i) => `l${i}`).join('\v'));
  const pages = (text: string, mode: string) =>
    textsOf(layBlocks([before, table([50, 50], [['x', text]]), end],
    { settings: { compatibility: { compatibilityMode: mode } } })).map((page) => page.length);
  expect(pages('a\vb\vc', '15')).toEqual([9, 5]);
  expect(pages('a\vb\vc', '14')).toEqual([11, 3]);
  expect(pages('a\nb\nc', '15')).toEqual([11, 3]);
});

test('a row also breaks for the space below its text, which takes the last line along', () => { // floattable-split.docx
  const cell = (spaceAfter: number) => ['one', 'two'].map((text) => paragraph(text, { spaceAfter }));
  const pages = (spaceAfter: number) => textsOf(layBlocks([paragraph(Array.from({ length: 7 }, (_, i) => `l${i}`).join('\v')),
    table([50], [[cell(spaceAfter)]]), end])).map((page) => page.filter((line) => !/^l\d/.test(line)));
  expect(pages(4)).toEqual([['one', 'two'], ['end']]);
  expect(pages(6)).toEqual([['one'], ['two', 'end']]);
});

test('a row does not break above the least height it has', () => {
  const before = paragraph(Array.from({ length: 7 }, (_, i) => `l${i}`).join('\v'));
  const pages = (points: number) =>
    textsOf(layBlocks([before, table([50], [{ cells: ['a\nb\nc\nd'], props: { height: { points, rule: 'atLeast' } } }]),
    end])).map((page) => page.length);
  expect(pages(25)).toEqual([10, 2]);
  expect(pages(35)).toEqual([7, 5]);
});

test('a split row takes the space below the last paragraph on each page, the rest of the gap on the next', () => { // 0330-doc.doc
  const cell = (spaceBefore: number, spaceAfter: number) => ['a', 'b', 'c'].map((text) => paragraph(text, { spaceBefore, spaceAfter }));
  const above = paragraph(Array.from({ length: 7 }, () => 'x').join('\v'), { spaceAfter: 5 });
  const row = [cell(0, 3), cell(3, 0), cell(3, 3), cell(5, 2)];
  const pages = places([above, table([25, 25, 25, 25], [row]), end]);
  expect(pages[0]!.slice(7)).toEqual(['10,85 a', '35,88 a', '60,88 a', '85,90 a']);
  expect(pages[1]!.filter((line) => line.endsWith(' b'))).toEqual(['10,10 b', '35,13 b', '60,10 b', '85,13 b']);
});

test.each(['14', '15'])('a split inside a cell preserves automatic spacing in mode %s', (compatibilityMode) => { // 0412-docx.docx
  const auto = { spaceBefore: 'auto', spaceAfter: 'auto' } as const;
  const above = paragraph(Array.from({ length: 6 }, () => 'x').join('\v'));
  const row = [
    [paragraph('a'), paragraph('b', auto), paragraph('c')],
    [paragraph('d', auto), paragraph('e', auto), paragraph('f')],
    [paragraph('g'), paragraph('h', auto)],
  ];
  const [first, second] = places([above, table([30, 30, 30], [row]), end], { settings: { compatibility: { compatibilityMode } } });
  expect(first!.slice(6)).toEqual(['10,70 a', '40,70 d', '70,70 g', '70,94 h']);
  expect(second!.slice(0, 4)).toEqual(['10,24 b', '10,48 c', '40,10 e', '40,34 f']);
});

const IN_TEXT: TableProps['floating'] = { x: { relativeTo: 'margin', align: 'right' },
  y: { relativeTo: 'paragraph', offset: 5 } }, ON_PAGE: TableProps['floating'] = { ...IN_TEXT, y: { relativeTo: 'page', offset: 85 } };
const lines = (count: number): string => Array.from({ length: count }, (_, i) => `l${i}`).join('\v');

test('a floating table goes on at the top of the next page, and the text after it with the last of it', () => {
  const [first, second] = places([paragraph(lines(7)), table([40], rowsOf(4), { floating: IN_TEXT }), paragraph('one two three four')]);
  expect(first!.slice(7)).toEqual(['70,85 r0', '70,95 r1']);
  expect(second).toEqual(['10,10 one two', '10,20 three four', '70,10 r2', '70,20 r3']);
});

test('the position of a floating table on its paragraphs in DOC does not keep its rows together', () => { // 0352-doc.doc
  const first = (keep: boolean) => {
    const rows = rowsOf(4).map(([text], i) => [[paragraph(text!, { frame: IN_TEXT, keepWithNext: i === 1 && keep })]]);
    return places([paragraph(lines(7)), table([40], rows, { floating: IN_TEXT }), end])[0]!.slice(7);
  };
  expect(first(false)).toEqual(['70,85 r0', '70,95 r1']);
  expect(first(true)).toEqual(['70,85 r0']);
});

test('a table at the top of the page can leave its last row with the following paragraph', () => {
  const kept = table([80], [['first'], [[paragraph('last', { keepWithNext: true })]]]);
  const below = paragraph(lines(9), { keepLines: true });
  expect(textsOf(layBlocks([kept, below]))).toEqual([['first'], ['last', ...lines(9).split('\v')]]);
});

test('header rows stay together where the table begins since Word 2013, but not before', () => { // 0794-doc.doc, by the pages that Word counted
  const headers = Array.from({ length: 12 }, (_, i) => ({ cells: [`h${i}`], props: { header: true } })), above = paragraph(['1', '2', '3', '4', '5', '6', '7'].join(LINE_BREAK));
  const pages = (mode: string) => textsOf(layBlocks([above, table([100], [...headers, ['row']]), end], { settings: { compatibility: { compatibilityMode: mode } } }));
  expect(pages('14')).toEqual([
    ['1', '2', '3', '4', '5', '6', '7', 'h0', 'h1', 'h2'], ['h3', 'h4', 'h5', 'h6', 'h7', 'h8', 'h9', 'h10', 'h11', 'row'], ['end']]);
  expect(pages('15')[0]).toEqual(['1', '2', '3', '4', '5', '6', '7']); // tdf58944-repeating-table-header.docx
});

test('header rows are not divided, before Word 2013 wherever they are', () => {
  const four = 'a\vb\vc\vd', head = { header: true }, pages = (mode: string, rows: Parameters<typeof table>[1]) =>
    textsOf(layBlocks([paragraph('one\vtwo\vthree'), table([100], rows), end], { settings: { compatibility: { compatibilityMode: mode } } })).map((page) => page.length);
  const high = { cells: [four], props: head };
  expect([pages('14', [[four], high, high]), pages('15', [[four], high, high])]).toEqual([[7, 9], [9, 7]]);
  expect([pages('14', [high, high, high]), pages('15', [high, high, high])]).toEqual([[7, 9], [3, 8, 5]]);
});

test('a page that has no room beside the header rows is without them', () => {
  const header = { cells: ['1\v2\v3\v4\v5\v6\v7\v8'], props: { header: true } };
  const pages = (props: RowProps) => textsOf(layBlocks([table([100], [header, { cells: ['a\vb\vc'], props }, { cells: ['d\ve\vf'], props }])])).map((page) => page.length);
  expect(pages({ cantSplit: true })).toEqual([8, 6]);
});

test('a repeated header too tall for any page leaves the next page to the table body', () => { // RW5b, RW18
  const high = { cells: ['header'], props: { header: true, height: { points: 120, rule: 'exactly' } } } as const;
  const laid = layBlocks([paragraph('above'), table([80], [high, ['first'], ['last']]), end]);
  expect(textsOf(laid)).toEqual([['above'], ['header'], ['first', 'last'], ['end']]);
});

test('an overlong row kept together starts on the next page even in columns', () => { // RW11, RW19a, RW19b
  const section = { columns: { count: 2, gap: 10 } };
  const pages = (cell: CellSpec, props: RowProps = {}) => textsOf(layBlocks([
    paragraph(lines(5)), table([40], [{ cells: [cell], props }]), end,
  ], { section })).map((body) => body.length);
  expect(pages(lines(12), { cantSplit: true })).toEqual([5, 10, 3]);
  expect(pages([paragraph(lines(12), { keepLines: true })])).toEqual([5, 10, 3]);
  expect(pages('tall', { height: { points: 120, rule: 'exactly' } })).toEqual([5, 1, 1]);
  expect(pages(lines(8), { cantSplit: true })).toEqual([14]);
});

test('a table keeps its grid when it continues in a narrower column', () => { // word-watertight-stops.docx SP16
  const columns = { count: 2, gap: 10, widths: [{ width: 60, gap: 10 }, { width: 30, gap: 0 }] };
  const block = table([30, 30], Array.from({ length: 12 }, () => ['a', 'b']), { layout: 'auto', width: { percent: 1 } });
  const [first] = layBlocks([block, end], { section: { columns } }).pages;
  const widths = first!.bands[0]!.columns.map(({ blocks }) => blocks.find((one) => one.type === 'table')!.width);
  expect(widths).toEqual([60, 60]);
});

test('lines that are kept together take their row to the next page, since Word 2013', () => { // word-rules2.docx Q3a
  const above = paragraph(['1', '2', '3', '4', '5', '6', '7'].join(LINE_BREAK)), kept = [paragraph(['a', 'b', 'c', 'd'].join(LINE_BREAK), { keepLines: true, widowControl: false })];
  const pages = (mode: string) => textsOf(layBlocks([above, table([100], [[kept]]), end], { settings: { compatibility: { compatibilityMode: mode } } }));
  expect(pages('15').map((page) => page.length)).toEqual([7, 5]);
  expect(pages('14').map((page) => page.length)).toEqual([10, 2]);
});

test('text goes beside a floating table where it has a quarter of an inch, in all versions', () => { // measured: 24 is enough also where the table goes on on the next page
  const beside = (width: number, mode: string) => places([table([width], rowsOf(1), { floating: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 } } }), paragraph('one')],
    { settings: { compatibility: { compatibilityMode: mode } } })[0]!.find((line) => line.endsWith('one'));
  expect([beside(81, '15'), beside(83, '15'), beside(81, '14'), beside(83, '14')]).toEqual(['91,10 one', '10,20 one', '91,10 one', '10,20 one']);
});

test('a floating table separates the space between paragraphs and text clears its borders', () => { // word-floats3.docx H9, H10
  const side = { style: 'single', width: 2 };
  const beside = table([40], rowsOf(3), { borders: { start: side, end: side },
    floating: { x: { relativeTo: 'margin', align: 'left' }, margin: { end: 5 } } });
  expect(places([paragraph('above', { spaceAfter: 7 }), beside, paragraph('below', { spaceBefore: 12 })])).toEqual([
    ['10,10 above', '57,39 below', '12,27 r0', '12,37 r1', '12,47 r2'],
  ]);
});

test('a floating table that forbids overlap goes beside the first when there is room', () => { // word-floats3.docx H14
  const side = { style: 'single', width: 2 };
  const at = (offset: number, width: number) => table([width], rowsOf(2), { borders: { start: side, end: side },
    floating: { x: { relativeTo: 'margin', align: 'left' }, y: { relativeTo: 'paragraph', offset }, margin: { end: 5 }, overlap: false } });
  const across = (width: number) => places([at(0, width), at(6, width), end])[0];
  expect(across(30)).toEqual(['85,10 end', '12,10 r0', '12,20 r1', '50,16 r0', '50,26 r1']);
  expect(across(65)).toEqual(['82,10 end', '12,10 r0', '12,20 r1', '12,30 r0', '12,40 r1']);
});

test('until Word 2010 it is the text in a floating table that is placed, not its border', () => { // measured in the modes 11, 12, 14 and 15
  const margins = { start: 10, end: 20 }, at = (mode: string, x: object) => places([table([60], [['T']], { cellMargins: margins, floating: { x: { relativeTo: 'column', ...x }, y: { relativeTo: 'paragraph', offset: 0 } } } as TableProps), end],
    { settings: { compatibility: { compatibilityMode: mode } } })[0]!.find((line) => line.endsWith('T'));
  const all = [{ offset: 0 }, { offset: 10 }, { align: 'left' }, { align: 'center' }, { align: 'right' }];
  expect(all.map((x) => at('14', x))).toEqual(['10,10 T', '20,10 T', '10,10 T', '45,10 T', '80,10 T']);
  expect(all.map((x) => at('15', x))).toEqual(['20,10 T', '30,10 T', '20,10 T', '40,10 T', '60,10 T']);
});

test('header rows are repeated in tables that float too', () => {
  const header = { cells: ['head'], props: { header: true } };
  const [, second] = places([paragraph(lines(7)), table([40], [header, ...rowsOf(4)], { floating: IN_TEXT }), end]);
  expect(second!.filter((line) => line.startsWith('70,'))).toEqual(['70,10 head', '70,20 r1', '70,30 r2', '70,40 r3']);
});

test('a long floating table repeats its header and places the final paragraph after its last row', () => {
  const header = { cells: ['head'], props: { header: true } };
  const pages = places([table([100], [header, ...rowsOf(310)], { floating: { ...IN_TEXT, y: { relativeTo: 'paragraph', offset: 0 } } }), end]);
  expect(pages).toHaveLength(35);
  expect(pages.every((page) => page.includes('10,10 head'))).toBe(true);
  expect(pages.flat().filter((line) => line.includes(' r')).map((line) => line.split(' ')[1])).toEqual(rowsOf(310).flat());
  expect(pages.at(-1)).toContain('10,60 end');
});

test('text goes on beside a floating table that is broken, if the document wants it so', () => {
  const settings = { compatibility: { compatibilityMode: '15', allowTextAfterFloatingTableBreak: '1' } };
  const at = (rows: number, text: string) => places([paragraph(lines(7)), table([40], rowsOf(rows), { floating: IN_TEXT }), paragraph(text)],
    { settings }).map((page) => page.filter((line) => !/ l\d$/.test(line)));
  expect(at(4, 'one two three four five six')).toEqual([['10,80 one two', '10,90 three four', '10,100 five six', '70,85 r0', '70,95 r1'],
    ['70,10 r2', '70,20 r3']]);
  expect(at(4, 'one two three four five six seven eight')[1]).toEqual(['10,10 five six', '10,20 seven eight', '70,10 r2', '70,20 r3']);
});

test('what is left of a floating table as wide as the page has the page to itself', () => {
  const settings = { compatibility: { compatibilityMode: '15', allowTextAfterFloatingTableBreak: '1' } };
  const pages = places([paragraph(lines(7)), table([100], rowsOf(13), { floating: IN_TEXT }), paragraph('end')], { settings });
  expect(pages.map((page) => page.length)).toEqual([9, 10, 2]);
  expect(pages[2]!.at(0)).toBe('10,20 end');
});

test('a floating table of which not even a row fits goes to the next page whole, unless it has a place on the page', () => {
  const pages = (floating: TableProps['floating']) =>
    places([paragraph(lines(10)), table([40], rowsOf(2), { floating }), paragraph('one')]).map((page) =>
    page.filter((line) => /[re]\d?$/.test(line)));
  expect(pages(IN_TEXT)).toEqual([[], ['10,10 one', '70,15 r0', '70,25 r1']]);
  expect(pages({ ...ON_PAGE, y: { relativeTo: 'page', offset: 105 } })).toEqual([['70,105 r0'], ['10,10 one', '70,10 r1']]);
});

test('in older documents a table placed on the page is broken at its edge, not at the margin', () => {
  const rows = (compatibilityMode: string) => places([table([40], rowsOf(4), { floating: ON_PAGE }), paragraph('')],
    { settings: { compatibility: { compatibilityMode } } }).map((page) => page.filter((line) => line.includes('r')).length);
  expect(rows('15')).toEqual([2, 2]);
  expect(rows('14')).toEqual([3, 1]);
});

test('a floating table that is not to be broken goes to the next page whole, and runs off that if it is higher', () => {
  const settings = { defaultTabSize: 36, compatibility: { doNotBreakWrappedTables: true } };
  const rows = (count: number) => places([paragraph(lines(7)), table([40], rowsOf(count), { floating: IN_TEXT }), paragraph('')], { settings })
    .map((page) => page.filter((line) => line.includes(' r')).length);
  expect(rows(4)).toEqual([0, 4]);
  expect(rows(13)).toEqual([0, 13]); // do-not-break-wrapped-tables.docx
});

test('the margins above and below the text are the largest of the row, also those of a merged cell that goes on in it', () => { // word-merged-cell-margins.docx
  const with_ = (text: string, top: number, bottom: number, props: object = {}) => ({ text, props: { margins: { top, bottom }, ...props } });
  const { rows } = tableOf([table([50, 50], [[with_('a', 7, 0), with_('b', 0, 3)], [with_('c', 4, 0, { merge: 'start' }), 'd'], [with_('', 6, 6, { merge: 'continue' }), 'e']]), end]);
  expect(rows.map(({ height }) => height)).toEqual([20, 14, 22]);
  expect(rows[0]!.cells.map(({ content }) => content.y)).toEqual([7, 7]);
});

test('text stands beside a thick border, not under half of it', () => { // word-table-formats.docx BC7 and BC8
  const border = { style: 'single', width: 6 }, props = { borders: { start: border, end: border }, margins: { start: 2, end: 4 } };
  expect(tableOf([table([50], [[{ text: 'a', props }]]), end]).rows[0]!.cells[0]!.content).toMatchObject({ x: 3, width: 43 });
});

test('with space between them cells have their borders inside, on top of the margins', () => { // word-stops-table-borders.docx TB5
  const line = { style: 'single', width: 2 }, borders = { top: line, bottom: line, start: line, end: line };
  const { rows } = tableOf([table([50], [[{ text: 'a', props: { borders, margins: { start: 3, end: 3 } } }]], { cellSpacing: 1, borders }), end]);
  expect(rows[0]!.height).toBe(10 + 2 * 2 + 2 * (2 + 2)); // the text, the cell's own lines, and the table's with the space beside it
  expect(rows[0]!.cells[0]).toMatchObject({ x: 2, y: 4, content: { x: 5, y: 2 } });
});

test('a row has room for the thickest border a cell asks for, also if another one is drawn', () => { // word-stops-table-borders.docx TB3d
  const plain = { style: 'single', width: 1 }, dotted = { style: 'dotted', width: 3 };
  const { rows } = tableOf([table([50], [[{ text: 'a', props: { borders: { bottom: plain } } }], [{ text: 'b', props: { borders: { top: dotted } } }]]), end]);
  expect(rows.map(({ height }) => height)).toEqual([10, 13]);
});

test('a bottom border can share the next row’s top margin, but its own top border cannot', () => { // tdf121623.rtf
  const first = [{ text: 'a', props: { borders: { bottom: { style: 'single', width: 2 } } } }];
  const second = (top: number, width: number) => [{ text: 'b', props: { margins: { top }, borders: { top: { style: 'single', width } } } }];
  for (const [top, width, room] of [[3, 0, 3], [3, 0.5, 3.5], [0.75, 0.5, 2], [0.75, 2, 2.75]] as const) {
    const row = tableOf([table([50], [first, second(top, width)]), end]).rows[1]!;
    expect(row.height).toBe(10 + room);
    expect(row.cells[0]!.content.y).toBe(room);
  }
});

test('the mark at the end of a cell counts for nothing if the cell says so', () => { // word-table-formats.docx HM1 and HM3
  const cell = (text: string) => ({ text, props: { hideMark: true, margins: { top: 2, bottom: 1 } } });
  const { rows } = tableOf([table([50], [[cell('')], [cell('a')]]), end]);
  expect(rows.map(({ height }) => height)).toEqual([3, 13]);
});

test('a hidden cell mark leaves room for a nested floating table on every page', () => { // 0339-docx.docx
  const floating = { y: { relativeTo: 'paragraph' } } as const;
  const outer = (count: number) => table([100], [[{
    text: [table([100], rowsOf(count), { floating }), paragraph('')], props: { hideMark: true },
  }]]);
  expect(places([outer(3), end])[0]!.at(-1)).toBe('10,40 end');
  const pages = textsOf(layBlocks([paragraph('above'), outer(12), end]));
  expect(pages.map((page) => page.filter((line) => /^r\d+$/.test(line)))).toEqual([
    rowsOf(9).flat(), rowsOf(3, 9).flat(),
  ]);
  expect(pages[1]!.at(-1)).toBe('end');
});

test('from Word 2013 on the borders of a floating table stand within its place', () => { // floating-table-caption.docx
  const start = { style: 'single', width: 3 }, cell = { text: 'r', props: { borders: { start } } };
  const across = (compatibilityMode: string) => places([table([40], [[cell]], { floating: { ...IN_TEXT, x: { relativeTo: 'margin', offset: 20 } } }), paragraph('')],
    { settings: { compatibility: { compatibilityMode } } })[0]!.filter((line) => line.includes('r'));
  expect(across('15')).toEqual(['33,15 r']); // and the text beside the border, which is wider than the cell's margin
  expect(across('14')).toEqual(['31.5,15 r']);
});

test('the footnotes of a floating table are at the bottom of its page', () => {
  const note = embedded({ type: 'footnote', id: '1', content: richText('note') } as never);
  const { pages } = layBlocks([table([40], [[[paragraph([run('x'), note])]]], { floating: IN_TEXT }), end]);
  expect(pages[0]!.notes.map(({ content }) => content.y)).toEqual([100]);
});

test('the empty paragraph that ends a cell takes no room after a table, but one with a bookmark does in Writer', () => {
  const heightWith = (last: Block, settings: Parts['settings']) => tableOf([table([60], [[[table([50], [['a']]), last]]]), end], 0, { settings }).height, marked = paragraph([embedded({ type: 'bookmarkStart', id: '1', name: 'x' } as unknown as Embed)]);
  expect([undefined, { textRules: 'writer' } as const].map((settings) => [heightWith(paragraph(), settings), heightWith(marked, settings)])).toEqual([[10, 10], [9.95, 19.9]]); // in Writer in dots of a printer
  expect(heightWith(paragraph(), { olderSpacing: { lineAtCellEnd: true } })).toBe(20);
});

test('text goes around a floating table in the footer', () => {
  const footer = richText([table([100], [['f']], { floating: { y: { relativeTo: 'page', offset: 90 } } }), paragraph('')]);
  const pages = places([paragraph(lines(10))], { headers: { f: footer }, section: { footers: { default: 'f' }, marginBottom: 10 } });
  expect(pages.map((page) => page.length)).toEqual([8, 2]);
});

test('a moved or deleted paragraph mark at the end of a cell leaves an ordinary paragraph', () => { // TC-table-rowDND.docx
  const revision = { author: 'a' }, cell = (mark: object) => [{ ...paragraph('a', { spaceAfter: 2 }), mark }];
  const rows = [[cell({ movedFrom: revision })], [cell({ deleted: revision })], [cell({ hidden: true })], ['b']];
  const document = wordDocument([table([100], rows, { style: 'Grid' })], {
    defaults: { character: { size: 10 }, paragraph: { spaceAfter: 8 } },
    styles: { Grid: { type: 'table', name: 'Grid', paragraph: { spaceAfter: 0 } } },
  });
  expect(bodiesOf(lay(document, { markup: 'final' }))).toEqual([['10,10 a', '10,28 a', '10,46 a', '10,58 b']]);
  expect(bodiesOf(lay(document, { markup: 'all' }))).toEqual([['10,10 a', '10,22 a', '10,34 a', '10,46 b']]);
});

test('rows that were inserted or deleted: colored, or left out of the view they do not belong to', () => {
  const revision = { author: 'a' },
    blocks = [table([100], [['a'], { cells: ['new'], props: { inserted: revision } },
    { cells: ['old'], props: { deleted: revision } }]), end];
  const seen = (markup: 'all' | 'final' | 'original') => {
    const layout = lay(wordDocument(blocks), { markup }), found = layout.pages[0]!.bands[0]!.columns[0]!.blocks[0]!;
    return found.type === 'table' && found.rows.map(({ row, height }) =>
      (height ? found.format.rows[row]!.cells[0]!.shading !== undefined : undefined));
  };
  expect(seen('all')).toEqual([false, true, true]);
  expect(seen('final')).toEqual([false, false, undefined]);
  expect(seen('original')).toEqual([false, undefined, false]);
});

test('letters of East Asia stand upright in cells that run down, and in all cells of a section that does', () => {
  const upright = (direction?: 'down', section?: 'down') => {
    const cell = { text: '\u7532', props: { ...(direction && { direction }) } }, format = layBlocks([table([50], [[cell]]), end],
      { section: { ...(section && { direction: section }) } }).pages[0]!.bands[0]!.columns[0]!.blocks[0]!;
    return format.type === 'table' && format.format.rows[0]!.cells[0]!.vertical;
  };
  expect([upright(), upright('down'), upright(undefined, 'down')]).toEqual([undefined, 'eastAsian', 'eastAsian']);
});

test('a table without rows takes no room, and a cell without a paragraph is empty', () => { // what a stranger may put into a shared document
  const none: Table = { ...(table([40], [['a']]) as Table), rows: [] };
  expect(places([none, end])).toEqual([['10,10 end']]);
  const whole = table([40, 60], [['a', 'b'], ['c', 'd']]) as Table, [first, second] = whole.rows;
  const rows = [first!, { ...second!, cells: [{ ...second!.cells[0]!, content: { blocks: [] } }, second!.cells[1]!] }];
  expect(places([{ ...whole, rows } as Table, end])).toEqual([['10,10 a', '50,10 b', '50,20 d', '10,30 end']]);
});

test('breaks of pages and columns are nothing in a cell, not even the end of a line', () => { // 0599-docx.docx, 0970-docx.docx
  expect(places([table([50, 50], [['a\fb', '\f'], ['c\x0e', 'd']]), end])).toEqual([['10,10 ab', '60,10', '10,20 c', '60,20 d', '10,30 end']]);
});

test('space between paragraphs of one style is left out before and after a table too', () => { // asked Word with ten tables
  const styles = { N: { type: 'paragraph', name: 'Normal', default: true }, A: { type: 'paragraph', name: 'A' } } as const;
  const own = (style: string) => ({ style, spaceBefore: 5, spaceAfter: 5, contextualSpacing: true });
  const around = (first: string, after: string) => places([paragraph('a', own('A')), table([50], [[[paragraph('b', { style: first })]]]), paragraph('c', own(after))], { styles })[0];
  expect(around('A', 'A')).toEqual(['10,15 a', '10.5,25 b', '10,40 c']);
  expect(around('N', 'A')).toEqual(['10,15 a', '10.5,30 b', '10,45 c']);
  expect(around('A', 'N')).toEqual(['10,15 a', '10.5,25 b', '10,35 c']); // a row ends with a mark in the default style
});

test('repeated header rows have their own lines on every page, and below them there is room for the line there', () => { // asked Word with 16 tables
  const line = (width: number) => ({ style: 'single', width }) as const, header = { cells: [{ text: 'head', props: { borders: { top: line(1), bottom: line(4) } } }], props: { header: true } };
  const second = (mode: string, own: number) => {
    const rows = Array.from({ length: 12 }, (_, i) => [{ text: `r${i}`, props: { borders: { top: line(own) } } }]);
    return places([table([100], [header, ...rows])], { settings: { compatibility: { compatibilityMode: mode } } })[1]!.slice(0, 3).map((place) => Number(/,(\S+)/.exec(place)![1]));
  };
  expect(second('12', 1)).toEqual([11, 25, 36]);
  expect(second('15', 1)).toEqual([11, 22, 33]); // in modern documents its text stands over the header's line
  expect([second('12', 6), second('15', 6)]).toEqual([[11, 27, 43], [11, 27, 43]]);
});

test('the end of a section right after a table beside the text stays behind it, and until Word 2010 takes no room below text', () => { // asked Word with 86 documents
  const lastOf = (mode: string, top: number, ...above: Block[]) => places([...above, table([100], [['T']], { floating: { x: { relativeTo: 'margin', offset: 0 }, y: { relativeTo: 'page', offset: top } } }),
    paragraph('', { section: SECTION }), paragraph(''), paragraph('end')], { section: { start: 'continuous' }, settings: { compatibility: { compatibilityMode: mode } } })[0]!.at(-1);
  expect([lastOf('12', 12), lastOf('15', 12)]).toEqual(['10,32 end', '10,32 end']); // the mark is at 10, and the empty line below the table
  expect([lastOf('12', 10), lastOf('15', 10)]).toEqual(['10,30 end', '10,40 end']);
  expect([lastOf('12', 32, paragraph('a')), lastOf('15', 32, paragraph('a'))]).toEqual(['10,42 end', '10,52 end']);
});

test('the empty paragraph that ends a section is a line below a table since Word 2013', () => {
  const tops = (mode: string) => places([table([100], [['a']]), paragraph('', { section: { ...SECTION, start: 'continuous' } }), paragraph('b')],
    { section: { start: 'continuous' }, settings: { compatibility: { compatibilityMode: mode } } })[0]!.at(-1);
  expect([tops('14'), tops('15')]).toEqual(['10,20 b', '10,30 b']);
});
