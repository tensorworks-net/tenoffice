// What the writer puts into a file, the reader gets out of it again, and the file keeps to the rules of the format
// (test/strict). Whether other programs read it, test/doc-write.corpus.ts is for.
import { expect, it } from 'vitest';
import { createChart } from '../../core/chart/create.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { RECORD, RecordWriter, writeBof } from '../../core/ole/biff/records.ts';
import { C } from '../../core/ole/chart/records.ts';
import { readCfb, readStream, writeCfb } from '../../core/package/cfb.ts';
import { NO_LIST, type CharacterProps, type ParagraphProps } from '../../core/text/properties.ts';
import type { Block, Inline, Paragraph, RichText } from '../../core/text/text.ts';
import { strictFile } from '../../../test/strict/doc.ts';
import { createDocument } from '../create.ts';
import type { BookmarkStart, InlineDrawing, ListLevel, Table, TableCell, WordDocument } from '../model.ts';
import { MACROS, VBA } from './fib.ts';
import { doc } from './index.ts';
import { open } from './open.ts';
import { LONGEST_PARAGRAPH } from './pages.ts';
import { read } from './read.ts';
import { readSettings, writeSettings } from './settings.ts';
import { readStyleHeads } from './styles.ts';
import { write } from './write.ts';

const run = (text: string, props: CharacterProps = {}): Inline => ({ text, props }), embed = (made: object, props: CharacterProps = {}): Inline => ({ embed: made as never, props });
const paragraph = (content: string | readonly Inline[], props: ParagraphProps = {}): Block => ({ type: 'paragraph', props, content: typeof content === 'string' ? (content ? [run(content)] : []) : content });
const text = (...blocks: readonly (Block | string)[]): RichText => ({ blocks: blocks.map((block) => (typeof block === 'string' ? paragraph(block) : block)) });
const trip = (blocks: readonly (Block | string)[], parts: Partial<Omit<WordDocument, 'kind' | 'body'>> = {}): WordDocument => {
  const data = write(createDocument(text(...blocks), parts));
  expect(strictFile(data)).toEqual([]);
  return read(data, { onWarning: ({ message }) => { throw new Error(message); } });
};
const inlines = (document: WordDocument, index = 0): readonly Inline[] => (document.body.blocks[index] as Extract<Block, { type: 'paragraph' }>).content;
const words = ({ blocks }: RichText): string[] => blocks.map((block) => ('content' in block ? block.content.map(({ text: own }) => own ?? '·').join('') : 'table'));

it('writes text of any language, with tabs and breaks', () => {
  const lines = ['A\tb\vc', 'Ünïcödé — 日本語 😀', '', 'x'.repeat(3000)];
  expect(words(trip(lines).body)).toEqual(lines);
});
it('writes the same document the same way', () => {
  const document = createDocument(text('One', 'Two'));
  expect(write(document)).toEqual(write(document));
});
it('writes formatting of characters and paragraphs', () => {
  const look: CharacterProps = { bold: true, italic: false, size: 13.5, color: { rgb: '336699' }, underline: 'wave', font: { latin: 'Arial' }, script: 'super' };
  const layout: ParagraphProps = { align: 'center', indentStart: 36, indentFirst: -18, spaceBefore: 6, spaceAfter: 12, keepWithNext: true, tabs: [{ at: 72, align: 'end' }] };
  const { body } = trip([paragraph([run('a', look), run('b')], layout), 'c']);
  expect(body.blocks[0]).toMatchObject({ props: layout, content: [{ text: 'a', props: look }, { text: 'b' }] });
  expect(body.blocks[1]).toMatchObject({ props: {} });
});
const RED = { style: 'single', width: 1, color: { rgb: 'FF0000' } } as const;
it('writes formatting that is too long for a page into the Data stream', () => {
  const tabs = Array.from({ length: 60 }, (_, i) => ({ at: 10 + i * 10, align: 'start' as const })), layout: ParagraphProps = {
    tabs, borderTop: RED, borderBottom: RED, borderStart: RED, borderEnd: RED, shading: { fill: { rgb: 'EEEEEE' } },
  };
  const file = write(createDocument(text(...Array.from({ length: 30 }, (_, i) => paragraph(`${i}`, { ...layout, indentStart: i })))));
  expect(LONGEST_PARAGRAPH).toBeLessThan(512);
  read(file).body.blocks.forEach((block) => expect((block as Extract<Block, { type: 'paragraph' }>).props.tabs).toHaveLength(60));
});
it('writes styles with what they are based on, and names Word knows by its numbers', () => {
  const { styles, body } = trip([paragraph([run('T', { style: 'Mine' })], { style: 'Heading1' })], {
    styles: {
      Normal: { type: 'paragraph', name: 'Normal', default: true, character: { size: 11 } },
      Heading1: { type: 'paragraph', name: 'heading 1', basedOn: 'Normal', next: 'Normal', priority: 9, quick: true, paragraph: { outlineLevel: 0 }, character: { bold: true } },
      Mine: { type: 'character', name: 'Mine', custom: true, character: { italic: true } },
    },
  });
  expect(styles).toMatchObject({
    Normal: { default: true, character: { size: 11 } }, Heading1: { basedOn: 'Normal', next: 'Normal', priority: 9, quick: true, paragraph: { outlineLevel: 0 }, character: { bold: true } },
    Mine: { custom: true, character: { italic: true } },
  });
  expect(body.blocks[0]).toMatchObject({ props: { style: 'Heading1' }, content: [{ props: { style: 'Mine' } }] });
});
it('puts what is said about all text into the styles that are based on nothing', () => {
  const { styles, defaults } = trip(['a'], { defaults: { character: { font: { latin: 'Georgia' }, size: 12 }, paragraph: { spaceAfter: 8 } }, styles: { Normal: { type: 'paragraph', name: 'Normal', default: true } } });
  expect(defaults.character.font?.latin).toBe('Georgia');
  expect(styles['Normal']).toMatchObject({ character: { size: 12 }, paragraph: { spaceAfter: 8 } });
});
it('writes lists with their levels and what single ones change', () => {
  const levels = [{ start: 3, format: 'upperRoman', text: '%1.', paragraph: { indentStart: 36, indentFirst: -18 } }, { start: 1, format: 'decimal', text: '%1-%2)', follow: 'space' as const, character: { bold: true } }];
  const { listDefinitions, lists, body } = trip([paragraph('a', { list: { id: '2', level: 1 } })], {
    listDefinitions: { a: { type: 'multi', levels } }, lists: { 1: { definition: 'a' }, 2: { definition: 'a', overrides: { 0: { start: 5 } } } },
  });
  const [definition] = Object.values(listDefinitions);
  expect(definition!.type).toBe('multi');
  expect(definition!.levels.slice(0, 2)).toMatchObject(levels);
  expect(Object.values(lists)).toMatchObject([{}, { overrides: { 0: { start: 5 } } }]);
  expect(body.blocks[0]).toMatchObject({ props: { list: { id: Object.keys(lists)[1], level: 1 } } });
});

