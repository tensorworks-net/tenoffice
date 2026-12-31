import { expect, test } from 'vitest';
import { letterLook } from '../../core/drawing/paint/letters.ts';
import { NO_LIST, type CharacterProps, type ParagraphProps } from '../../core/text/properties.ts';
import { paragraph, richText, type Block } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { CellProps, Style, Table, TableProps, WordDocument } from '../model.ts';
import { resolveNumber, resolveParagraph, resolveRun, resolveTable } from './index.ts';

const style = (type: Style['type'], more: Partial<Style> = {}): Style => ({ type, name: 'x', ...more });
const documentWith = (styles: WordDocument['styles'], more: Partial<WordDocument> = {}): WordDocument =>
  createDocument('', { styles, defaults: { character: { size: 10 }, paragraph: {} }, ...more });

// What a run looks like in a paragraph of a document.
const look = (document: WordDocument, props: CharacterProps, around: ParagraphProps = {}) => resolveRun(document, props, resolveParagraph(document, around), letterLook);

test('what is nearer to the text wins', () => {
  const document = documentWith({
    Normal: style('paragraph', { default: true, character: { size: 11, italic: true }, paragraph: { spaceAfter: 8, align: 'center' } }),
    Quote: style('paragraph', { basedOn: 'Normal', character: { size: 12 }, paragraph: { align: 'end' } }),
    Strong: style('character', { character: { bold: true, size: 13 } }),
  });
  expect(resolveParagraph(document, {}).props).toMatchObject({ spaceAfter: 8, align: 'center' });
  expect(resolveParagraph(document, { style: 'Quote', spaceAfter: 2 }).props).toMatchObject({ spaceAfter: 2, align: 'end' });
  expect(look(document, {}).style).toMatchObject({ size: 11, italic: true });
  expect(look(document, {}, { style: 'Quote' }).style).toMatchObject({ size: 12, italic: true });
  expect(look(document, { style: 'Strong' }, { style: 'Quote' }).style).toMatchObject({ size: 13, bold: true, italic: true });
  expect(look(document, { style: 'Strong', size: 20, bold: false }).style).toMatchObject({ size: 20 });
  expect(look(document, { style: 'Strong', bold: false }).props.bold).toBe(false);
});

test('an indent in characters wins over one in points, unless it is 0', () => {
  const document = documentWith({ List: style('paragraph', { paragraph: { indentFirst: 21, indentFirstChars: 2 } }) });
  expect(resolveParagraph(document, { style: 'List' }).props.indentFirst).toBe(20);
  expect(resolveParagraph(document, { style: 'List', indentFirst: 5 }).props.indentFirst).toBe(20);
  expect(resolveParagraph(document, { style: 'List', indentFirst: 5, indentFirstChars: 0 }).props.indentFirst).toBe(5);
});

test('toggles that styles turn on twice are off again', () => {
  const document = documentWith({
    Heading: style('paragraph', { character: { bold: true, italic: true } }),
    Strong: style('character', { character: { bold: true } }),
  });
  expect(look(document, { style: 'Strong' }, { style: 'Heading' }).props).toMatchObject({ bold: false, italic: true });
  expect(look(document, { style: 'Strong', bold: true }, { style: 'Heading' }).props.bold).toBe(true);
});

test('styles that are based on each other come to an end', () => {
  const document = documentWith({ A: style('paragraph', { basedOn: 'B', character: { size: 9 } }), B: style('paragraph', { basedOn: 'A', character: { bold: true } }) });
  expect(look(document, {}, { style: 'A' }).style).toMatchObject({ size: 9, bold: true });
});

test('the same question gets the same answer', () => {
  const document = documentWith({}), props = { align: 'center' } as const, own = { bold: true };
  const resolved = resolveParagraph(document, props);
  expect(resolveParagraph({ ...document, body: richText('new') }, props)).toBe(resolved);
  expect(resolveRun(document, own, resolved)).toBe(resolveRun(document, own, resolved));
});

