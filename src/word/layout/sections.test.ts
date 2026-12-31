import { expect, test } from 'vitest';
import { COLUMN_BREAK, embedded, PAGE_BREAK, paragraph, richText, run } from '../../core/text/text.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { SectionProps } from '../model.ts';
import { areasOf } from './areas.ts';
import { paintPage } from './paint.ts';
import { caret, positionAt } from './positions.ts';
import { columnBoxes, marginBox } from './sections.ts';
import type { WordLayout } from './layout.ts';
import { bodiesOf, lay, linesOf, SECTION, textsOf, wordDocument, type Parts } from './testing.ts';

const settings = { defaultTabSize: 36, compatibility: {} };
const lines = (count: number): string => Array.from({ length: count }, (_, i) => `l${i}`).join('\v');
const broken = { pageBreakBefore: true };

test('the gutter is at the left, at the top if the document says so, and inside where margins are mirrored', () => {
  const props: SectionProps = { ...SECTION, marginLeft: 20, gutter: 5 };
  expect(marginBox(props, 1, settings)).toMatchObject({ x: 25, y: 10, width: 85 });
  expect(marginBox(props, 1, { ...settings, gutterAtTop: true })).toMatchObject({ x: 20, y: 15, height: 95 });
  expect(marginBox(props, 2, { ...settings, mirrorMargins: true })).toMatchObject({ x: 10, width: 85 });
});

test('columns of different widths, and from the right', () => {
  const columns = { count: 2, gap: 10, widths: [{ width: 30, gap: 10 }, { width: 60, gap: 0 }] };
  expect(columnBoxes({ ...SECTION, columns }, { x: 10, width: 100 })).toEqual([{ x: 10, width: 30 }, { x: 50, width: 60 }]);
  expect(columnBoxes({ ...SECTION, columns, rtl: true }, { x: 10, width: 100 })).toEqual([{ x: 80, width: 30 }, { x: 10, width: 60 }]);
});

test('a paragraph too long to stay together continues on the next page', () => { // word-keep-together.docx K1 to K4
  const columns = { count: 2, gap: 10 };
  const placed = (count: number, lead: number, settings = {}) => bodiesOf(lay(wordDocument([
    ...(lead ? [paragraph(lines(lead))] : []), paragraph(lines(count), { keepLines: true }),
  ], { section: { columns }, settings }))).map((page) => page.length);
  expect(placed(22, 0)).toEqual([10, 10, 2]);
  expect(placed(12, 5)).toEqual([5, 10, 2]);
  expect(placed(12, 10)).toEqual([10, 10, 2]);
  expect(placed(8, 5)).toEqual([13]);
  expect(placed(12, 0, { textRules: 'writer' })).toEqual([12]);
});

test('a paragraph kept together can skip an empty column for a wider one', () => { // word-column-stops.docx CS3
  const columns = { count: 2, gap: 10, widths: [{ width: 20, gap: 10 }, { width: 70, gap: 0 }] };
  const text = Array(20).fill('aa').join(' ');
  const body = bodiesOf(lay(wordDocument([paragraph(text, { keepLines: true })], { section: { columns } })));
  expect(body).toHaveLength(1);
  expect(body[0]).toHaveLength(4);
  expect(body[0]![0]).toBe('40,10 aa aa aa aa aa');
});

test('a heading before an overlong kept paragraph leaves the occupied page with it', () => { // word-column-stops.docx CS7, CS9
  const section = { columns: { count: 2, gap: 10 } };
  const pages = textsOf(lay(wordDocument([paragraph(lines(10)), paragraph('heading', { keepWithNext: true }),
    paragraph(lines(12), { keepLines: true })], { section })));
  expect(pages.map((page) => page.length)).toEqual([10, 1, 10, 2]);
  expect(pages[1]).toEqual(['heading']);
});