const cell = (content: string | RichText, props = {}): TableCell => ({ props, content: typeof content === 'string' ? text(content) : content });
const table = (rows: readonly (readonly TableCell[])[], more: Partial<Table> = {}): Block => ({ type: 'table', props: {}, columns: [100, 50, 200], rows: rows.map((cells) => ({ props: {}, cells })), ...more }) as never;
const tableOf = (document: WordDocument, index = 0): Table => document.body.blocks[index] as never;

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
it('switches capitals off before it switches small ones on, which are one thing to some programs', () => {
  const data = Buffer.from(write(createDocument(text(paragraph([run('a', { caps: 'small' }), run('b', { caps: 'all' }), run('c', { strike: 'single' })])))));
  for (const bytes of [[0x3b, 0x08, 0, 0x3a, 0x08, 1], [0x3a, 0x08, 0, 0x3b, 0x08, 1], [0x53, 0x2a, 0, 0x37, 0x08, 1]]) expect(data.includes(Buffer.from(bytes))).toBe(true);
});
it('says where the text of a table begins, for newer documents where its edge is', () => {
  const start = (compatibilityMode: string): unknown => (trip([table([[cell('a'), cell('b'), cell('c')]])], { settings: { ...createDocument().settings, compatibility: { compatibilityMode } } }).body.blocks[0] as unknown as Table).props.indent;
  expect([start('15'), start('14')]).toEqual([5.4, undefined]);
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
it('writes where tables begin, whatever says how far their text is from the edge', () => {
  const styles = { ...createDocument().styles, Tight: { type: 'table', name: 'Tight', table: { cellMargins: { start: 0, end: 0 } } } } as const;
  const inner = table([[cell('a')]], { props: { indent: 3 } }), indents = [
    table([[cell('a')]], { props: { style: 'Tight', indent: 9 } }), 'between', table([[cell(text(inner, 'b'), { margins: { start: 20 } })]], { props: { indent: 12 } }),
  ];
  const settings = { ...createDocument().settings, compatibility: {} }, { body } = trip([...indents, 'end'], { styles, settings }), [tight, , outer] = body.blocks as unknown as Table[];
  expect([tight, outer, outer!.rows[0]!.cells[0]!.content.blocks[0] as unknown as Table].map((one) => one!.props.indent)).toEqual([9, 12, 3]);
});
it('switches automatic space off before a plain number and on after it, if a style has any', () => {
  const blocks = text(paragraph('a', { spaceBefore: 6 }), paragraph('b', { spaceBefore: 'auto' })), Web = { type: 'paragraph', name: 'Web', paragraph: { spaceBefore: 'auto' } } as const;
  const data = Buffer.from(write(createDocument(blocks, { styles: { ...createDocument().styles, Web } })));
  expect(Buffer.from(write(createDocument(blocks))).includes(Buffer.from([0x5b, 0x24, 0]))).toBe(false);
  for (const bytes of [[0x5b, 0x24, 0, 0x13, 0xa4, 120, 0], [0x13, 0xa4, 100, 0, 0x5b, 0x24, 1]]) expect(data.includes(Buffer.from(bytes))).toBe(true);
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
it('keeps the room for a shape in a line with a picture, and the room around the children of a group with a shape', () => {
  const file = (frame: object): Uint8Array => write(createDocument(text(paragraph([embed({ type: 'drawing', drawing: { type: 'group', id: 'g', frame: box, inner: box, children: [{ type: 'shape', id: 's', frame, geometry: { preset: 'rect' } }] } })]))));
  const box = { x: 0, y: 0, width: 60, height: 40 }, loose = file({ x: 10, y: 10, width: 20, height: 20 }), shapes = (data: Uint8Array): number => Buffer.from(data).toString('latin1').split('\x04\xf0').length;
  expect(Buffer.from(open(loose, {}).streams.main).includes(Buffer.from('\x14\x08\x01\x15', 'utf16le'))).toBe(true);
  expect(shapes(loose) - shapes(file(box))).toBe(1);
  expect((read(loose).body.blocks[0] as Paragraph).content).toMatchObject([{ embed: { drawing: { type: 'group', frame: { width: 60, height: 40 }, children: [{ frame: { width: 20, height: 20 } }] } } }]);
});
it('writes what a theme says of a shape as it is, for the file has no theme', () => {
  const shape = { type: 'shape', id: 's', frame: { x: 0, y: 0, width: 20, height: 20 }, geometry: { preset: 'star5' }, fill: { type: 'solid', color: { theme: 'accent1' } }, style: { line: { index: 1, color: { theme: 'accent2' } } }, effects: { glow: { radius: 5, color: { theme: 'bg2' } } } };
  const { theme, settings } = createDocument(), colors = { ...theme.colors, accent1: { rgb: '112233' }, accent2: { rgb: '445566' }, dk2: { rgb: '778899' } };
  const { content } = trip([paragraph([embed({ type: 'drawing', drawing: shape })])], { theme: { ...theme, colors }, settings: { ...settings, colorMap: { bg2: 'dk2' } } }).body.blocks[0] as Paragraph;
  expect((content[0]!.embed as InlineDrawing).drawing).toMatchObject({ fill: { color: { rgb: '112233' } }, line: { fill: { color: { rgb: '445566' } } }, effects: { glow: { color: { rgb: '778899' } } } });
});
it('keeps what is behind a canvas, and what is newer in the shapes on it', () => {
  const box = { x: 0, y: 0, width: 60, height: 40 }, effects = { glow: { radius: 5, color: { rgb: 'FFFF00' } } }, background = { fill: { type: 'solid', color: { rgb: 'C0C0C0' } } };
  const canvas = { type: 'group', id: 'g', frame: box, inner: box, background, children: [{ type: 'shape', id: 's', frame: { x: 10, y: 10, width: 20, height: 20 }, geometry: { preset: 'star5' }, effects }] };
  const { content } = trip([paragraph([embed({ type: 'drawing', drawing: canvas })])]).body.blocks[0] as Paragraph;
  expect((content[0]!.embed as InlineDrawing).drawing).toMatchObject({ background, children: [{ geometry: { preset: 'star5' }, effects }] });
});
it('writes the line around a picture in the text as a border, and beside it what a border cannot say', () => {
  const picture = (line: object): Uint8Array => write(createDocument(text(paragraph([embed({ type: 'drawing', drawing: { type: 'picture', id: '1', frame: { x: 0, y: 0, width: 20, height: 10 }, image: { type: 'image', media: 'p' }, line } })])), { media }));
  const lineOf = (file: Uint8Array): unknown => ((read(file).body.blocks[0] as Paragraph).content[0]!.embed as InlineDrawing).drawing, black = { width: 1, fill: { type: 'solid', color: { rgb: '000000' } } }, odd = { width: 2, dash: 'sysDot', fill: { type: 'solid', color: { rgb: '123456' } } };
  expect(lineOf(picture(black))).toMatchObject({ line: black });
  expect(lineOf(picture(odd))).toMatchObject({ line: odd });
  expect(Buffer.from(open(picture(black), {}).streams.data!).subarray(46, 62).toString('hex')).toBe('08010100'.repeat(4));
});
it('writes a linked document as a field with its picture', () => {
  const drawing = { type: 'object', id: '1', frame: { x: 0, y: 0, width: 20, height: 10 }, program: 'Excel.Sheet.12', url: 'file:///C:\\My%20files\\a.xlsx!Sheet1!R1C1', image: { type: 'image', media: 'p' } };
  const { content } = trip([paragraph([embed({ type: 'drawing', drawing })])], { media }).body.blocks[0] as Paragraph;
  expect(content.map((inline) => inline.embed)).toMatchObject([{ type: 'fieldStart', instruction: 'LINK Excel.Sheet.12 "C:\\\\My files\\\\a.xlsx" "Sheet1!R1C1" \\a \\p' }, { type: 'drawing', drawing: { type: 'picture' } }, { type: 'fieldEnd' }]);
});
it('has each of the styles that Word knows once, whatever they are called', () => {
  const { styles } = createDocument(), twice = { ...styles, A: { type: 'paragraph', name: 'heading 7' }, B: { type: 'paragraph', name: 'Heading 7' } } as WordDocument['styles'];
  const { fib, streams } = open(write(createDocument(text(paragraph('a')), { styles: twice })), {}), [at, length] = fib.parts.get('styles')!;
  expect(readStyleHeads(streams.table.subarray(at, at + length)).heads.flatMap((head) => (head?.style.name.toLowerCase() === 'heading 7' ? [head!.number] : []))).toEqual([7, 0xffe, 0xffe]);
});
it('ends the text with a paragraph, also after the end of a section', () => {
  const { section } = createDocument(), { body } = trip([paragraph('a', { section } as ParagraphProps)]);
  expect(body.blocks.map((block) => (block as Paragraph).content.length)).toEqual([1, 0]);
});
it('cuts long names of bookmarks, also where a link and a field refer to them, and writes each name once', () => {
  const name = `${'long'.repeat(11)}!`, start = (id: string): Inline => embed({ type: 'bookmarkStart', id, name }), end = (id: string): Inline => embed({ type: 'bookmarkEnd', id });
  const { content } = trip([paragraph([start('1'), run('a'), end('1'), start('2'), end('2'), run('b', { link: { anchor: name } }), embed({ type: 'fieldStart', instruction: `REF ${name} \\h` }), embed({ type: 'fieldEnd' })])]).body.blocks[0] as Paragraph;
  const found = content.flatMap((inline) => (inline.embed?.type === 'bookmarkStart' ? [(inline.embed as BookmarkStart).name] : [])), [short = ''] = found;
  expect([found.length, short.length]).toEqual([1, 40]);
  expect(JSON.stringify(content)).toContain(`REF ${short} `);
  expect(JSON.stringify(content)).toMatch(new RegExp(`"anchor":"${short}"|HYPERLINK [^"]*..${short}`));
});
it('writes equations in one line', () => {
  const omml = '<m:oMath><m:f><m:num><m:r><m:t>x+y</m:t></m:r></m:num><m:den><m:sSup><m:e><m:r><m:t>z</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:den></m:f></m:oMath>';
  expect(words(trip([paragraph([run('a '), embed({ type: 'math', omml })])]).body)).toEqual(['a (x+y)/z^2']);
});
it('writes a section first of all as it is, and that it was changed', () => {
  const now = { width: 500, height: 700 }, formatChange = { author: 'Ann', before: { width: 300, height: 400 } }, data = write(createDocument(text('a'), { section: { ...now, formatChange } as never }));
  expect(read(data).section).toMatchObject({ ...now, formatChange: { author: 'Ann' } });
  expect(Buffer.from(data).includes(Buffer.from([0x1f, 0xb0, 300 * 20 & 255, 300 * 20 >> 8]))).toBe(false);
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
it('writes notes, with numbers and with marks of their own', () => {
  const note = (type: string, content: string, mark?: string): Inline => embed({ type, content: text(paragraph([...(mark === undefined ? [embed({ type: 'noteMark' })] : []), run(content)])), ...(mark !== undefined && { mark }) });
  const content = inlines(trip([[run('a'), note('footnote', 'first'), run('b'), note('endnote', 'last'), note('footnote', 'star', '*')]].map((own) => paragraph(own))));
  expect(content).toMatchObject([
    { text: 'a' }, { embed: { type: 'footnote', content: { blocks: [{ content: [{ embed: { type: 'noteMark' } }, { text: 'first' }] }] } } }, { text: 'b' },
    { embed: { type: 'endnote' } }, { embed: { type: 'footnote', mark: '*', content: { blocks: [{ content: [{ text: 'star' }] }] } } },
  ]);
});
it('reads the word after a note as its own mark, or a symbol', () => {
  const note = (mark: string): Inline => embed({ type: 'footnote', content: text('one'), mark }), marks = (...content: readonly Inline[]): unknown[] => inlines(trip([paragraph(content)])).map(({ embed: made, text: own }) => (made as { mark?: string } | undefined)?.mark ?? own);
  expect(marks(note('4'), run(' and more'))).toEqual(['4', ' and more']);
  expect(marks(note(' '), run('more'))).toEqual([' ', 'more']);
  expect(marks(note(''), run('\uf0b7', { font: { symbol: 'Symbol' } }))).toEqual(['', '\uf0b7']);
});
it('writes a note with an empty mark on a character of its own', () => {
  const note = embed({ type: 'footnote', content: text('one'), mark: '' }), start = embed({ type: 'fieldStart', instruction: 'PAGE' }), end = embed({ type: 'fieldEnd' });
  expect(inlines(trip([paragraph([note, start, run('7'), end])])).map(({ embed: made, text: own }) => made?.type ?? own)).toEqual(['footnote', 'fieldStart', '7', 'fieldEnd']);
});
it('writes fields, in each other too, and links', () => {
  const content = inlines(trip([paragraph([
    embed({ type: 'fieldStart', instruction: 'PAGE', locked: true }), run('7'), embed({ type: 'fieldEnd' }), run('link', { link: { url: 'https://example.com/' } }),
  ])]));
  expect(content).toMatchObject([
    { embed: { type: 'fieldStart', instruction: 'PAGE', locked: true } }, { text: '7' }, { embed: { type: 'fieldEnd' } },
    { embed: { type: 'fieldStart', instruction: 'HYPERLINK "https://example.com/"' } }, { text: 'link' }, { embed: { type: 'fieldEnd' } },
  ]);
});
it('writes bookmarks and comments around what they are about', () => {
  const { body, comments } = trip([
    paragraph([embed({ type: 'bookmarkStart', id: 'b', name: 'here' }), run('one'), embed({ type: 'commentStart', id: '1' }), run('two'), embed({ type: 'bookmarkEnd', id: 'b' })]),
    paragraph([run('three'), embed({ type: 'commentEnd', id: '1' })]),
  ], { comments: { 1: { author: 'A. Writer', initials: 'AW', date: '2026-01-02T03:04:00Z', content: text('Why?') } } });
  const seen = body.blocks.flatMap((block) => (block as Extract<Block, { type: 'paragraph' }>).content.map(({ text: own, embed: made }) => own ?? made!.type));
  expect(seen).toEqual(['bookmarkStart', 'one', 'commentStart', 'two', 'bookmarkEnd', 'three', 'commentEnd']);
  const [comment] = Object.values(comments);
  expect(comment).toMatchObject({ author: 'A. Writer', initials: 'AW', date: '2026-01-02T03:04:00Z' });
  expect(words(comment!.content)).toEqual(['Why?']);
});
it('writes who inserted and deleted what', () => {
  const change = { author: 'B', date: '2026-05-06T07:08:00Z' };
  expect(inlines(trip([paragraph([run('in', { inserted: change }), run('out', { deleted: change }), run('stays')])]))).toMatchObject([{ props: { inserted: change } }, { props: { deleted: change } }, {}]);
});

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (character) => character.charCodeAt(0));
const picture = (id: string): Drawing => ({ type: 'picture', id, name: 'Pic', frame: { x: 0, y: 0, width: 40, height: 30 }, image: { media: 'p' } }) as never;
const media = { p: { type: 'image/png', data: PIXEL } } as never;

it('keeps what is on top on top, also if it is anchored earlier in the text', () => { // HappyBirthdayCard_TP10169560.dotx
  const at = (id: string, x: number, z: number): Inline => embed({ type: 'drawing', drawing: picture(id), anchor: { x: { relativeTo: 'page', offset: x }, y: { relativeTo: 'page', offset: 0 }, wrap: 'none', z } });
  const found = inlines(trip([paragraph([at('1', 10, 900), at('2', 20, 5), at('3', 30, 70)])], { media })).map(({ embed: made }) => (made as unknown as { anchor: { x: { offset: number }; z: number } }).anchor);
  expect(found.map(({ x }) => x.offset)).toEqual([10, 20, 30]);
  expect(found.toSorted((a, b) => a.z - b.z).map(({ x }) => x.offset)).toEqual([20, 30, 10]);
});

it('keeps a picture in the line that is only a link', () => { // shp-inline-shape-access.docx
  const image = { type: 'image', url: 'file:///truth.png' }, linked = { type: 'picture', id: '1', frame: { x: 0, y: 0, width: 77, height: 110 }, image };
  expect(inlines(trip([paragraph([embed({ type: 'drawing', drawing: linked })])]))).toMatchObject([{ embed: { drawing: { type: 'picture', frame: { width: 77, height: 110 }, image } } }]);
});

it('keeps the sides of a picture in the line that lies on its side: there is no anchor for the box it covers', () => { // tdf143475_rotatedWord2007imageInline.docx
  const frame = { x: 0, y: 0, width: 170, height: 57, rotation: 75 }, [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing: { ...picture('1'), frame } })])], { media }));
  expect(made).toMatchObject({ embed: { drawing: { frame } } });
});

