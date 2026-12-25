import { expect, test } from 'vitest';
import { embedded, paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { WordLayout } from './layout.ts';
import { paintPage } from './paint.ts';
import { caret, moveLine, positionAt, selectionRects } from './positions.ts';
import type { BlockFragment } from './types.ts';
import { bodyOf, lay, linesOf, wordDocument, type Parts } from './testing.ts';

const pageless = { width: 100 };
const layWide = (blocks: string | readonly Block[], parts: Parts = {}, width = 100) => lay(wordDocument(blocks, parts), { pageless: { width } });
// All lines of all stretches, as if they stood on one page.
const linesIn = ({ pages }: WordLayout): string[] => {
  let top = 0;
  return pages.flatMap((page) => {
    const lines = bodyOf(page).map((line) => line.replace(/,([\d.]+)/, (_, y: string) => `,${Math.round((Number(y) + top) * 100) / 100}`));
    top += page.height;
    return lines;
  });
};
const words = (count: number): string => Array.from({ length: count }, (_, i) => `w${i}`).join(' ');
const table = (widths: readonly number[], rows: readonly (readonly string[])[], props: object = {}): Block => ({
  type: 'table', block: true, columns: widths, props: { layout: 'fixed', cellMargins: { start: 0, end: 0 }, ...props },
  rows: rows.map((cells) => ({ props: {}, cells: cells.map((cell) => ({ props: {}, content: richText(cell) })) })),
}) as unknown as Block;
const picture = (width: number, height: number, anchor?: object) => embedded({ type: 'drawing',
  drawing: { type: 'picture', id: '1', image: { type: 'image', media: 'm' }, frame: { x: 0, y: 0, width, height } }, ...(anchor && { anchor }) } as never);
const SPACED = { spaceBefore: 4, spaceAfter: 7, borderTop: { style: 'single', width: 1 }, borderBottom: { style: 'single', width: 1 } };

test('one column as wide as the window: no headers or columns of sections', () => {
  const layout = layWide([paragraph(`${words(6)}\f${words(2)}`), paragraph('a', { section: { width: 300, height: 90, columns: { count: 2, gap: 10 } } as never }),
    paragraph('b', { pageBreakBefore: true })], { headers: { h: richText('header') }, section: { headers: { default: 'h' } } });
  expect(layout.pages[0]).toMatchObject({ width: 100, height: 10 });
  expect(layout.pages[0]!.header).toBeUndefined();
  expect(linesIn(layout)).toEqual(['0,0 w0 w1 w2 w3 w4 w5', '0,10 w0 w1', '0,20 a', '0,30 b']);
});

test('what stood on a page stays above the text of the next', () => {
  const seal = picture(30, 40, { y: { relativeTo: 'paragraph', offset: 20 }, wrap: 'none' }), next = paragraph('next');
  const newPage = { section: { width: 300, height: 90 } } as never;
  expect(linesIn(layWide([paragraph([seal, run('a\f')]), next]))).toEqual(['0,0 a', '0,60 next']);
  expect(linesIn(layWide([paragraph([seal, run('a')]), paragraph('next', { pageBreakBefore: true })]))).toEqual(['0,0 a', '0,60 next']);
  expect(linesIn(layWide([paragraph([seal, run('a')], newPage), next]))).toEqual(['0,0 a', '0,60 next']);
  expect(layWide([paragraph([seal, run('a')])]).pages[0]!.height).toBe(60);
});

test('stretches follow each other as if they were one', () => {
  const blocks = Array.from({ length: 200 }, (_, i) => (i % 20 === 7 ? table([50, 50], [['a', 'b'], [words(9), 'c']]) : paragraph(words((i * 7) % 40), i % 3 ? {} : SPACED)));
  const layout = layWide(blocks), page = { width: 100, height: 100_000, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 };
  expect(layout.pages.length).toBeGreaterThan(5);
  expect(linesIn(layout)).toEqual(linesIn(lay(wordDocument(blocks, { section: page }))));
});

test('a long table goes on in the next stretch between two rows, without its header', () => {
  const rows = Array.from({ length: 250 }, (_, i) => [`r${i}`, 'x']), long = table([50, 50], rows);
  (long as unknown as { rows: { props: object }[] }).rows[0]!.props = { header: true };
  const layout = layWide([long]);
  expect(layout.pages.map(({ height }) => height)).toEqual([1000, 1000, 500]);
  expect(linesIn(layout).filter((line) => line.startsWith('0,'))).toEqual(rows.map(([name], i) => `0,${i * 10} ${name}`));
});

test('all notes are at the end, numbered through', () => {
  const note = (type: string, text: string) => embedded({ type, id: text, content: richText(text) } as never);
  const layout = layWide([paragraph([run('a'), note('endnote', 'last'), note('footnote', 'one')]), paragraph([note('footnote', 'two')])]);
  const [page] = layout.pages;
  expect(page!.notes.map(({ content }) => linesOf(content)[0]!.split(' ').at(-1))).toEqual(['one', 'two', 'last']);
  expect(page!.notes[0]!.content.y).toBeGreaterThan(20);
  expect(caret(layout, { path: ['body', 2, 'content'], offset: 0 })).toMatchObject({ page: 0 });
});

test('nothing is wider than the window: pictures, tables, indents', () => {
  const layout = layWide([paragraph([picture(200, 50)]), table([150, 50], [['long', 'b']]), paragraph(words(4), { indentStart: 60, indentEnd: 60 }),
    paragraph([picture(80, 20, { x: { relativeTo: 'page', offset: 90 }, y: { relativeTo: 'page', offset: 700 }, wrap: 'topAndBottom' }), run('x')])]);
  const { blocks, floats } = layout.pages[0]!.bands[0]!.columns[0]!, [one, two, three] = blocks as [BlockFragment, BlockFragment, BlockFragment];
  expect(one.type === 'paragraph' && one.layout.lines[0]!.fragments[0]).toMatchObject({ width: 100, height: 25 });
  expect(two).toMatchObject({ width: 100, x: 0 });
  expect(three.type === 'paragraph' && three.format.props.indentStart).toBeCloseTo(100 / 6);
  expect(floats[0]).toMatchObject({ x: 20, y: 45, width: 80 });           // where the paragraph begins
  expect(paintPage(layout.context, layout.pages[0]!)).toMatchObject({ width: 100, height: layout.pages[0]!.height });
});

test('nothing covers text: what is before it goes below its line, and what follows goes around it', () => {
  const box = (width: number, x: number, more: object = {}) => picture(width, 20, { x: { relativeTo: 'column', offset: x }, wrap: 'none', ...more });
  const lines = (anchored: ReturnType<typeof picture>) => linesIn(layWide([paragraph([anchored, run('name')]), paragraph('b')]));
  expect(lines(box(90, 50))).toEqual(['0,0 name', '0,30 b']);
  expect(linesIn(layWide([paragraph([box(90, 10)]), paragraph(''), paragraph('b')]))).toEqual(['0,0 ', '0,10 ', '0,20 b'].map((line) => line.trimEnd()));
  expect(lines(box(90, 50, { behind: true }))).toEqual(['0,0 name', '0,10 b']);
  expect(lines(box(30, 90))).toEqual(['0,0 name', '0,10 b']); // enough room beside it
});

test('what one paragraph places on its page keeps its distances', () => {
  const at = (y: object, behind = true) => picture(20, 10, { x: { relativeTo: 'page', offset: 5 }, y, wrap: 'none', behind });
  const placesOf = (...anchored: readonly ReturnType<typeof picture>[]) =>
    layWide([paragraph('a'), paragraph([...anchored, run('b')])]).pages[0]!.bands[0]!.columns[0]!.floats.map(({ y }) => y);
  expect(placesOf(at({ relativeTo: 'page', offset: 150 }), at({ relativeTo: 'page', offset: 100 }))).toEqual([60, 10]);
  expect(placesOf(at({ relativeTo: 'page', offset: 150 }))).toEqual([10]);
  expect(placesOf(at({ relativeTo: 'page', offset: 150 }), at({ relativeTo: 'paragraph', offset: 3 }))).toEqual([10, 13]);
});

test('in a narrow window what was side by side is one below the other, and a caption stays on its picture', () => {
  const at = (x: number, width: number, height: number, more: object = {}, y = 0) =>
    picture(width, height, { x: { relativeTo: 'column', offset: x }, y: { relativeTo: 'paragraph', offset: y }, wrap: 'square', ...more });
  const placesOf = (width: number, ...blocks: readonly (readonly ReturnType<typeof picture>[])[]) =>
    layWide(blocks.map((anchored) => paragraph([...anchored])), {}, width).pages[0]!.bands[0]!.columns[0]!.floats.map(({ x, y }) => `${x},${y}`);
  const sides = [at(0, 50, 30), at(50, 50, 20)], captioned = [at(40, 60, 40, { wrap: 'none' }), at(50, 20, 10, { wrap: 'none' }, 25)];
  expect(placesOf(130, sides)).toEqual(['0,0', '50,0']);
  expect(placesOf(70, sides)).toEqual(['0,0', '20,30']);
  expect(placesOf(70, [sides[1]!, sides[0]!])).toEqual(['20,0', '0,20']);
  expect(placesOf(130, captioned)).toEqual(['40,0', '50,25']);
  expect(placesOf(70, captioned)).toEqual(['10,0', '20,25']);
  expect(placesOf(70, [...captioned, at(0, 30, 20)])).toEqual(['10,0', '20,25', '0,40']);
  expect(placesOf(70, [at(0, 50, 30)], [at(50, 50, 20)])).toEqual(['0,0', '20,30']);  // by two paragraphs
  expect(placesOf(70, [at(0, 50, 30, { behind: true, wrap: 'none' })], [at(0, 50, 20)])).toEqual(['0,0', '0,10']); // a picture behind the text is in nobody's way
});

test('frames placed on the page follow each other as text, those placed by the text stay frames', () => {
  const framed = (text: string, y: object) => paragraph(text, { frame: { width: 40, x: { relativeTo: 'page', offset: 30 }, y } });
  const body = [framed('a', { relativeTo: 'page', offset: 50 }), framed('b', { relativeTo: 'page', offset: 20 }),
    framed('c', { relativeTo: 'paragraph', offset: 0 }), paragraph('d')];
  expect(linesIn(layWide(body))).toEqual(['0,0 a', '0,10 b', '0,30 d', '30,20 c']);
});

test('a table gives up room where its words do not need it', () => {
  const [page] = layWide([table([100, 100], [['a b c d e f g h', 'unbroken']])]).pages, block = page!.bands[0]!.columns[0]!.blocks[0]!;
  expect(block.type === 'table' && block.grid.edges[1]).toBeLessThan(60);
  expect(linesOf(page!.bands[0]!.columns[0]!).filter((line) => line.endsWith('unbroken'))).toHaveLength(1);
});

test('fields that ask for pages show what they were saved with', () => {
  const start = embedded({ type: 'fieldStart', instruction: ' PAGE ' } as never), end = embedded({ type: 'fieldEnd' } as never);
  expect(linesIn(layWide([paragraph([start, run('12'), end])]))).toEqual(['0,0 12']);
});

test('the caret goes down from stretch to stretch, and a selection reaches over both', () => {
  const layout = layWide(Array.from({ length: 150 }, (_, i) => paragraph(`p${i + 100}`))), last = { path: ['body'], offset: 99 * 5 + 1 };
  expect(caret(layout, last)).toMatchObject({ page: 0, y: 990 });
  expect(moveLine(layout, last, 1)).toMatchObject({ offset: 100 * 5 + 1, page: 1 });
  expect(moveLine(layout, { path: ['body'], offset: 100 * 5 + 1 }, -1)).toMatchObject({ offset: last.offset, page: 0 });
  expect(positionAt(layout, 1, 6, 12)).toMatchObject({ offset: 101 * 5 + 1 });
  expect(selectionRects(layout, ['body'], last.offset, last.offset + 5).map(({ page }) => page)).toEqual([0, 1]);
});

test('after an edit only its stretch is made again, though it has more blocks now', () => {
  const blocks = Array.from({ length: 500 }, (_, i) => paragraph(`p${i}`)), document = wordDocument(blocks), layout = lay(document, { pageless });
  const next = layout.update({ ...document, body: { blocks: blocks.toSpliced(150, 1, paragraph('new'), paragraph('newer')) } }).finish();
  expect(next.pages.map(({ height }) => height)).toEqual([1000, 1010, 1000, 1000, 1000]);
  expect(next.pages[0]).toBe(layout.pages[0]);
  expect(next.pages.slice(2).map((page) => page.bands[0]!.columns[0]!.blocks)).toEqual(layout.pages.slice(2).map((page) => page.bands[0]!.columns[0]!.blocks));
  expect(next.pages[3]!.bands[0]!.columns[0]!.blocks).toBe(layout.pages[3]!.bands[0]!.columns[0]!.blocks);
});