test('fonts of the theme, and which of them by language', () => {
  const theme = { ...createDocument().theme, minor: { latin: 'Aptos', eastAsian: '', complex: '', scripts: { Jpan: 'Yu Mincho' } } };
  const document = documentWith({}, { theme, settings: { ...createDocument().settings, themeLanguages: { eastAsian: 'ja-JP' } } });
  expect(look(document, { font: { latin: '+mn-lt', eastAsian: '+mn-ea' } }).style.font).toMatchObject({ latin: 'Aptos', eastAsian: 'Yu Mincho' });
  expect(look(document, { font: { latin: '+mn-lt', complex: '+mn-cs' }, rtl: true }).style.font).toMatchObject({ latin: 'Aptos', complex: 'Times New Roman' }); // no such language: not the theme's Latin font
});

test('the font, size and weight for complex scripts are for what is marked as such, but for numbers of lists and in documents of LibreOffice', () => {
  const props: CharacterProps = { font: { latin: 'Georgia', complex: 'David' }, size: 11, sizeComplex: 30, boldComplex: true };
  const complex = { font: { latin: 'Georgia', complex: 'David' }, sizeComplex: 30, boldComplex: true }, document = documentWith({});
  expect(look(document, { ...props, rtl: true }).style).toMatchObject(complex);
  expect(look(document, { ...props, complex: true }).style).toMatchObject(complex);
  const { style: plain } = look(document, props);
  expect([plain.font, plain.sizeComplex, plain.boldComplex]).toEqual([{ latin: 'Georgia' }, undefined, undefined]);
  expect(look(documentWith({}, { settings: { ...document.settings, textRules: 'writer' } }), props).style).toMatchObject(complex);
  // Word 2021 has א in David and the period after it in Georgia; in a paragraph from right to left, both in David. The mark of its paragraph changes nothing.
  const number = (around: ParagraphProps, mark: CharacterProps) => resolveNumber(document, { ...props, ...mark }, resolveParagraph(document, around));
  expect([number({}, {}), number({}, { rtl: true }), number({ rtl: true }, {})].map(({ style, props: { rtl } }) => [style.font.complex, rtl])).toEqual([['David', undefined], ['David', undefined], ['David', true]]);
});

test('text without a color of its own is white on black', () => {
  const document = documentWith({}), dark = { fill: { rgb: '000000' } } as const;
  expect(look(document, {}).style.fill).not.toEqual(look(document, { shading: dark }).style.fill);
  expect(look(document, {}, { shading: dark }).style.fill).toEqual(look(document, { shading: dark }).style.fill);
  const onPage = (showBackground: boolean): WordDocument => ({ ...document, background: dark.fill, settings: { ...document.settings, showBackground } });
  expect(look(onPage(true), {}).style.fill).toEqual(look(document, { shading: dark }).style.fill);
  expect(look(onPage(false), {}).style.fill).toEqual(look(document, {}).style.fill);
});

// ---- lists ----

const LISTS: Partial<WordDocument> = {
  listDefinitions: { d: { levels: [{ format: 'decimal', text: '%1.', paragraph: { indentStart: 36, indentFirst: -18 }, character: { bold: true } }] } }, lists: { a: { definition: 'd' } },
};

test('the indents of a list come between the style and the paragraph', () => {
  const document = documentWith({ Item: style('paragraph', { paragraph: { indentStart: 10 } }), Listed: style('paragraph', { paragraph: { list: { id: 'a', level: 0 }, indentStart: 20 } }) }, LISTS);
  const list = { id: 'a', level: 0 };
  expect(resolveParagraph(document, { style: 'Item', list }).props).toMatchObject({ indentStart: 36, indentFirst: -18 });
  expect(resolveParagraph(document, { style: 'Item', list, indentStart: 50 }).props).toMatchObject({ indentStart: 50, indentFirst: -18 });
  expect(resolveParagraph(document, { style: 'Listed' }).props).toMatchObject({ indentStart: 20, indentFirst: -18 });
});