test('a missing later column width stops printing in its section, unlike an overwide column', () => { // Word 2021
  const pages = (missing: boolean, stop: string) => {
    const widths = [{ width: 50, gap: 0 }, { width: 468, gap: 0, missing }];
    const section = { ...SECTION, columns: { count: 2, gap: 0, widths } };
    return bodiesOf(lay(wordDocument([paragraph('a' + stop + 'b', { section }), paragraph('c')])));
  };
  expect(pages(true, COLUMN_BREAK)).toEqual([['10,10 a'], ['10,10 c']]);
  expect(pages(false, COLUMN_BREAK)).toEqual([['10,10 a', '60,10 b'], ['10,10 c']]);
  expect(pages(true, PAGE_BREAK)).toEqual([['10,10 a'], ['10,10 b'], ['10,10 c']]);
});

test('headers for the first page, for even ones, and from the section before', () => {
  const headers = { a: richText('first'), b: richText('even'), c: richText('all') },
    own = { headers: { first: 'a', even: 'b', default: 'c' }, marginTop: 20 };
  const document = wordDocument([paragraph('1'), paragraph('2', broken),
    paragraph('3', { ...broken, section: { ...SECTION, ...own, firstPageDiffers: true } }), paragraph('4'), paragraph('5', broken)], {
    headers, section: { marginTop: 20 }, settings: { evenAndOddHeaders: true },
  });
  expect(lay(document).pages.map(({ header }) => header && linesOf(header.content)[0]!.split(' ')[1])).toEqual(['first', 'even',
    'all', 'even', 'all']);
});

test('the text begins below the header and a gap that stays, where a document says so', () => {
  const bodyOf = (lines: number, props: Partial<SectionProps>) => lay(wordDocument([paragraph('1')], { headers: { a: richText(Array(lines).fill('l').join('\n')) }, section: { headers: { default: 'a' }, footers: { default: 'a' }, headerDistance: 5, footerDistance: 5, ...props } })).pages[0]!;
  const room = { headerRoom: { least: 20, gap: 4 }, footerRoom: { least: 20, gap: 4 } };
  expect(bodyOf(1, room)).toMatchObject({ body: { y: 25 }, footer: { content: { y: SECTION.height - 5 - 16 } } });
  expect(bodyOf(3, room).body.y).toBe(39);
  expect(bodyOf(3, { headerRoom: { ...room.headerRoom, exact: true } }).body.y).toBe(25);
  const line = { style: 'single', width: 1, space: 2 }, framed = bodyOf(1, { ...room, headerRoom: { ...room.headerRoom, borders: { bottom: line, left: line } } }); // 12 + 3 + 4 are less than 20
  expect(framed).toMatchObject({ body: { y: 25 }, header: { content: { x: SECTION.marginLeft + 3, y: 5 }, box: { x: SECTION.marginLeft, y: 5, height: 16 } } });
  expect(bodyOf(3, { ...room, headerRoom: { ...room.headerRoom, borders: { bottom: line } } })).toMatchObject({ body: { y: 5 + 30 + 3 + 4 }, header: { box: { height: 33 } } });
  const withSpace = (olderSpacing: object) => lay(wordDocument([paragraph('1')], { headers: { a: richText([paragraph('a', { spaceAfter: 9 })]) }, section: { headers: { default: 'a' }, headerDistance: 5, marginTop: 1 }, settings: { ...settings, olderSpacing } })).pages[0]!.body.y;
  expect([withSpace({}), withSpace({ noneBelowHeaders: true })]).toEqual([24, 15]);
});

test('the pages after the first may have other margins', () => {
  const { pages } = lay(wordDocument([paragraph('1'), paragraph('2', broken), paragraph('3', broken)], { section: { laterPages: { marginTop: 25 } } }));
  expect(pages.map(({ body }) => body.y)).toEqual([10, 25, 25]);
});

