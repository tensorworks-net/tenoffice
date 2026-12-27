// Tables and sections, written and read again.
import { expect, it } from 'vitest';
import { readCfb, readStream } from '../../core/package/cfb.ts';
import type { Block, Paragraph, RichText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { Table, TableCell, WordDocument } from '../model.ts';
import { read } from './read.ts';
import { RED, cell, paragraph, table, tableOf, text, trip, words } from './testing.ts';
import { write } from './write.ts';

it('writes tables with merged cells, borders, shading and padding', () => {
  const line = { style: 'double', width: 1.5, color: { rgb: '0000FF' } } as const, source = table([
    [cell('wide', { span: 2, shading: { fill: { rgb: 'FFFF00' } }, borders: { bottom: line } }), cell('c', { merge: 'start', verticalAlign: 'center' })],
    [cell('d', { margins: { start: 10 } }), cell('e'), cell('', { merge: 'continue' })],
  ], { props: { align: 'center', borders: { top: line } } });
  const made = tableOf(trip([source, 'after']));
  expect(made.columns).toEqual([100, 50, 200]);
  expect(made.props).toMatchObject({ align: 'center', borders: { top: line } });
  expect(made.rows.map(({ cells }) => cells.map(({ props, content }) => [words(content).join(), props.span ?? 1, props.merge]))).toEqual([
    [['wide', 2, undefined], ['c', 1, 'start']], [['d', 1, undefined], ['e', 1, undefined], ['', 1, 'continue']],
  ]);
  expect(made.rows[0]!.cells[0]!.props).toMatchObject({ shading: { fill: { rgb: 'FFFF00' } }, borders: { bottom: line } });
  expect(made.rows[0]!.cells[1]!.props).toMatchObject({ verticalAlign: 'center' });
  expect(made.rows[1]!.cells[0]!.props).toMatchObject({ margins: { start: 10 } });
});
it('a horizontal merge does not promote an inside line to the outside', () => {
  const source = table([[cell('wide', { borders: { start: RED, end: RED } }), cell('')]], { columns: [80, 80] });
  const data = write(createDocument(text(source, '')));
  // Set the two horizontal merge flags in a two-cell sprmTDefTable. The writer normally combines the cells.
  const at = data.findIndex((b, i) => b === 8 && data[i + 1] === 0xd6 && data[i + 2] === 48 && data[i + 4] === 2);
  expect(at).toBeGreaterThan(0);
  data[at + 11] = data[at + 11]! | 3;
  data[at + 31] = data[at + 31]! | 1;
  const cells = tableOf(read(data)).rows[0]!.cells;
  expect(cells).toHaveLength(1);
  expect(cells[0]!.props.borders).toEqual({ start: RED });
});
it('keeps cells beyond the binary row limit in order on the next rows', () => {
  const cells = Array.from({ length: 127 }, (_, i) => cell(String(i)));
  const source = table([cells, [cell('last')]], { columns: Array<number>(63).fill(6) });
  const { rows } = tableOf(trip([source, 'after']));
  expect(rows.map(({ cells }) => cells.length)).toEqual([63, 63, 1, 1]);
  expect(rows.flatMap(({ cells }) => cells.flatMap(({ content }) => words(content)))).toEqual([...cells.map((_, i) => String(i)), 'last']);
});
it('writes tables that have a style twice, for programs that know them and for others', () => {
  const style = { type: 'table', name: 'Dark', custom: true, table: { borders: { top: { style: 'single', width: 1 } } }, conditions: { firstRow: { cell: { shading: { fill: { rgb: '123456' } } } } } };
  const cell = (props: object): { props: object; content: RichText } => ({ props, content: text(paragraph('a')) }), row = { props: {}, cells: [cell({ width: 50, merge: 'start', verticalAlign: 'center' }), cell({ width: 70, noWrap: true })] };
  const table = { type: 'table', block: true, props: { style: 'Dark', look: { firstRow: true } }, columns: [50, 70], rows: [row] } as never as Block;
  const data = write(createDocument(text(table, paragraph('')), { styles: { ...createDocument().styles, Dark: style } as never }));
  const written = read(data).body.blocks[0] as Table, has = (...bytes: readonly number[]): boolean => Buffer.from(data).includes(Buffer.from(bytes));
  expect(written).toMatchObject({ props: { style: 'Dark' }, columns: [50, 70], rows: [{ cells: row.cells.map(({ props }) => ({ props })) }] });
  expect(written.rows[0]!.cells[0]!.props.shading).toBeUndefined();
  // The first form is all that the others see: the edges, and the shading that the style gives.
  expect([has(0x08, 0xd6, 48, 0, 2), has(0x12, 0xd6, 20, 0, 0, 0, 255, 0x12, 0x34, 0x56, 0), has(0x21, 0x76, 0, 2)]).toEqual([true, true, true]);
});
it('says where the text of a table begins, for newer documents where its edge is', () => {
  const start = (compatibilityMode: string): unknown => (trip([table([[cell('a'), cell('b'), cell('c')]])], { settings: { ...createDocument().settings, compatibility: { compatibilityMode } } }).body.blocks[0] as unknown as Table).props.indent;
  expect([start('15'), start('14')]).toEqual([5.4, 0]);
});
it('keeps what a table style says against the defaults of the document, which go into the styles', () => {
  const only = paragraph('a'), close: Table = { type: 'table', block: true, props: { style: 'Close' }, columns: [100], rows: [{ props: {}, cells: [{ props: {}, content: text(only, paragraph('b', { spaceAfter: 3 })) }] }] };
  const { body } = trip([close as unknown as Block, only], {
    defaults: { character: { size: 10 }, paragraph: { spaceAfter: 8 } },
    styles: { Normal: { type: 'paragraph', name: 'Normal', default: true }, Close: { type: 'table', name: 'Close', paragraph: { spaceAfter: 0 }, character: { size: 9 } } },
  }), [grid, below] = body.blocks as unknown as [Table, Paragraph], cell = grid.rows[0]!.cells[0]!.content.blocks as readonly Paragraph[];
  expect([...cell, below].map(({ props }) => props.spaceAfter)).toEqual([0, 3, undefined]);
  expect([cell[0]!, below].map(({ content }) => content[0]!.props.size)).toEqual([9, undefined]);
});
it('writes the thinnest line there is for one that is thinner', () => {
  const border = (width: number): unknown => tableOf(trip([table([[cell('a', { borders: { top: { style: 'single', width } } })]])])).rows[0]!.cells[0]!.props.borders!.top;
  expect([border(0.05), border(0)]).toMatchObject([{ width: 0.125 }, { width: 0 }]);
});
it('asks for the size of Normal in tables unless a table style has its own', () => {
  const styled = (character: object): unknown => trip(['a'], { styles: { ...createDocument().styles, Dense: { type: 'table', name: 'Dense', conditions: { firstRow: { character } } } } }).settings.compatibility['overrideTableStyleFontSizeAndJustification'];
  expect([styled({ bold: true }), styled({ size: 9 })]).toEqual(['1', undefined]);
});
it('writes where tables begin, whatever says how far their text is from the edge', () => {
  const styles = { ...createDocument().styles, Tight: { type: 'table', name: 'Tight', table: { cellMargins: { start: 0, end: 0 } } } } as const;
  const inner = table([[cell('a')]], { props: { indent: 3 } }), indents = [
    table([[cell('a')]], { props: { style: 'Tight', indent: 9 } }), 'between', table([[cell(text(inner, 'b'), { margins: { start: 20 } })]], { props: { indent: 12 } }),
  ];
  const settings = { ...createDocument().settings, compatibility: {} }, { body } = trip([...indents, 'end'], { styles, settings }), [tight, , outer] = body.blocks as unknown as Table[];
  expect([tight, outer, outer!.rows[0]!.cells[0]!.content.blocks[0] as unknown as Table].map((one) => one!.props.indent)).toEqual([9, 12, 3]);
});
it('writes the tab of a level as that of a list, and the mark before a table apart from its text', () => {
  const levels = [{ start: 1, format: 'bullet', text: '-', paragraph: { tabs: [{ at: 18 }] } }] as const;
  const data = Buffer.from(write(createDocument(text(paragraph('ab', { tabs: [{ at: 20 }] }), table([[cell('c')]])), { listDefinitions: { a: { type: 'single', levels } }, lists: { 1: { definition: 'a' } } })));
  for (const bytes of [[0x15, 0xc6, 5, 0, 1, 0x68, 1, 6], [0x0d, 0xc6, 5, 0, 1, 0x90, 1, 0], [0, 8, 0, 0, 4, 8, 0, 0]]) expect(data.includes(Buffer.from(bytes))).toBe(true);
});
it('gives columns without a width what a cell asks for, or what is left', () => {
  const rows = [[cell('a'), cell('b', { width: 100 }), cell('c')]], written = (columns: readonly number[]) => (read(write(createDocument(text(table(rows, { columns }), paragraph(''))))).body.blocks[0] as Table).columns;
  expect(written([0, 0, 0])).toEqual([184, 100, 184]);
  expect(written([])).toEqual([184, 100, 184]);
  expect(written([50, 60, 70])).toEqual([50, 60, 70]);
});
it('writes tables in cells', () => {
  const inner = table([[cell('1'), cell('2'), cell('3')]]), made = tableOf(trip([table([[cell(text('before', inner, 'after')), cell('b'), cell('c')]]), '']));
  const [first, second, third] = made.rows[0]!.cells[0]!.content.blocks as unknown as [Block, Table, Block];
  expect([words({ blocks: [first, third] }), second.rows[0]!.cells.map(({ content }) => words(content).join())]).toEqual([['before', 'after'], ['1', '2', '3']]);
});
it('writes sections with their page, columns and headers', () => {
  const { body, section, headers } = trip([paragraph('one', { section: { ...createDocument().section, width: 400, height: 500, columns: { count: 2, gap: 20 }, headers: { default: 'h' } } as never }), 'two'], {
    section: { ...createDocument().section, width: 600, height: 800, footers: { first: 'f' }, firstPageDiffers: true }, headers: { h: text('Head'), f: text('Foot') },
  });
  const first = (body.blocks[0] as Extract<Block, { type: 'paragraph' }>).props.section as unknown as Record<string, never>;
  expect(first).toMatchObject({ width: 400, height: 500 });
  expect(section).toMatchObject({ width: 600, height: 800 });
  expect(words(headers[first['headers']!['default']]!)).toEqual(['Head']);
  expect(words(headers[(section as never as { footers: { first: string } }).footers.first]!)).toEqual(['Foot']);
});
it('writes rows with margins of their own where the others are', () => {
  const cells = [cell('a'), cell('b'), cell('c')], exceptions = { cellMargins: { start: 3.5, end: 3.5 } };
  const { columns, rows } = trip([table([cells, cells], { rows: [{ props: {}, cells }, { props: { exceptions }, cells }] })]).body.blocks[0] as unknown as Table;
  expect([columns, rows[1]!.props.exceptions]).toEqual([[100, 50, 200], exceptions]);
});
it('writes what a row says of some sides beside what the table says of the others', () => {
  const { props } = trip([table([[cell('a')]], { props: { cellMargins: { start: 0, end: 0 } }, rows: [{ props: { exceptions: { cellMargins: { top: 1, bottom: 1 } } }, cells: [cell('a')] }] })]).body.blocks[0] as unknown as Table;
  expect(props.cellMargins).toEqual({ top: 1, bottom: 1, start: 0, end: 0 });
});
it('writes no margins below zero, which the format does not have', () => {
  const { props } = trip([table([[cell('a')]], { props: { cellMargins: { start: -150, end: -150 } } })]).body.blocks[0] as unknown as Table;
  expect(props.cellMargins).toEqual({ start: 0, end: 0 });
});
it('writes the lines of a style with those that a table, or another style, says of some sides', () => {
  const none = { style: 'none', width: 0 } as const, styles = {
    ...createDocument().styles, Grid: { type: 'table', name: 'Grid', custom: true, table: { borders: { top: RED, insideVertical: RED } } }, More: { type: 'table', name: 'More', custom: true, basedOn: 'Grid', table: { borders: { top: none } } },
  } as const;
  const made = trip([table([[cell('a'), cell('b')]], { props: { style: 'Grid', borders: { bottom: none } } })], { styles });
  expect(tableOf(made).props.borders).toMatchObject({ top: RED, bottom: none, insideVertical: RED });
  expect(made.styles['More']!.table!.borders).toMatchObject({ top: none, insideVertical: RED });
});
it('writes the margins that a style gives to cells, and those of a part of the table', () => {
  const style = { type: 'table', name: 'Wide', custom: true, table: { cellMargins: { start: 4 } }, cell: { margins: { top: 10 } }, conditions: { firstRow: { cell: { margins: { bottom: 3 } } } } } as const;
  expect(trip(['a'], { styles: { ...createDocument().styles, Wide: style } }).styles['Wide']).toMatchObject(style);
});
it('says in tables what their style says of text, also where the document has no style for all text', () => {
  const styles = { Normal: { type: 'paragraph', name: 'Normal' }, Small: { type: 'table', name: 'Small', custom: true, character: { size: 8 } } } as const, defaults = { character: { size: 16 }, paragraph: {} };
  const document = { styles, defaults }, inCell = (blocks: readonly unknown[]): number | undefined => (blocks[0] as Table).rows[0]!.cells[0]!.content.blocks.map((block) => (block as Paragraph).content[0]!.props.size)[0];
  expect(inCell(trip([table([[cell('a')]], { props: { style: 'Small' } })], document).body.blocks)).toBe(8);
});
it('writes a row without lines below one that has them', () => {
  const none = { style: 'none', width: 0 } as const, borders = { top: none, bottom: none, start: none, end: none, insideHorizontal: none, insideVertical: none };
  const cells = [cell('a')], { rows } = trip([table([cells, cells], { props: { borders: { bottom: RED } }, rows: [{ props: {}, cells }, { props: { exceptions: { borders } }, cells }] })]).body.blocks[0] as unknown as Table;
  expect(rows.map(({ props }) => props.exceptions)).toEqual([undefined, { borders }]);
});
it('writes cells without a line in a table with lines', () => {
  const none = { style: 'none', width: 0 } as const, cell = (borders: object): TableCell => ({ props: { borders }, content: text('a') });
  const { rows: [row] } = trip([table([[cell({ bottom: none }), cell({ top: RED })]], { props: { borders: { bottom: RED } } })]).body.blocks[0] as unknown as Table;
  expect(row!.cells.map(({ props }) => props.borders)).toEqual([{ bottom: none }, { top: expect.objectContaining(RED) as unknown }]);
});
it('writes the shading of a table into its cells as well, and knows whose it is', () => {
  const YELLOW = { fill: { rgb: 'FFFBCC' }, color: { auto: true } } as const, GREEN = { fill: { rgb: '00FF00' }, color: { auto: true } } as const;
  const cell = (props: TableCell['props']): TableCell => ({ props, content: text('a') });
  const table: Table = { type: 'table', block: true, props: { shading: YELLOW }, columns: [50, 50], rows: [{ props: {}, cells: [cell({}), cell({ shading: GREEN })] }] };
  const [read] = trip([table as never, '']).body.blocks as unknown as [Table], cells = read.rows[0]!.cells;
  expect([read.props.shading, ...cells.map(({ props }) => props.shading)]).toEqual([YELLOW, undefined, GREEN]);
  const file = Buffer.from(readStream(readCfb(write(createDocument(text(table as never, '')))), 'WordDocument')!);
  expect(file.includes(Buffer.from([0x12, 0xd6, 20, 0, 0, 0, 255, 0xff, 0xfb, 0xcc, 0, 0, 0]))).toBe(true);
});
it('writes how wide a table is, and where one stands that is a little above its paragraph', () => {
  const floating = { x: { relativeTo: 'margin', offset: 10 }, y: { relativeTo: 'paragraph', offset: -0.8 } } as const; // -16 twips is a word: inside
  expect(tableOf(trip([table([[cell('a')]], { props: { width: { percent: 0.5 }, floating } }), ''])).props).toMatchObject({ width: { percent: 0.5 }, floating: { ...floating, y: { relativeTo: 'paragraph', offset: -0.85 } } });
});
it('writes bands of as many rows as the format allows', () => {
  const sizeOf = (rowBandSize: number): unknown => read(write(createDocument(text('a'), { styles: { ...createDocument().styles, Bands: { type: 'table', name: 'Bands', custom: true, table: { rowBandSize } } } }))).styles['Bands']?.table?.rowBandSize;
  expect([0, 2, 70].map(sizeOf)).toEqual([undefined, 2, 3]);
});