test('turning numbering off clears inherited start and first-line indents only', () => { // tdf132752
  const document = documentWith({
    Base: style('paragraph', { paragraph: { indentStart: 34, indentFirst: -17, indentEnd: 40 } }),
    List: style('paragraph', { basedOn: 'Base', paragraph: { list: { id: 'a', level: 0 }, indentStart: 24, indentFirst: -15, indentEnd: 30 } }),
    Off: style('paragraph', { basedOn: 'List', paragraph: { list: null, indentStart: 23 } }),
    Keep: style('paragraph', { basedOn: 'List', paragraph: { indentStart: 23 } }),
    Chars: style('paragraph', { paragraph: { indentStartChars: 2, indentFirstChars: -1, indentEndChars: 3 } }),
  }, LISTS);
  const indents = (props: ParagraphProps, doc = document) => {
    const { indentStart = 0, indentFirst = 0, indentEnd = 0 } = resolveParagraph(doc, props).props;
    return [indentStart, indentFirst, indentEnd];
  };
  expect(indents({ style: 'Keep' })).toEqual([23, -15, 30]);
  expect(indents({ style: 'Off' })).toEqual([23, 0, 30]);
  expect(indents({ style: 'Off', list: NO_LIST })).toEqual([0, 0, 30]);
  expect(indents({ style: 'List', list: null, indentFirst: 7 })).toEqual([0, 7, 30]);
  expect(indents({ style: 'Base', list: null })).toEqual([0, 0, 40]);
  expect(indents({ style: 'Chars', list: NO_LIST, indentStart: 24 })).toEqual([24, 0, 30]);
  expect(indents({ style: 'Base', list: null }, { ...document, settings: { ...document.settings, textRules: 'writer' } })).toEqual([34, -17, 40]);
});

test('a number looks like the paragraph mark, with what the level says', () => {
  const document = documentWith({}, LISTS), resolved = resolveParagraph(document, { list: { id: 'a', level: 0 } });
  expect(resolveNumber(document, { size: 20, underline: 'single' }, resolved).style).toMatchObject({ size: 20, bold: true });
});

test('the level of a list may have a style for its number', () => {
  const listDefinitions = { d: { levels: [{ format: 'bullet', text: 'x', character: { style: 'Mark', italic: true } }] } } as const;
  const document = documentWith({ Mark: style('character', { character: { size: 30, bold: true } }) }, { ...LISTS, listDefinitions });
  expect(resolveNumber(document, undefined, resolveParagraph(document, { list: { id: 'a', level: 0 } })).style).toMatchObject({ size: 30, bold: true, italic: true });
});

// ---- tables ----

const cell = (props: CellProps = {}, blocks: Block[] = [paragraph('x')]) => ({ props, content: richText(blocks) });
const table = (props: TableProps, rows = 3, columns = 3): Table => ({
  type: 'table', block: true, props, columns: Array.from({ length: columns }, () => 50),
  rows: Array.from({ length: rows }, () => ({ props: {}, cells: Array.from({ length: columns }, () => cell()) })),
});
const line = { style: 'single', width: 1 }, thick = { style: 'thick', width: 2 };

const GRID = style('table', {
  table: { borders: { top: line, insideHorizontal: line }, rowBandSize: 1, cellMargins: { start: 5 } }, paragraph: { spaceAfter: 0 }, character: { size: 8 },
  conditions: { firstRow: { character: { bold: true }, cell: { shading: { fill: { rgb: '000000' } } } }, oddRows: { cell: { shading: { fill: { rgb: 'EEEEEE' } } } }, firstColumn: { character: { italic: true } } },
});

test('a table style with its conditions, where the look of the table asks for them', () => {
  const document = documentWith({ Grid: GRID });
  const { rows } = resolveTable(document, table({ style: 'Grid', look: { firstRow: true, firstColumn: true, bandedRows: true } }));
  const fills = rows.map((row) => row.cells.map((each) => each.props.shading?.fill));
  expect(fills).toEqual([Array(3).fill({ rgb: '000000' }), Array(3).fill({ rgb: 'EEEEEE' }), Array(3).fill(undefined)]);
  const first = resolveParagraph(document, {}, rows[0]!.cells[0]!.place), other = resolveParagraph(document, {}, rows[1]!.cells[1]!.place);
  expect(resolveRun(document, {}, first).style).toMatchObject({ size: 8, bold: true, italic: true });
  expect(resolveRun(document, {}, other).props).not.toHaveProperty('bold', true);
  expect(first.props.spaceAfter).toBe(0);
  // White on the black of the first row.
  expect(resolveRun(document, {}, first).style.fill).not.toEqual(resolveRun(document, {}, other).style.fill);
});