test('page numbers go on through sections, or start again, in the format of the section', () => {
  const document = wordDocument([paragraph('a', { section: { ...SECTION, pageNumbers: { format: 'lowerRoman' } } }),
    paragraph('b', { section: SECTION }), paragraph('c')], { section: { pageNumbers: { start: 7 } } });
  expect(lay(document).pages.map(({ number }) => number.text)).toEqual(['i', '2', '7']);
});

test('the first section can begin on an even page without a leading blank', () => { // tdf135216_evenOddFooter.docx
  const headers = { left: richText('even'), right: richText('odd') };
  const first = (start: 'evenPage' | 'oddPage', number?: number) => {
    const section = { start, headers: { even: 'left', default: 'right' }, ...(number !== undefined && { pageNumbers: { start: number } }) };
    return lay(wordDocument('a', { headers, section, settings: { evenAndOddHeaders: true } }));
  };
  const layout = first('evenPage');
  expect(layout.pages.map((p) => [p.number.value, linesOf(p.header!.content)[0]!.split(' ')[1]])).toEqual([[2, 'even']]);
  expect([first('evenPage', 0), first('evenPage', 3), first('oddPage', 2), first('oddPage', 3)].map((x) => x.pages[0]!.number.value)).toEqual([0, 4, 3, 3]);
});

test('at a restart the display number and the side of the paper are decided separately', () => { // Word 2021
  const numbers = (start: SectionProps['start'], restart: number, settings = {}, first = 1) => {
    const before = { ...SECTION, pageNumbers: { start: first } };
    const doc = wordDocument([paragraph('a', { section: before }), paragraph('b')], {
      section: { start, pageNumbers: { start: restart } }, settings,
    });
    return lay(doc).pages.map(({ number, blank }) => blank ? null : number.value);
  };
  const mirrored = { mirrorMargins: true }, separate = { evenAndOddHeaders: true };
  expect(numbers('oddPage', 2)).toEqual([1, 3]);
  expect(numbers('oddPage', 2, mirrored)).toEqual([1, null, 3]);
  expect(numbers('oddPage', 7, separate, 2)).toEqual([2, 7]);
  expect(numbers('evenPage', 7, separate, 2)).toEqual([2, null, 8]);
  expect(numbers('nextPage', 1, separate)).toEqual([1, null, 1]);
  expect(numbers('nextPage', 0, mirrored)).toEqual([1, 0]);
  expect(numbers('nextPage', 1)).toEqual([1, 1]);
});

test('text at the middle, the bottom or spread over the height of the page', () => {
  const at = (verticalAlign: SectionProps['verticalAlign']) =>
    bodiesOf(lay(wordDocument([paragraph('a'), paragraph('b')], { section: { verticalAlign } })))[0];
  expect([at('center'), at('bottom'), at('justify')]).toEqual([['10,50 a', '10,60 b'], ['10,90 a', '10,100 b'], ['10,10 a', '10,100 b']]);
});

test('numbers beside every second line, but not where they are suppressed', () => {
  const document = wordDocument([paragraph(lines(3)), paragraph('x', { suppressLineNumbers: true }),
    paragraph(lines(8), { widowControl: false })], { section: { lineNumbers: { every: 2, distance: 5 } } });
  expect(lay(document).pages.map(({ lineNumbers }) => lineNumbers.map(({ text, y }) => `${text}@${y}`))).toEqual([['2@28', '4@58',
    '6@78', '8@98'], ['2@28']].map((page) => page.filter((_, i) => i < 4)));
});