it('writes pictures in the line and beside the text', () => {
  const document = trip([paragraph([
    embed({ type: 'drawing', drawing: picture('1') }), embed({ type: 'drawing', drawing: picture('2'), anchor: { x: { relativeTo: 'page', offset: 100 }, y: { relativeTo: 'paragraph', offset: 20 }, wrap: 'square' } }),
  ])], { media });
  const [inline, floating] = inlines(document).map((made) => made.embed as unknown as { drawing: { frame: object; image: { media: string } }; anchor?: object });
  expect(inline).toMatchObject({ drawing: { type: 'picture', frame: { width: 40, height: 30 } } });
  expect(inline!.anchor).toBeUndefined();
  expect(floating).toMatchObject({ drawing: { type: 'picture', frame: { width: 40, height: 30 } }, anchor: { x: { relativeTo: 'page', offset: 100 }, y: { relativeTo: 'paragraph', offset: 20 }, wrap: 'square' } });
  for (const { drawing } of [inline!, floating!]) expect(document.media[drawing.image.media]!.data).toEqual(PIXEL);
});
it('writes shapes with text in them, in the text and in headers', () => {
  const box = (id: string, inside: string): Inline => embed({ type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, text: text(inside) }, anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'none' } });
  const document = trip([paragraph([run('a'), box('1', 'first'), box('2', 'second')])], { section: { ...createDocument().section, headers: { default: 'h' } }, headers: { h: text(paragraph([box('3', 'third')])) } });
  const boxes = (content: readonly Inline[]): string[] => content.flatMap(({ embed: made }) => (made?.type === 'drawing' ? words((made as unknown as { drawing: { text: RichText } }).drawing.text) : []));
  expect(boxes(inlines(document))).toEqual(['first', 'second']);
  const [header] = Object.values(document.headers);
  expect(boxes((header!.blocks[0] as Extract<Block, { type: 'paragraph' }>).content)).toEqual(['third']);
});
it('writes settings, variables and properties', () => {
  const { settings, properties } = trip(['a'], {
    settings: { ...createDocument().settings, defaultTabSize: 30, evenAndOddHeaders: true, zoom: 1.5, variables: { v: '1' }, lineBreakRules: { strict: true } }, properties: { title: 'Title', author: 'Someone' },
  });
  expect(settings).toMatchObject({ defaultTabSize: 30, evenAndOddHeaders: true, zoom: 1.5, variables: { v: '1' }, lineBreakRules: { strict: true } });
  expect(settings.mirrorMargins).toBeUndefined();
  expect(properties).toMatchObject({ title: 'Title', author: 'Someone' });
});
it('has the streams of a Word document', () => {
  expect([...readCfb(write(createDocument('a'))).entries.keys()].sort()).toEqual(['\x05DocumentSummaryInformation', '\x05SummaryInformation', '1Table', 'WordDocument'].sort());
});
it('writes shapes on their side, of a size that depends on the page, and letters one can see through', () => {
  const anchor = { x: { relativeTo: 'column', offset: 50 }, y: { relativeTo: 'paragraph', offset: 90 }, wrap: 'none', width: { relativeTo: 'margin', percent: 0.5 }, height: { relativeTo: 'page', percent: 0.25 } };
  const color = { rgb: 'C0C0C0', changes: [['alpha', 0.5]] }, shape = {
    type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 30, rotation: 90 }, geometry: { preset: 'rect' }, body: { warp: { preset: 'textPlain' }, fromWordArt: true },
    text: text(paragraph([run('DRAFT', { color: color as never })])),
  };
  const [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing: shape, anchor })])])), content = [{ text: 'DRAFT', props: { color } }];
  expect(made!.embed).toMatchObject({ drawing: { frame: shape.frame, text: { blocks: [{ content }] } }, anchor });
});
it('reads a height of lines below nothing as an exact one, even where it is said to be a multiple', () => {
  const data = write(createDocument(text(paragraph('a', { lineSpacing: { exactly: 14 } })))), at = Buffer.from(data).indexOf(Buffer.from([0x12, 0x64, 0xe8, 0xfe, 0, 0]));
  data[at + 4] = 1;
  expect(read(data).body.blocks[0]).toMatchObject({ props: { lineSpacing: { exactly: 14 } } });
});
it('leaves the distance of line numbers to who shows them where Word does', () => {
  const { section } = createDocument(), data = write(createDocument(text(paragraph('a')), { section: { ...section, lineNumbers: { every: 1, distance: 10 } } })), distance = (): number | undefined => read(data).section.lineNumbers?.distance;
  expect(distance()).toBe(10);
  data.set([0x01, 0x80], Buffer.from(data).indexOf(Buffer.from([0x16, 0x90, 200, 0])) + 2);
  expect(distance()).toBeUndefined();
});
it('ends the text of a shape with a mark more, and does not read it as a paragraph', () => {
  const box = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 30 }, geometry: { preset: 'rect' }, text: text('Boxed') }, anchor = { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'none' };
  const blocks = [paragraph([embed({ type: 'drawing', drawing: box, anchor })])], [made] = inlines(trip(blocks));
  expect(words((made!.embed as unknown as { drawing: { text: RichText } }).drawing.text)).toEqual(['Boxed']);
  expect(Buffer.from(write(createDocument(text(...blocks)))).includes(Buffer.from('Boxed\r\r\r\r', 'utf16le'))).toBe(true); // these, that of the text without a shape, and the last of the file
});
it('says of a drawing with text around it that nothing is kept free, which would not be so otherwise', () => {
  const anchor = { x: { relativeTo: 'column', offset: 50 }, y: { relativeTo: 'paragraph', offset: 90 }, wrap: 'square' }, drawing = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 30 }, geometry: { preset: 'rect' } };
  const [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing, anchor })])]));
  expect(made!.embed).toMatchObject({ margin: { top: 0, right: 0, bottom: 0, left: 0 } });
});
it('writes charts as shapes, with the chart beside them', () => {
  const chart = createChart('column', { series: [{ name: { values: ['Sold'] }, values: { values: [1, 2, 3] } }], categories: { values: ['a', 'b', 'c'] } }), drawing = { type: 'chart', id: '1', frame: { x: 0, y: 0, width: 300, height: 200 }, chart };
  const lost: string[] = [], data = write(createDocument(text(paragraph([embed({ type: 'drawing', drawing })]))), false, { onWarning: ({ message }) => lost.push(message) });
  expect(inlines(read(data)).find(({ embed: own }) => own?.type === 'drawing')?.embed).toMatchObject({ drawing: { type: 'chart', frame: drawing.frame, chart: { series: [{}] } } });
  expect(Buffer.from(data).includes(Buffer.from('Sold', 'utf16le'))).toBe(true);
  expect(lost).toEqual([]);
});
it('keeps the theme and which of its colors text and background take', () => {
  const { theme, settings } = createDocument(), own = { ...theme, name: 'Own', colors: { ...theme.colors, accent1: { rgb: '112233' } } }, colorMap = { bg1: 'dk1', tx1: 'lt1' } as const;
  const made = trip([paragraph('a')], { theme: own, settings: { ...settings, colorMap } });
  expect(made.theme).toEqual(own);
  expect(made.settings.colorMap).toMatchObject(colorMap);
});
it('gives a chart the theme of the document as its own, for the colors that it does not say', () => {
  const drawing = { type: 'chart', id: '1', frame: { x: 0, y: 0, width: 300, height: 200 }, chart: createChart('column', { series: [{ values: { values: [1] } }] }) }, { theme, settings } = createDocument();
  const colors = { ...theme.colors, accent1: { rgb: '112233' } }, colorMap = { bg1: 'dk1', tx1: 'lt1' } as const;
  const [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing })])], { theme: { ...theme, colors }, settings: { ...settings, colorMap } }));
  expect(made!.embed).toMatchObject({ drawing: { chart: { theme: { colors: { accent1: { rgb: '112233' } }, minor: { latin: theme.minor.latin } }, colorMap } } });
});
it('writes a shape that is not seen for ink without a picture, with the ink beside it', () => {
  const lost: string[] = [], drawing = { type: 'ink', id: '1', frame: { x: 0, y: 0, width: 30, height: 20 }, data: 'ink' };
  const data = write(createDocument(text(paragraph([embed({ type: 'drawing', drawing, anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' } })])), { media: { ink: { type: 'application/inkml+xml', data: new Uint8Array(4) } } } as never), false, { onWarning: ({ message }) => lost.push(message) });
  expect(inlines(read(data))).toMatchObject([{ embed: { drawing: { frame: drawing.frame } } }]);
  expect(lost).toHaveLength(1);
});
it('writes the looks and the color of text that a shape has from its style', () => {
  const style = { line: { index: 1, color: { rgb: '112233' } }, fill: { index: 1, color: { rgb: 'AABBCC' } }, effect: { index: 0 }, font: { role: 'minor', color: { theme: 'lt1' } } };
  const drawing = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, style, text: text(paragraph([run('white'), run('red', { color: { rgb: 'FF0000' } })])) };
  const [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing, anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' } })])]));
  expect(made!.embed).toMatchObject({ drawing: { style: { ...style, font: { role: 'minor', color: { rgb: 'FFFFFF' } } }, text: { blocks: [{ content: [{ props: { color: { rgb: 'FFFFFF' } } }, { props: { color: { rgb: 'FF0000' } } }] }] } } });
});
it('writes nothing where there can be no shape, and says so', () => {
  const lost: string[] = [], shape = embed({ type: 'drawing', drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' } } });
  const [, made] = inlines(read(write(createDocument(text(paragraph([run('a'), embed({ type: 'footnote', content: text(paragraph([run('b'), shape])) })]))), false, { onWarning: ({ message }) => lost.push(message) })));
  expect((made!.embed as unknown as { content: RichText }).content.blocks).toMatchObject([{ content: [{ text: 'b' }] }]);
  expect(lost).toHaveLength(1);
});
it('writes a picture beside the text of a note into that text, for there it has no other place', () => {
  const beside = embed({ type: 'drawing', drawing: picture('1'), anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' } });
  const [, note] = inlines(trip([paragraph([run('a'), embed({ type: 'footnote', content: text(paragraph([beside])) })])], { media }));
  expect((note!.embed as unknown as { content: RichText }).content.blocks).toMatchObject([{ content: [{ embed: { drawing: { type: 'picture' } } }] }]);
});
it('says where drawings are by the numbers that Word uses, not by those of the specification', () => {
  const at = (x: object, y: object): Inline => embed({ type: 'drawing', drawing: picture('1'), anchor: { x, y, wrap: 'square' } });
  const data = write(createDocument(text(paragraph([at({ relativeTo: 'page', align: 'center' }, { relativeTo: 'line', offset: 5 })])), { media }));
  const where = (): object => (inlines(read(data))[0]!.embed as InlineDrawing).anchor!, posrelh = Buffer.from(data).indexOf(Buffer.from([0x90, 3, 1, 0, 0, 0]));
  expect(where()).toMatchObject({ x: { relativeTo: 'page', align: 'center' }, y: { relativeTo: 'line', offset: 5 } });
  data[posrelh + 2] = 0;
  expect(where()).toMatchObject({ x: { relativeTo: 'margin', align: 'center' } });
  data[posrelh + 2] = 5;
  expect(where()).toMatchObject({ x: { relativeTo: 'rightMargin', align: 'center' } });
});
it('says that a space is a number where the style says it is automatic, which else would win', () => {
  const styles = { ...createDocument().styles, Web: { type: 'paragraph', name: 'Web', custom: true, paragraph: { spaceBefore: 'auto' } } } as never;
  const data = write(createDocument(text(paragraph('a', { style: 'Web', spaceBefore: 0 })), { styles })), space = (): object => (read(data).body.blocks[0] as Extract<Block, { type: 'paragraph' }>).props;
  expect(space()).toMatchObject({ spaceBefore: 0 });
  const at = Buffer.from(data).lastIndexOf(Buffer.from([0x5b, 0x24, 0])); // sprmPFDyaBeforeAuto becomes sprmPFKeep
  data[at] = 0x05;
  expect(space()).toMatchObject({ spaceBefore: 'auto' });
});
it('writes shapes that share a text', () => {
  const box = (id: string, part: number): Inline => embed({ type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, textFlow: { id: 'f', part }, ...(part === 0 && { text: text('shared') }) }, anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'none' } });
  const made = inlines(trip([paragraph([box('2', 1), box('1', 0)])])).map((own) => (own.embed as unknown as { drawing: { textFlow: { id: string; part: number }; text?: RichText } }).drawing);
  expect(made.map(({ textFlow, text: own }) => [textFlow.part, own && words(own)])).toEqual([[1, undefined], [0, ['shared']]]);
  expect(made[0]!.textFlow.id).toBe(made[1]!.textFlow.id);
});
it('takes a box that is its own next one, as Word writes them, for one alone', () => {
  const box = (id: string, part: number): Inline => embed({
    type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, textFlow: { id: 'f', part }, ...(part === 0 && { text: text('shared') }) },
    anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' },
  });
  const data = write(createDocument(text(paragraph([box('1', 0), box('2', 1)])))), at = Buffer.from(data).indexOf(Buffer.from([0x8a, 0, 2, 4, 0, 0])); // hspNext: 0x402
  const first = (): object => (inlines(read(data))[0]!.embed as unknown as { drawing: object }).drawing;
  expect(first()).toHaveProperty('textFlow');
  data[at + 2] = 1;
  expect(first()).not.toHaveProperty('textFlow');
});
it('writes symbols, and reads those of Unicode as characters in that font', () => {
  const data = write(createDocument(text(paragraph([run('\uf0a7', { font: { symbol: 'Wingdings' } })])))), at = Buffer.from(data).indexOf(Buffer.from([0xa7, 0xf0]));
  expect(inlines(read(data))).toMatchObject([{ text: '\uf0a7', props: { font: { symbol: 'Wingdings' } } }]);
  data.set([0xc4, 0x03], at);
  expect(inlines(read(data))).toMatchObject([{ text: 'τ', props: { font: { latin: 'Wingdings', other: 'Wingdings' } } }]);
});
it('writes the text of each box that begins a flow, though a copied box has the same id', () => {
  const box = (id: string, part: number, content?: string): Inline => embed({
    type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, textFlow: { id: 'f', part }, ...(content && { text: text(content) }) },
    anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' },
  });
  const made = inlines(trip([paragraph([box('1', 0, 'one'), box('2', 0, 'two'), box('3', 1)])])).map((own) => (own.embed as unknown as { drawing: { textFlow?: { part: number }; text?: RichText } }).drawing);
  expect(made.map(({ textFlow, text: own }) => [textFlow?.part, own && words(own)])).toEqual([[undefined, ['one']], [0, ['two']], [1, undefined]]);
});
it('puts the text of a shape into the line where no shape can be', () => {
  const box = (id: string, content: RichText): Inline => embed({
    type: 'drawing', drawing: { type: 'shape', id, frame: { x: 0, y: 0, width: 100, height: 50 }, geometry: { preset: 'rect' }, text: content },
    anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'square' },
  });
  const [made] = inlines(trip([paragraph([box('1', text(paragraph([run('before '), box('2', text('one', '', 'two')), run('after')])))])]));
  expect(words((made!.embed as unknown as { drawing: { text: RichText } }).drawing.text)).toEqual(['before one\ntwo\nafter']);
});
it('writes the drawings of a header once for each section that has it', () => {
  const headers = { default: 'h' }, { headers: made } = trip([paragraph('one', { section: { ...createDocument().section, width: 400, height: 500, headers } } as never), 'two'], {
    section: { ...createDocument().section, headers }, headers: { h: text(paragraph([embed({ type: 'drawing', drawing: picture('1'), anchor: { x: { relativeTo: 'column' }, y: { relativeTo: 'paragraph' }, wrap: 'none' } })])) }, media,
  });
  expect(Object.values(made).map(({ blocks }) => (blocks[0] as Extract<Block, { type: 'paragraph' }>).content.length)).toEqual([1, 1]);
});
it('writes the plain list of documents that define none, and reads a list without a definition as none', () => {
  const items = ['One', 'Two'].map((words) => paragraph(words, { list: { id: '7', level: 0 } })), { body, lists, listDefinitions } = trip(items, { lists: {}, listDefinitions: {} });
  const listsOf = (blocks: readonly Block[]): unknown[] => blocks.map((block) => (block as Paragraph).props.list);
  expect(listsOf(body.blocks)).toEqual([{ id: '1', level: 0 }, { id: '1', level: 0 }]);
  expect(listDefinitions[lists['1']!.definition]!.levels[0]).toMatchObject({ format: 'decimal', text: '%1.' });
  const other = { listDefinitions: { a: { levels: [{ format: 'decimal', text: '%1' }] } }, lists: { 7: { definition: 'gone' }, 8: { definition: 'a' } } } as const;
  expect(listsOf(trip(items, other).body.blocks)).toEqual([null, null]);
});
it('writes the levels of a list that leaves them to a list style', () => {
  const { lists, listDefinitions } = trip(['a'], {
    listDefinitions: { a: { levels: [], numberingStyle: 'Mine' }, b: { levels: [{ format: 'upperLetter', text: '%1)' }], styleLink: 'Mine' } }, lists: { 1: { definition: 'a' }, 2: { definition: 'b' } },
    styles: { Mine: { type: 'list', name: 'Mine', paragraph: { list: { id: '2', level: 0 } } } },
  });
  expect(listDefinitions[lists['1']!.definition]!.levels[0]).toMatchObject({ format: 'upperLetter', text: '%1)' });
});
it('says when numbers have a format that there is none of', () => {
  const told: string[] = [], levels = [{ format: 'custom', customFormat: '001, 002, 003, ...', text: '%1.' }] as const;
  write({ ...createDocument(), listDefinitions: { a: { levels } }, lists: { 1: { definition: 'a' } } }, false, { onWarning: ({ message }) => told.push(message) });
  expect(told).toEqual(['Numbers in a format of their own cannot be written in this format']);
});
it('writes the sides of paragraphs that only their style turns right to left', () => {
  const styles = { ...createDocument().styles, Rtl: { type: 'paragraph', name: 'Rtl', paragraph: { rtl: true } }, More: { type: 'paragraph', name: 'More', basedOn: 'Rtl', paragraph: { indentStart: 20 } } } as const;
  const { body, styles: made } = trip([paragraph('a', { style: 'More', align: 'end' }), paragraph('b', { style: 'Rtl', indentEnd: 10 })], { styles });
  expect(made['More']!.paragraph).toEqual({ indentStart: 20 });
  expect(body.blocks.map((block) => (block as Paragraph).props)).toEqual([{ style: 'More', align: 'end' }, { style: 'Rtl', indentEnd: 10 }]);
});
it('writes that a paragraph is in no list, whichever way it is said', () => {
  const { body } = trip([paragraph('a', { list: null }), paragraph('b', { list: NO_LIST })]);
  expect(body.blocks.map((block) => (block as Extract<Block, { type: 'paragraph' }>).props.list)).toEqual([null, null]);
});
it('writes the pictures of lists', () => {
  const level = { format: 'bullet', text: '\u2022', picture: 'p', pictureSize: { width: 12, height: 10 } }, document = trip([paragraph('a', { list: { id: '1', level: 0 } })], { media, listDefinitions: { a: { type: 'single', levels: [level] } }, lists: { 1: { definition: 'a' } } });
  const [made] = Object.values(document.listDefinitions)[0]!.levels;
  expect(made).toMatchObject({ format: 'bullet', pictureSize: { width: 12, height: 10 } });
  expect(document.media[made!.picture!]!.data).toEqual(PIXEL);
  expect(inlines(document)).toMatchObject([{ text: 'a' }]);
});
it('reads the chart of an embedded graph', () => {
  const records = new RecordWriter(), nested = (write: () => void): void => { records.record(C.Begin); write(); records.record(C.End); };
  writeBof(records, 5);
  records.record(RECORD.EOF);
  writeBof(records, 0x8000);
  records.record(0x1052, (out) => out.u32(0)); // the sheet of the graph, and a number in it
  records.record(RECORD.Number, (out) => out.u16(1).u16(1).u8(0).u16(0).f64(12));
  records.record(C.Chart, (out) => out.zeros(16));
  nested(() => {
    records.record(C.Series, (out) => out.zeros(12));
    nested(() => records.record(C.BRAI, (out) => out.u8(1).u8(2).u16(0).u16(0).u16(1)));
    records.record(C.AxisParent, (out) => out.zeros(18));
    nested(() => { records.record(C.ChartFormat, (out) => out.zeros(20)); nested(() => records.record(C.Bar, (out) => out.zeros(6))); });
  });
  records.record(RECORD.EOF);
  const graph = { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: writeCfb({ entries: [['Workbook', records.out.copy()]] }) };
  const object = { type: 'object', id: '1', frame: { x: 0, y: 0, width: 40, height: 30 }, program: 'MSGraph.Chart.8', data: 'graph', image: { type: 'image', media: 'p' } };
  const [made] = inlines(trip([paragraph([embed({ type: 'drawing', drawing: object })])], { media: { ...(media as object), graph } as never }));
  expect(made!.embed).toMatchObject({ drawing: { type: 'object', program: 'MSGraph.Chart.8', chart: { plots: [{ type: 'bar' }], series: [{ values: { values: [12] } }] } } });
});
it('writes embedded documents, old and new, with their picture', () => {
  const old = writeCfb({ clsid: '00020820-0000-0000-C000-000000000046', entries: [['Workbook', new Uint8Array([1, 2, 3])]] });
  const object = (id: string, data: string, program: string): Inline => embed({ type: 'drawing', drawing: { type: 'object', id, frame: { x: 0, y: 0, width: 40, height: 30 }, program, data, image: { type: 'image', media: 'p' } } });
  const document = trip([paragraph([object('1', 'o', 'Excel.Sheet.8'), object('2', 'n', 'Excel.Sheet.12')])], {
    media: { ...(media as object), o: { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: old }, n: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: new Uint8Array([80, 75, 3, 4]) } } as never,
  });
  const made = inlines(document).map((own) => (own.embed as unknown as { drawing: { program: string; data: string; image: { media: string } } }).drawing);
  expect(made.map(({ program }) => program)).toEqual(['Excel.Sheet.8', 'Excel.Sheet.12']);
  expect(readStream(readCfb(document.media[made[0]!.data]!.data), 'Workbook')).toEqual(new Uint8Array([1, 2, 3]));
  expect(document.media[made[1]!.data]!.data).toEqual(new Uint8Array([80, 75, 3, 4]));
  expect(document.media[made[0]!.image.media]!.data).toEqual(PIXEL);
});
it('writes embedded documents beside the text as pictures whose text they are', () => {
  const old = writeCfb({ entries: [['Workbook', new Uint8Array([1, 2, 3])]] }), frame = { x: 0, y: 0, width: 40, height: 30 };
  const drawing = { type: 'object', id: '1', frame, program: 'Excel.Sheet.8', data: 'o', image: { type: 'image', media: 'p' } }, anchor = { x: { relativeTo: 'page', offset: 100 }, y: { relativeTo: 'paragraph', offset: 20 }, wrap: 'square' };
  const document = trip([paragraph([run('a'), embed({ type: 'drawing', drawing, anchor })])], { media: { ...(media as object), o: { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: old } } as never });
  const made = inlines(document)[1]!.embed as unknown as { drawing: { data: string }; anchor: object };
  expect(made).toMatchObject({ drawing: { type: 'object', program: 'Excel.Sheet.8', frame: { width: 40, height: 30 } }, anchor: { wrap: 'square' } });
  expect(readStream(readCfb(document.media[made.drawing.data]!.data), 'Workbook')).toEqual(new Uint8Array([1, 2, 3]));
});
it('keeps macros, also those of .docm', () => {
  const project = writeCfb({ entries: [['PROJECT', new Uint8Array([7])]] }), { kept } = trip(['a'], { kept: { format: 'docx', parts: { 'word/vbaProject.bin': { type: VBA, data: project } } } });
  expect(readStream(readCfb(kept!.parts[MACROS]!.data), 'PROJECT')).toEqual(new Uint8Array([7]));
});
it('writes who may edit what, and the color of the pages', () => {
  const document = trip([paragraph([embed({ type: 'permissionStart', id: '1', group: 'everyone' }), run('a'), embed({ type: 'permissionEnd', id: '1' }), embed({ type: 'permissionStart', id: '2', editor: 'x@example.com' }), run('b'), embed({ type: 'permissionEnd', id: '2' })])], {
    background: { rgb: 'FFEECC' }, settings: { ...createDocument().settings, showBackground: true },
  });
  expect(inlines(document)).toMatchObject([
    { embed: { type: 'permissionStart', group: 'everyone' } }, { text: 'a' }, { embed: { type: 'permissionEnd' } }, { embed: { type: 'permissionStart', editor: 'x@example.com' } }, { text: 'b' }, { embed: { type: 'permissionEnd' } },
  ]);
  expect(document.background).toEqual({ rgb: 'FFEECC' });
});
it('writes the fonts of the theme by the names they have there', () => {
  const { defaults } = trip(['a'], { defaults: { character: { font: { latin: '+mn-lt' } }, paragraph: {} } });
  expect(defaults.character.font?.latin).toBe('Aptos');
});
it('writes smart tags, in each other too', () => {
  const start = (name: string, extra?: string): Inline => embed({ type: 'controlStart', kind: 'smartTag', element: { name, uri: 'urn:x' }, ...(extra && { extra }) }), end = embed({ type: 'controlEnd' });
  const content = [start('address'), start('Street', '<w:attr w:name="ProductID" w:val="1 &amp; &quot;2&quot;"/>'), run('Main St'), end, run(', '), start('place'), start('City'), run('Rome'), end, end, end, run('.')];
  expect(inlines(trip([paragraph(content)]))).toMatchObject(content);
});

it('reads a file whose header is wrong about its own size', () => {
  const file = readCfb(write(createDocument(text('Still there')))), main = readStream(file, 'WordDocument')!.slice();
  for (const at of [32, 62, 152]) main.set([0xff, 0], at); // the counts of numbers of two, four and eight bytes
  expect(words(read(writeCfb({ entries: [...file.entries, ['WordDocument', main]] })).body)).toEqual(['Still there']);
});
// [MS-OFFCRYPTO] 2.3.7.4 to 2.3.7.6, worked out for the password "pass".
const KEY = 0x7910cb83, ARRAY = Buffer.from('300cb105d543f7e1f743d4fc08e38fbc', 'hex');
it('opens files that were only obfuscated', () => {
  const file = readCfb(write(createDocument(text('Not much of a secret')))), obfuscate = (stream: Uint8Array, plain = 0): Uint8Array =>
    stream.map((byte, i) => (i < plain || byte === 0 || byte === ARRAY[i % 16] ? byte : byte ^ ARRAY[i % 16]!));
  const main = readStream(file, 'WordDocument')!.slice(), view = new DataView(main.buffer);
  view.setUint16(10, view.getUint16(10, true) | 0x8100, true);
  view.setUint32(14, KEY, true);
  const data = writeCfb({ entries: [['WordDocument', obfuscate(main, 68)], ['1Table', obfuscate(readStream(file, '1Table')!)]] });
  expect(Buffer.from(data).includes(Buffer.from('secret', 'utf16le'))).toBe(false);
  expect(words(read(data, { password: 'pass' }).body)).toEqual(['Not much of a secret']);
  expect(() => read(data, { password: 'word' })).toThrow(/password/i);
});
it('protects everything with a password but macros, of which it warns', async () => {
  const image = { type: 'image', media: 'p' }, book = writeCfb({ entries: [['Workbook', new TextEncoder().encode('secret sheet')]] }), vba = writeCfb({ entries: [['VBA', { entries: [['dir', new Uint8Array(4)]] }]] });
  const object = embed({ type: 'drawing', drawing: { type: 'object', id: '1', frame: { x: 0, y: 0, width: 40, height: 30 }, program: 'Excel.Sheet.8', data: 'o', image } });
  const document = createDocument(text('secret text', paragraph([object])), {
    properties: { title: 'secret title' }, media: { ...(media as object), o: { type: 'application/vnd.openxmlformats-officedocument.oleObject', data: book } }, kept: { format: 'doc', parts: { [MACROS]: { type: VBA, data: vba } } },
  } as never), told: string[] = [];
  const data = await doc.write!(document, { password: 'pass', onWarning: ({ message }) => told.push(message) }), bytes = Buffer.from(data);
  for (const word of ['secret text', 'secret sheet', 'secret title']) expect([bytes.includes(word), bytes.includes(Buffer.from(word, 'utf16le'))]).toEqual([false, false]);
  expect(told).toEqual([expect.stringMatching(/^Macros/)]);
  expect(() => read(data)).toThrow(expect.objectContaining({ reason: 'password' }));
  expect(() => read(data, { password: 'other' })).toThrow(expect.objectContaining({ reason: 'password' }));

  const opened = read(data, { password: 'pass' }), [found] = inlines(opened, 1);
  expect([words(opened.body)[0], opened.properties.title]).toEqual(['secret text', 'secret title']);
  const { drawing } = found!.embed as unknown as { drawing: { type: string; data: string } };
  expect(drawing.type).toBe('object');
  expect(new TextDecoder().decode(readStream(readCfb(opened.media[drawing.data]!.data), 'Workbook'))).toBe('secret sheet');
});
it('writes phonetic guides as the fields that Word has for them', () => {
  const open = (own: string): RichText => ({ blocks: [{ type: 'paragraph', props: {}, content: [run(own)], open: true }] });
  const ruby = { type: 'ruby', base: open('漢字'), text: open('かんじ'), align: 'distributeSpace', raise: 9, size: 5 };
  expect(inlines(trip([paragraph([run('a'), embed(ruby), run('b')])]))).toMatchObject([{ text: 'a' }, { embed: ruby }, { text: 'b' }]);
});
it('says what it cannot write, each thing once', () => {
  const told: string[] = [], note = embed({ type: 'footnote', content: text(paragraph([embed({ type: 'footnote', content: text('b') }), embed({ type: 'footnote', content: text('c') })])) });
  const math = embed({ type: 'math', omml: '<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>' });
  write(createDocument(text(paragraph([note, math, math]))), false, { onWarning: ({ message }) => told.push(message) });
  expect(told).toEqual(['Notes on anything but the main text cannot be written in this format', 'What equations look like, which are written in one line, cannot be written in this format']);
});
it('switches on in older documents what Word does, and writes what the document says', () => {
  const on = (size: number): readonly string[] => Object.keys(readSettings(new Uint8Array(size), 0).compatibility), [oldest, older, newer] = [500, 616, 674].map(on) as [string[], string[], string[]];
  expect([oldest, older, newer].map((names) => ['layoutRawTableWidth', 'splitPgBreakAndParaMark'].map((name) => names.includes(name)))).toEqual([[true, true], [false, true], [false, false]]);
  const { settings } = createDocument(), dates = { created: 0, modified: 0, printed: 0 }, bit = (compatibility: object): number => writeSettings({ settings: { ...settings, compatibility: { ...compatibility } }, mathFont: 0, dates })[515]! & 8;
  expect([bit({}), bit({ splitPgBreakAndParaMark: true })]).toEqual([0, 8]);
});
it('says that tracked changes are shown, unless they are not', () => {
  const extra = '<w:revisionView w:markup="0"/>';
  expect(trip(['a']).settings.extra).toBeUndefined();
  expect(trip(['a'], { settings: { ...createDocument().settings, extra } }).settings.extra).toBe(extra);
});
it('reads the label of a button from its code, where it is formatted', () => {
  const label = run('o', { size: 16 }), code: RichText = { blocks: [paragraph([run('MACROBUTTON Tick '), label])] };
  const [start, result, end] = inlines(trip([paragraph([embed({ type: 'fieldStart', instruction: 'MACROBUTTON Tick o', code }), embed({ type: 'fieldEnd' })])]));
  expect(start!.embed).toMatchObject({ instruction: 'MACROBUTTON Tick o', code: { blocks: [{ content: [{ text: 'MACROBUTTON Tick ' }, label] }] } });
  expect([result, end]).toMatchObject([label, { embed: { type: 'fieldEnd' } }]);
});
it('shows nothing for a button that has only switches', () => {
  const instruction = 'GOTOBUTTON  \\* MERGEFORMAT ', content = trip([paragraph([embed({ type: 'fieldStart', instruction }), embed({ type: 'fieldEnd' })])]);
  expect(words(content.body)).toEqual(['··']); // its two ends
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
it('gives text without a style the default one, also where that is not Normal', () => {
  const styles = { Normal: { type: 'paragraph', name: 'Normal' }, Body: { type: 'paragraph', name: 'Body', custom: true, default: true, basedOn: 'Normal', paragraph: { spaceAfter: 10 } } } as const;
  const before = { style: 'Normal' }, { body } = trip(['a', paragraph('b', { style: 'Normal' }), paragraph('c', { formatChange: { author: 'A', before } })], { styles });
  expect(body.blocks.map((block) => (block as Paragraph).props.style)).toEqual(['Body', undefined, 'Body']);
});
it('says in tables what their style says of text, also where the document has no style for all text', () => {
  const styles = { Normal: { type: 'paragraph', name: 'Normal' }, Small: { type: 'table', name: 'Small', custom: true, character: { size: 8 } } } as const, defaults = { character: { size: 16 }, paragraph: {} };
  const document = { styles, defaults }, inCell = (blocks: readonly unknown[]): number | undefined => (blocks[0] as Table).rows[0]!.cells[0]!.content.blocks.map((block) => (block as Paragraph).content[0]!.props.size)[0];
  expect(inCell(trip([table([[cell('a')]], { props: { style: 'Small' } })], document).body.blocks)).toBe(8);
});
it('takes the frame of a paragraph for all of it, and an empty one for none, whatever the style has', () => {
  const at = { x: { relativeTo: 'page', offset: 10 }, y: { relativeTo: 'page', offset: 20 } }, styles = { ...createDocument().styles, Boxed: { type: 'paragraph', name: 'Boxed', custom: true, paragraph: { frame: { ...at, width: 90, marginX: 7, wrap: 'around' } } } } as const;
  const { body } = trip([paragraph('a', { style: 'Boxed' }), paragraph('b', { style: 'Boxed', frame: {} }), paragraph('c', { style: 'Boxed', frame: { ...at, wrap: 'notBeside' } })], { styles } as never);
  expect(body.blocks.map((block) => (block as Paragraph).props.frame)).toEqual([undefined, {}, { ...at, wrap: 'notBeside' }]);
});
it('writes styles that are based on each other so that one is based on none', () => {
  const style = (name: string, basedOn: string): object => ({ type: 'paragraph', name, custom: true, basedOn }), { styles } = trip(['a'], { styles: { ...createDocument().styles, One: style('One', 'Two'), Two: style('Two', 'One') } as never });
  expect([styles['One']!.basedOn, styles['Two']!.basedOn]).toEqual([undefined, 'One']);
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
it('writes levels of lists only as the format has them', () => {
  const level = (format: string, words: string): ListLevel => ({ start: 1, format, text: words });
  const { listDefinitions } = trip([paragraph('a', { list: { id: '1', level: 0 } })], {
    lists: { 1: { definition: '0' } }, listDefinitions: { 0: { type: 'multilevel', levels: [level('decimalFullWidth2', '%1%3.'), level('bullet', '->'), level('bullet', '-')] } },
  });
  expect(Object.values(listDefinitions)[0]!.levels.slice(0, 3)).toMatchObject([{ format: 'decimalFullWidth', text: '%1.' }, { format: 'none', text: '->' }, { format: 'bullet', text: '-' }]);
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