test('a table that does not say which parts of its style it takes has the first row, the first column and bands', () => {
  const document = documentWith({ Grid: GRID }), asked = { firstRow: true, firstColumn: true, bandedRows: true };
  const [silent, said] = [{ style: 'Grid' }, { style: 'Grid', look: asked }].map((props) => resolveTable(document, table(props)).rows.map((row) => row.cells.map((each) => [each.props, each.place.character])));
  expect(silent).toEqual(said);
});

test('bands are counted from the first row if the style has nothing for headers', () => { // word-table-formats2.docx CF14
  const { firstRow: _, ...conditions } = GRID.conditions!, document = documentWith({ Bands: { ...GRID, conditions } });
  const { rows } = resolveTable(document, table({ style: 'Bands', look: { firstRow: true, bandedRows: true } }));
  expect(rows.map((row) => !!row.cells[0]!.props.shading)).toEqual([true, false, true]);
});

test('that a table style asks for 10 points does not count, unless the document goes by the book', () => { // word-table-formats.docx CF4
  const sizeIn = (size: number, compatibility: Record<string, string>): number => {
    const document = { ...documentWith({ Grid: { ...GRID, character: { size } } }), defaults: { character: { size: 11 }, paragraph: {} } };
    const own = { ...document, settings: { ...document.settings, compatibility } };
    return resolveRun(own, {}, resolveParagraph(own, {}, resolveTable(own, table({ style: 'Grid' })).rows[1]!.cells[1]!.place)).style.size;
  };
  expect([sizeIn(9, {}), sizeIn(10, {}), sizeIn(10, { overrideTableStyleFontSizeAndJustification: '1' })]).toEqual([9, 11, 10]);
});

test('lines between cells and around the table, and those of a cell over both', () => {
  const document = documentWith({ Grid: GRID }), plain = table({ style: 'Grid' }, 2, 1);
  const own: Table = { ...plain, rows: [plain.rows[0]!, { props: {}, cells: [cell({ borders: { bottom: thick } })] }] };
  const [first, second] = resolveTable(document, own).rows.map((row) => row.cells[0]!.props.borders);
  expect(first).toMatchObject({ top: line, bottom: line });
  expect(second).toMatchObject({ top: line, bottom: thick });
});

test('margins of the table count for cells that have none', () => {
  const document = documentWith({ Grid: GRID }), own = table({ style: 'Grid', cellMargins: { end: 7 } }, 1, 1);
  expect(resolveTable(document, own).rows[0]!.cells[0]!.props.margins).toMatchObject({ start: 5, end: 7 });
});

test('a table style inherits Normal Table margins only through its base styles', () => {
  const document = documentWith({
    NormalTable: style('table', { default: true, table: { cellMargins: { start: 6 } } }),
    Grid: style('table', { basedOn: 'NormalTable' }), Alone: style('table'),
  });
  const margins = (props: TableProps) => resolveTable(document, table(props, 1, 1)).rows[0]!.cells[0]!.props.margins;
  expect(margins({})).toMatchObject({ start: 6, end: 5.4 });
  expect(margins({ style: 'Grid' })).toMatchObject({ start: 6, end: 5.4 });
  expect(margins({ style: 'Alone' })).toMatchObject({ start: 0, end: 0 });
  expect(margins({ style: 'Alone', cellMargins: { end: 4 } })).toMatchObject({ start: 0, end: 4 });
});

test('Word takes a conditional row height and keeps the base style’s cantSplit flag', () => {
  const document = documentWith({ Grid: style('table', {
    row: { height: { points: 40, rule: 'atLeast' }, cantSplit: true },
    conditions: { firstRow: { row: { height: { points: 50, rule: 'atLeast' } } } },
  }) });
  const [first, second] = resolveTable(document, table({ style: 'Grid' }, 2, 1)).rows;
  expect(first!.props).toMatchObject({ height: { points: 50, rule: 'atLeast' }, cantSplit: true });
  expect(second!.props.cantSplit).toBe(true);
  expect(second!.props.height).toBeUndefined();
});