test('line numbers are nearer to columns, and pass over an empty paragraph where a section ends', () => { // asked of Word 2021
  const numbers = { every: 1 }, columns = { count: 2, gap: 10 }, text = [paragraph('a'), paragraph('')];
  const beside = (distance?: number, more = {}) => lay(wordDocument(text, { section: { lineNumbers: { ...numbers, ...(distance !== undefined && { distance }) }, ...more } })).pages[0]!.lineNumbers.map(({ x }) => x);
  expect([beside(), beside(0), beside(undefined, { columns }), beside(0, { columns }), beside(4, { columns })]).toEqual([[-8, -8], [-8, -8], [1, 1], [1, 1], [6, 6]]);
  const own = lay(wordDocument([...text, paragraph('', { section: { ...SECTION, lineNumbers: numbers } as never }), paragraph('b')]));
  expect(own.pages[0]!.lineNumbers.map((one) => one.text)).toEqual(['1', '2']);
});

test('line numbers that go on from page to page', () => {
  const document = wordDocument([paragraph(lines(12), { widowControl: false })],
    { section: { lineNumbers: { every: 5, restart: 'continuous' } } });
  expect(lay(document).pages.map(({ lineNumbers }) => lineNumbers.map(({ text }) => text))).toEqual([['5', '10'], []]);
});

test('lines keep to the grid of the document, unless the paragraph does not want to', () => {
  const section = { grid: { type: 'lines', linePitch: 14 } } as const;
  expect(bodiesOf(lay(wordDocument([paragraph('a\vb'), paragraph('c', { snapToGrid: false }), paragraph('d')],
    { section })))[0]!.map((line) => Number(line.split(/[, ]/)[1]))).toEqual([10, 24, 38, 48]);
});

// Where each piece of text on the first page stands, and how much is added to each of its letters.
const piecesOf = (text: string, section: Partial<SectionProps>, props?: CharacterProps): string[] =>
  lay(wordDocument([paragraph([run(text, props)])], { section })).pages[0]!.bands[0]!.columns[0]!.blocks.flatMap((block) =>
    (block.type === 'paragraph' ? block.layout.lines : []).flatMap(({ fragments }) => fragments.filter(({ text }) => text?.trim())
      .map(({ x, text, spacing = 0 }) => `${x} ${text!.trim()} +${spacing}`)));

test('the lines of a grid of OpenDocument stand in the middle of the page, with room for ruby above them', () => {
  const pagesOf = (grid: object, settings: object = {}) => lay(wordDocument([paragraph('a'), paragraph('b'), paragraph('c')],
    { section: { grid: { type: 'lines', linePitch: 20, ...grid } }, settings: { plainEastAsianLines: true, ...settings } }));
  const pages = (...given: Parameters<typeof pagesOf>) => bodiesOf(pagesOf(...given));
  const firstLine = (layout: WordLayout) => { const [block] = layout.pages[0]!.bands[0]!.columns[0]!.blocks; return block?.type === 'paragraph' ? block.layout.lines[0]!.baseline : NaN; };
  const whole = [['10,10 a', '10,30 b', '10,50 c']], baselineOf = (grid: object) => firstLine(pagesOf(grid));
  expect([pages({ lines: 9 }), pages({ lines: 2 })]).toEqual([whole, [['10,40 a', '10,60 b'], ['10,40 c']]]);
  expect(baselineOf({ lines: 9, ruby: 6 }) - baselineOf({ lines: 9 })).toBe(3);
  expect(pages({ lines: 2 }, { plainEastAsianLines: 'inGrid' })).toEqual(whole);
});

test('Writer centers the whole cells on the page and only snaps letters on request', () => {
  const positions = (type: 'linesAndCharacters' | 'snapToCharacters', metrics: true | 'inGrid') => {
    const document = wordDocument([paragraph('中a文')], {
      section: { grid: { type, characterSpace: 6, linePitch: 20 } }, settings: { textRules: 'writer', plainEastAsianLines: metrics },
    });
    const page = lay(document).pages[0]!, block = page.bands[0]!.columns[0]!.blocks[0]!;
    const x = block.type === 'paragraph' ? block.layout.lines[0]!.fragments.map((part) => part.x) : [];
    return [page.body.x, page.body.width, ...x];
  };
  expect(positions('linesAndCharacters', true)).toEqual([12, 96, 0, 16, 32]);
  expect(positions('snapToCharacters', true)).toEqual([12, 96, 3, 21.5, 35]);
  // Word metrics allow the Latin text to follow the preceding cell with ordinary script gaps.
  expect(positions('linesAndCharacters', 'inGrid')).toEqual([10, 100, 0, 18, 25]);
  expect(positions('snapToCharacters', 'inGrid')).toEqual([10, 100, 3, 18, 28]);
});

test('a grid of lines and characters adds to every character, unless the text does not want it', () => {
  const section = { grid: { type: 'linesAndCharacters', characterSpace: 5 } } as const;
  expect(piecesOf('abcd efghi jk', section)).toEqual(['0 abcd efghi +5', '0 jk +5']);
  expect(piecesOf('abcd efghi jk', section, { snapToGrid: false })).toEqual(['0 abcd efghi jk +0']);
});

test('in a grid that characters snap to those of East Asia have a unit each, and other text the middle of several', () => {
  const section = { grid: { type: 'snapToCharacters', characterSpace: 2 } } as const; // units of 12 points, of which eight fill a line of 100
  expect(piecesOf('\u4e2d\u6587abc\u4e2d', section)).toEqual(['1.25 \u4e2d\u6587 +2.5', '30 abc +0', '51.25 \u4e2d +2.5']);
  expect(piecesOf('\u4e2d'.repeat(10), section)).toEqual([`1.25 ${'\u4e2d'.repeat(8)} +2.5`, `1.25 ${'\u4e2d'.repeat(2)} +2.5`]);
  // letters with room between them take as many as they need, other text that goes on in the next line has no middle
  expect(piecesOf('\u4e2d\u6587', section, { spacing: 3 })).toEqual(['6 \u4e2d\u6587 +15']);
  expect(piecesOf('\u4e2dabcd efghij klmnopqr', section)).toEqual(['1.25 \u4e2d +2.5', '12.5 abcd efghij +0', '5 klmnopqr +0']);
});

test('a continuous section below another with the same number of columns', () => {
  const two = { ...SECTION, columns: { count: 2, gap: 20 } };
  const document = wordDocument([paragraph('a', { section: two }), paragraph('b')],
    { section: { columns: { count: 2, gap: 20 }, start: 'continuous' } });
  expect(bodiesOf(lay(document))).toEqual([['10,10 a', '10,20 b']]);
});

test('a next-column section can use a spare column only on the same paper with the same column count', () => {
  const two = { ...SECTION, columns: { count: 2, gap: 20 } };
  const pages = (change: Partial<SectionProps>) => bodiesOf(lay(wordDocument([paragraph('a', { section: two }), paragraph('b')],
    { section: { ...two, start: 'nextColumn', ...change } })));
  expect(pages({ columns: { count: 2, gap: 10 }, rtl: true })).toEqual([['10,10 a', '70,10 b']]);
  const apart = [['10,10 a'], ['10,10 b']];
  expect(pages({ columns: { count: 3, gap: 10 } })).toEqual(apart);
  expect(pages({ width: SECTION.width + 10 })).toEqual(apart);
  expect(pages({ height: SECTION.height + 10 })).toEqual(apart);
});

test('boxes that share a text: what does not fit into the first is in the second', () => {
  const box = (part: number, y: number) => embedded({
    type: 'drawing', anchor: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'page', offset: y }, wrap: 'none' },
    drawing: { type: 'shape', id: `${part}`, frame: { x: 0, y: 0, width: 50, height: 20 },
      body: { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 }, textFlow: { id: 'f', part },
      ...(part === 0 && { text: richText(lines(3)) }) },
  } as never);
  const layout = lay(wordDocument([paragraph([box(0, 30), box(1, 60), run('x')])]));
  const shown = [...areasOf(layout.context, layout.pages[0]!)].filter(({ kind }) =>
    kind === 'shape').map(({ fragment, matrix }) => linesOf({ ...fragment, x: matrix[4], y: matrix[5] }));
  expect(shown).toEqual([['10,30 l0', '10,40 l1'], ['10,60 l2']]);
});