test('the highlighter counts in styles of paragraphs, not of characters', () => {
  const highlight = { rgb: 'FFFF00' }, document = documentWith({ marked: style('character', { character: { bold: true, highlight } }), all: style('paragraph', { character: { highlight } }) });
  expect(look(document, { style: 'marked' }).props).toMatchObject({ bold: true });
  expect(look(document, { style: 'marked' }).props.highlight).toBeUndefined();
  expect(look(document, { style: 'marked' }, { style: 'all' }).props.highlight).toEqual(highlight);
});

test('tables of a document without a style for them have hardly any margins', () => {
  const bare = documentWith({});
  expect(resolveTable(bare, table({}, 1, 1)).rows[0]!.cells[0]!.props.margins).toMatchObject({ start: 0.5, end: 0.5 });
});

test('runs that say the same share one style, for what is measured is remembered by it', () => {
  const document = documentWith({}), paragraph = resolveParagraph(document, {});
  const styleOf = (props: CharacterProps) => resolveRun(document, props, paragraph).style;
  expect(styleOf({ bold: true, size: 9 })).toBe(styleOf({ bold: true, size: 9 }));
  expect(styleOf({ bold: true, size: 9 })).not.toBe(styleOf({ bold: true, size: 8 }));
});

test('letters are filled, outlined and lit as shapes are', () => { // WordArt, as in tdf125885_WordArt2.docx
  const RED = { rgb: 'FF0000' }, BLUE = { rgb: '0000FF' };
  const { style } = look(documentWith({}), {
    fill: { type: 'gradient', stops: [{ at: 0, color: RED }, { at: 1, color: BLUE }], angle: 0 },
    outline: { fill: { type: 'solid', color: RED }, width: 2, dash: 'sysDot', cap: 'round' },
    effects: { outerShadow: { color: BLUE, blur: 0, distance: 3, direction: 0 } },
  });
  const place = { x: 0, y: 0, width: 10, height: 10 };
  expect(style.fill.type).toBe('solid'); // for the line below the text
  expect(style.fillAt?.(place)).toMatchObject({ type: 'linear' });
  expect(style.stroke).toMatchObject({ width: 2, cap: 'round', dash: expect.any(Array) });
  expect(typeof style.effects === 'function' && style.effects(place)).toHaveLength(1);
});

test('letters with a shadow, raised and engraved, as Word had them before it had effects', () => {
  const of = (props: CharacterProps) => { const { fill, effects } = look(documentWith({}), props).style; return [fill, effects]; }, RED = { rgb: 'FF0000' };
  expect(of({ shadow: true, size: 24 })).toMatchObject([{ color: [0, 0, 0, 1] }, [{ type: 'shadow', dx: 1, dy: 1, blur: 0 }]]);
  expect(of({ emboss: true, size: 48 })).toMatchObject([{ color: [255, 255, 255, 1] }, [{ dx: 2, dy: 2 }]]);
  expect(of({ engrave: true, size: 48, color: RED })).toMatchObject([{ color: [255, 0, 0, 1] }, [{ dx: -2, dy: -2 }]]);
  expect(of({})[1]).toBeUndefined();
});

test('where a link leads goes along to the page, without what only an editor asks for', () => {
  expect(look(documentWith({}), { link: { url: 'https://example.com', tooltip: 'Go' } }).style.link).toEqual({ url: 'https://example.com' });
  expect(look(documentWith({}), {}).style).not.toHaveProperty('link');
});

test('superscript and small capitals are of whole half points, as in Word, but not in LibreOffice', () => {
  const sizes = (size: number, settings = {}) => {
    const { shift, smallCapitals } = look(documentWith({}, { settings: { ...createDocument().settings, ...settings } }), { size, script: 'super', caps: 'small' }).style;
    return [size * shift!.scale, size * shift!.scale * (smallCapitals ?? 0)].map((value) => Math.round(value * 100) / 100);
  };
  expect([5, 7.5, 9, 12, 15].map((size) => sizes(size)[0])).toEqual([3, 5, 6, 8, 9.5]);
  expect(sizes(12)).toEqual([8, 6.5]);
  expect(sizes(12, { textRules: 'writer' })).toEqual([7.8, 0]);
});