test('the last Writer frame can grow past its minimum height to show the remaining lines', () => {
  const box = (part: number, y: number) => embedded({
    type: 'drawing', anchor: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'page', offset: y }, wrap: 'none' },
    drawing: { type: 'shape', id: String(part), frame: { x: 0, y: 0, width: 50, height: part ? 1 : 20 },
      body: { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0, ...(part && { fit: { type: 'shape' } }) }, textFlow: { id: 'f', part },
      ...(!part && { text: richText(lines(5)) }) },
  } as never);
  const layout = lay(wordDocument([paragraph([box(0, 20), box(1_000_000_000, 50)])], { settings: { textRules: 'writer' } }));
  const floats = layout.pages[0]!.bands[0]!.columns[0]!.floats;
  const shapes = [...areasOf(layout.context, layout.pages[0]!)].filter(({ kind }) => kind === 'shape');
  expect(shapes.map(({ fragment }) => linesOf(fragment).length)).toEqual([2, 3]);
  expect(floats.map(({ height }) => height)).toEqual([20, shapes[1]!.fragment.height]);
});

test('a section around the text of linked frames fills both columns before moving on and balances the last frame', () => {
  const text = richText([{ type: 'controlStart', block: true, kind: 'richText', columns: { count: 2, gap: 10 } } as never,
    ...Array.from({ length: 9 }, (_, i) => paragraph(String(i + 1), { lineSpacing: { exactly: 10 } })), { type: 'controlEnd', block: true } as never]);
  const box = (part: number, y: number) => embedded({
    type: 'drawing', anchor: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'page', offset: y }, wrap: 'none' },
    drawing: { type: 'shape', id: String(part), frame: { x: 0, y: 0, width: 90, height: part ? 60 : 20 },
      body: { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 }, textFlow: { id: 'f', part }, ...(!part && { text }) },
  } as never);
  const layout = lay(wordDocument([paragraph([box(0, 15), box(1, 45)])], { settings: { textRules: 'writer' } }));
  const columns = [...areasOf(layout.context, layout.pages[0]!)].filter(({ kind }) => kind === 'shape');
  expect(columns.map(({ fragment, matrix }) => linesOf({ ...fragment, x: matrix[4], y: matrix[5] }))).toEqual([
    ['10,15 1', '10,25 2'], ['60,15 3', '60,25 4'], ['10,45 5', '10,55 6', '10,65 7'], ['60,45 8', '60,55 9'],
  ]);
});

test('a growing frame keeps the minimum height of its columns and grows enough to hold all their lines', () => {
  const show = (count: number) => {
    const box = embedded({ type: 'drawing', anchor: { x: { relativeTo: 'page', offset: 10 }, y: { relativeTo: 'page', offset: 10 }, wrap: 'none' },
      drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 90, height: 30 }, text: richText([paragraph(lines(count), { widowControl: false, lineSpacing: { exactly: 10 } })]),
        body: { columns: 2, columnGap: 10, fit: { type: 'shape' }, insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 } } } as never);
    const layout = lay(wordDocument([paragraph([box])], { settings: { textRules: 'writer' } }));
    const [frame] = layout.pages[0]!.bands[0]!.columns[0]!.floats;
    return [frame!.height, ...[...areasOf(layout.context, layout.pages[0]!)].filter(({ kind }) => kind === 'shape').map(({ fragment }) => linesOf(fragment).length)];
  };
  expect(show(4)).toEqual([30, 3, 1]);
  expect(show(9)).toEqual([50, 5, 4]);
});

test('a paragraph whose mark is hidden goes on in the next', () => {
  expect(textsOf(lay(wordDocument([paragraph('one ', {}, { hidden: true }), paragraph('two'),
    paragraph('three')])))).toEqual([['one two', 'three']]);
});

test('deleted paragraph marks join paragraphs only where changes are not shown', () => {
  const document = wordDocument([paragraph('one ', {}, { deleted: { author: 'x' } }), paragraph('two')]);
  expect(textsOf(lay(document))).toEqual([['one', 'two']]);
  expect(textsOf(lay(document, { markup: 'final' }))).toEqual([['one two']]);
});

test('the space above the text after a break is less by the space below the text before it', () => {
  const next = (props: object, last: object = {}, settings: object = {}) =>
    bodiesOf(lay(wordDocument([paragraph('a', { spaceAfter: 12, section: SECTION, ...last }),
    paragraph('b', { spaceBefore: 30, ...props })], { settings })));
  expect(next({})).toEqual([['10,10 a'], ['10,28 b']]);
  expect(next({ contextualSpacing: true })).toEqual([['10,10 a'], ['10,10 b']]);
  expect(next({}, { contextualSpacing: true })).toEqual([['10,10 a'], ['10,40 b']]);
  expect(next({}, {}, { textRules: 'writer' })).toEqual([['10,10 a'], ['10,40 b']]);
});

test('columns below other text begin at one height, below the space after it', () => {
  const texts = (first: object) => bodiesOf(lay(wordDocument([
    paragraph('a', { spaceAfter: 12, section: SECTION }), paragraph(`b${COLUMN_BREAK}`, first), paragraph('c'),
  ], { section: { start: 'continuous', columns: { count: 2, gap: 10 } } })));
  expect(texts({})).toEqual([['10,10 a', '10,32 b', '65,32', '65,42 c']]); // the mark after the break is a line of its own
  expect(texts({ spaceBefore: 5 })).toEqual([['10,10 a', '10,32 b', '65,32', '65,42 c']]);
  expect(texts({ spaceBefore: 20 })).toEqual([['10,10 a', '10,40 b', '65,32', '65,42 c']]);
});

// LibreOffice 26.8 does the same with a section of two columns.
test('in Writer all columns begin below the space above the first of them, and that below the last is below all', () => {
  const [page] = bodiesOf(lay(wordDocument([
    paragraph('a', { spaceAfter: 12, section: SECTION }), paragraph('b', { spaceBefore: 20 }), paragraph('c', { spaceBefore: 5, spaceAfter: 9 }),
    paragraph('d', { spaceAfter: 7, section: { ...SECTION, start: 'continuous', columns: { count: 2, gap: 10 } } }), paragraph('e'),
  ], { section: { start: 'continuous' }, settings: { textRules: 'writer', compatibility: { doNotUseHTMLParagraphAutoSpacing: true } } })));
  expect(page!.map((place) => place.replace(/\.\d+/, ''))).toEqual(['10,10 a', '10,51 b', '10,66 c', '65,51 d', '10,83 e']);
});

test('the mark of a section break after a page break has no page of its own', () => {
  const texts = (start?: SectionProps['start']) =>
    bodiesOf(lay(wordDocument([paragraph(`a${PAGE_BREAK}`), paragraph('', { section: SECTION, spaceAfter: 20 }),
    paragraph('b', { spaceBefore: 30 })], { section: { ...(start && { start }) } })));
  expect(texts()).toEqual([['10,10 a', '10,20'], ['10,20 b']]);
  expect(texts('continuous')).toEqual(texts());
});

// word-balance2.docx S7, word-contextual.docx X1 and word-stops-text.docx PB2b, by Word's own PDFs.
test('the mark of a section break takes no room: the spaces above and below it are both there, but its own', () => {
  const texts = (own: object, next: object = {}) => bodiesOf(lay(wordDocument([paragraph('a', { spaceAfter: 6 }),
    paragraph('', { section: SECTION, ...own }), paragraph('b', next)], { section: { start: 'continuous' } })))[0];
  expect(texts({}, { spaceBefore: 12 })).toEqual(['10,10 a', '10,26', '10,38 b']);
  expect(texts({ spaceBefore: 30, spaceAfter: 5 }, { spaceBefore: 12 })).toEqual(['10,10 a', '10,26', '10,33 b']);
  expect(bodiesOf(lay(wordDocument([paragraph('a', { section: SECTION }), paragraph('', { section: { ...SECTION, start: 'continuous' } }),
    paragraph('b')], { section: { start: 'continuous' } })))[0]).toEqual(['10,10 a', '10,20', '10,30 b']);
});

test('a page break before the first paragraph of a continuous section keeps the section spacing', () => { // word-probes.docx U7a to U7c
  const start = (after: number, before: number) => bodiesOf(lay(wordDocument([
    paragraph('a', { spaceAfter: after }), paragraph('', { section: SECTION, spaceAfter: 10 }),
    paragraph('b', { pageBreakBefore: true, spaceBefore: before }),
  ], { section: { start: 'continuous' } })))[1];
  expect([start(0, 72), start(0, 5), start(40, 72)]).toEqual([['10,72 b'], ['10,10 b'], ['10,72 b']]);
});

test('the section below columns begins below the space after the last paragraph in any of them', () => {
  const columns: SectionProps = { ...SECTION, start: 'continuous', columns: { count: 2, gap: 10 } };
  expect(bodiesOf(lay(wordDocument([paragraph('a', { spaceAfter: 7 }), paragraph('b', { section: columns }), paragraph('c')],
    { section: { start: 'continuous' } })))[0]).toEqual(['10,10 a', '65,10 b', '10,27 c']);
});

test('the mark of a section break after a table that fills the page takes no page of its own', () => {
  const table = { type: 'table', block: true, columns: [50], props: { layout: 'fixed' },
    rows: [{ props: { height: { points: 95, rule: 'atLeast' } }, cells: [{ props: {}, content: richText('t') }] }] } as never;
  const texts = (last: string) => textsOf(lay(wordDocument([table, paragraph(last, { section: SECTION }), paragraph('b')])));
  expect(texts('')).toEqual([['t', ''], ['b']]);
  expect(texts('x')).toEqual([['t'], ['x'], ['b']]);
});

test('a section whose text runs down the page: lines from right to left, headers as ever', () => {
  const parts: Parts = { headers: { h: richText('head') }, section: { headers: { default: 'h' }, headerDistance: 0,
    direction: 'down', marginRight: 20 } };
  const layout = lay(wordDocument(['one two three four five six', 'b'].map((text) => paragraph(text)), parts)), [page] = layout.pages;
  expect(linesOf(page!.header!.content)).toEqual(['10,0 head']);
  expect(page!.body).toEqual({ x: 10, y: 20, width: 100, height: 90 });
  const at = (offset: number) => { const { x, y, angle } = caret(layout, { path: ['body'], offset })!; return [x, y, angle]; };
  const right = 100;
  expect(at(0)).toEqual([right, 10, 90]);
  expect(at(4)).toEqual([right, 10 + 4 * 5, 90]);
  expect(at(28)).toEqual([right - 20, 10, 90]);
  expect(positionAt(layout, 0, right - 5, 10 + 4 * 5 + 1)).toMatchObject({ path: ['body'], offset: 4 });
  expect(paintPage(layout.context, page!).scene.some((item) => item.type === 'group' && item.transform?.[1] === 1)).toBe(true);
});

test('a section that runs another way begins a page', () => {
  const section = { ...SECTION, direction: 'down' } as const;
  expect(lay(wordDocument([paragraph('a'), paragraph('b', { section }), paragraph('c')],
    { section: { start: 'continuous' } })).pages.map(({ turn }) => turn !== undefined)).toEqual([true, false]);
});
