import { expect, test } from 'vitest';
import { embedded, paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { CustomGeometry } from '../../core/drawing/model.ts';
import { transformPoint, type Item } from '../../core/paint/scene.ts';
import type { Anchor, AnchorPosition, InlineDrawing, WordDocument } from '../model.ts';
import { areasOf, drawingsOf } from './areas.ts';
import { paintPage } from './paint.ts';
import type { ParagraphFragment } from './types.ts';
import { bodiesOf, bodyOf, lay, linesOf, wordDocument } from './testing.ts';

const AT = (relativeTo: Anchor['x']['relativeTo'], offset = 0) => ({ relativeTo, offset });
const drawing = (width: number, height: number, anchor?: Partial<Anchor>): InlineDrawing => ({
  type: 'drawing', drawing: { type: 'shape', id: '1', name: '', frame: { x: 0, y: 0, width, height } } as never,
  ...(anchor && { anchor: { x: AT('column'), y: AT('paragraph'), wrap: 'square', ...anchor } }),
});
const places = (...blocks: Block[]): string[][] => bodiesOf(lay(wordDocument(blocks)));

test('a drawing in the line makes the line higher', () => {
  expect(places(paragraph([run('a'), embedded(drawing(20, 30)), run('b')]), paragraph('c'))).toEqual([['10,10 a#b', '10,42 c']]);
});

test('a drawing in the line that lies on its side has the room it takes up so', () => {
  const upright = drawing(20, 30), turned = { ...upright, drawing: { ...upright.drawing, frame: { x: 0, y: 0, width: 30, height: 20, rotation: 90 } } } as InlineDrawing;
  expect(places(paragraph([run('a'), embedded(turned), run('b')]), paragraph('c'))).toEqual(places(paragraph([run('a'), embedded(upright), run('b')]), paragraph('c')));
});

// The corners of the drawings of the first page as it is seen, and the text of the lines.
function seen(document: WordDocument): { drawings: number[][]; lines: string[] } {
  const layout = lay(document), page = layout.pageAt!(0)!, [body] = [...areasOf(layout.context, page)], { width, height } = { width: 20, height: 30 };
  return {
    drawings: [...drawingsOf(layout.context, page, body!)].map(({ matrix }) => [...transformPoint(matrix, 0, 0), ...transformPoint(matrix, width, height)].map(Math.round)),
    lines: bodiesOf(layout)[0]!,
  };
}
const down = (...blocks: Block[]) => wordDocument(blocks, { section: { direction: 'down', marginRight: 20 } });

test('in text that runs down a picture stands upright, with its height along the line and about its middle', () => {
  const { drawings, lines } = seen(down(paragraph([run('ab'), embedded(drawing(20, 30)), run('c')]), paragraph('d')));
  expect(drawings).toEqual([[80, 20, 100, 50]]);
  expect(lines).toEqual(['10,20 ab#c', '10,40 d']);
});

test('what floats in it is placed on the page as that is seen, and the text goes around', () => {
  const { drawings, lines } = seen(down(paragraph([embedded(drawing(20, 30, { x: AT('margin', 60), y: AT('paragraph', 5) })), run('one two three four five six seven')])));
  expect(drawings).toEqual([[70, 15, 90, 45]]);
  expect(lines).toEqual(['10,20 one two three four', '45,30 five six', '45,40 seven']);
});

test('text goes around what floats at its left, and below it is as before', () => {
  expect(places(paragraph([embedded(drawing(40, 15, {})), run('one two three four five six')]))).toEqual([['50,10 one two',
    '50,20 three four', '10,30 five six']]);
});

test('a place in a paragraph may count from the space above it, or from all there is above', () => {
  const at = (above?: 'space' | 'gap', settings = {}): number => {
    const float = embedded(drawing(20, 5, { y: { ...AT('paragraph'), ...(above && { above }) }, wrap: 'none' })), { pages: [page] } = lay(wordDocument([paragraph('a', { spaceAfter: 10 }), paragraph([float, run('b')], { spaceBefore: 15 })], { settings }));
    return page!.bands.flatMap(({ columns }) => columns.flatMap(({ floats }) => floats)).map(({ y }) => y)[0]!;
  };
  expect([at(), at('space'), at('gap'), at(undefined, { textRules: 'writer' })].map(Math.round)).toEqual([20, 20, 10, 25]); // word-floats.docx F15, word-floats2.docx G7
});

test('text goes into gaps of a quarter of an inch, but without pages only into those that can be read', () => { // word-floats.docx F13, F14, and measured since: not into 17.5
  const beside = (width: number, options = {}) => bodiesOf(lay(wordDocument([paragraph([embedded(drawing(width, 15, {})), run('one')])]), options))[0];
  expect([beside(82), beside(83)]).toEqual([['92,10 one'], ['10,25 one']]);
  expect(beside(60, { pageless: { width: 100 } })).toEqual(['0,15 one']);
  expect(places(paragraph([embedded(drawing(47, 15, {}))]), paragraph(''))).toEqual([['57,10', '57,20']]);
});

test('text goes around the outline of a shape if the file has no other for that', () => {
  const corner: CustomGeometry = { paths: [{ width: 10, height: 10, commands: [['moveTo', 0, 0], ['lineTo', 10, 0], ['lineTo', 10, 4], ['lineTo', 2, 4], ['lineTo', 2, 10], ['lineTo', 0, 10], ['close']] }] };
  const anchored = drawing(40, 20, { wrap: 'tight' }), shape = { ...anchored, drawing: { ...anchored.drawing, type: 'shape', geometry: { custom: corner } } } as unknown as InlineDrawing;
  expect(places(paragraph([embedded(shape), run('one two three four five six')]))).toEqual([['50,10 one two', '18,20 three four five', '10,30 six']]);
});

test('the margins of something are kept free around its outline too', () => {
  const whole = [[0, 0], [1, 0], [1, 1], [0, 1]] as const, margin = { top: 0, right: 5, bottom: 5, left: 0 };
  const around = (more: object) => places(paragraph([embedded({ ...drawing(40, 18, { wrap: 'tight', wrapPolygon: whole }), ...more } as InlineDrawing), run('one two three four five six')]));
  expect(around({})).toEqual([['50,10 one two', '50,20 three four', '10,30 five six']]);
  expect(around({ margin })).toEqual([['55,10 one two', '55,20 three four', '55,30 five six']]);
});

test('a word or picture that is wider than the gap beside something goes below it, and is not cut or in its way', () => {
  expect(places(paragraph([embedded(drawing(40, 15, {})), run('fourteenletter a')]))).toEqual([['10,25 fourteenletter a']]);
  expect(places(paragraph([embedded(drawing(40, 15, {})), run('a fourteenletter')]))).toEqual([['50,10 a', '10,25 fourteenletter']]);
  expect(places(paragraph([embedded(drawing(40, 15, {})), embedded(drawing(80, 20))]))).toEqual([['10,25 #']]);
});

test("text goes into the hole of an outline with 'through', not with 'tight'", () => {
  const ring = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0], [0.2, 0.25], [0.2, 0.75], [0.8, 0.75], [0.8, 0.25], [0.2, 0.25]] as const;
  const around = (wrap: Anchor['wrap'], wrapSide: Anchor['wrapSide'] = 'both') =>
    places(paragraph([embedded(drawing(100, 40, { wrap, wrapSide, wrapPolygon: ring })), run('one two three four five')]));
  expect(around('through')).toEqual([['30,20 one two', '30,30 three four', '10,50 five']]);
  expect(around('tight')).toEqual([['10,50 one two three four', '10,60 five']]);
  expect(around('through', 'left')).toEqual(around('tight'));
});

test('text looks for room along an outline in a thousand steps at most, and not point by point', () => {
  const whole = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
  expect(places(paragraph([embedded(drawing(1e9, 1e9, { wrap: 'tight', wrapPolygon: whole })), run('one')])).flat()).toEqual(['10,1000000000 one']);
}, 1000);

test('an outline turns with its drawing', () => {
  const left = [[0, 0], [0.5, 0], [0.5, 1], [0, 1]] as const, turned = (rotation: number): string[][] => {
    const own = drawing(40, 40, { x: AT('column', 0), wrap: 'tight', wrapPolygon: left });
    return places(paragraph([embedded({ ...own, drawing: { ...own.drawing, frame: { x: 0, y: 0, width: 40, height: 40, rotation } } } as never),
      run('one two three four five')]));
  };
  expect([0, 90, 180].map((degrees) => turned(degrees)[0]!)).toEqual([['30,10 one two three', '30,20 four five'],
    ['50,10 one two', '50,20 three four', '10,30 five'], ['10,10 one two three', '10,20 four five']]);
});

test('text keeps out of the line and the glow of a drawing too', () => {
  const own = drawing(40, 15, { wrap: 'topAndBottom' });
  expect(places(paragraph([embedded({ ...own, overhang: { top: 0, right: 0, bottom: 4, left: 0 } } as never), run('one')]))).toEqual([['10,29 one']]);
});

test('the space above a paragraph goes with its first line around what floats', () => { // word-floats.docx F37
  const pushed = (settings = {}) => bodiesOf(lay(wordDocument([paragraph('a'), paragraph([embedded(drawing(100, 15, { wrap: 'topAndBottom' })), run('one')], { spaceBefore: 5 })], { settings })))[0];
  expect(pushed()).toEqual(['10,10 a', '10,40 one']);
  const beside = (height: number) => places(paragraph([embedded(drawing(20, height, {})), run('a')]), paragraph('one', { spaceBefore: 5 }))[0];
  expect([beside(10), beside(12)]).toEqual([['30,10 a', '10,25 one'], ['30,10 a', '30,25 one']]);
});

test('a drawing at the right edge is there with all that it reaches beyond its box', () => { // word-floats.docx F38
  const own = drawing(20, 15, { x: { relativeTo: 'column', align: 'right' } }), side = 6;
  const { floats, blocks } = lay(wordDocument([paragraph([embedded({ ...own, overhang: { top: 0, right: side, bottom: 0, left: side } } as never), run('one two three four')])])).pages[0]!.bands[0]!.columns[0]!;
  expect(floats.map(({ x }) => x)).toEqual([74]);
  expect((blocks[0] as ParagraphFragment).layout.lines.map(({ width }) => width)).toEqual([65, 20]);
});

test('a paragraph below a drawing goes to the next page with it if it has no room for a line', () => { // word-floats2.docx G12
  const above = Array.from({ length: 7 }, (_, i) => paragraph(`${i}`));
  const pages = lay(wordDocument([...above, paragraph([embedded(drawing(40, 25, { wrap: 'topAndBottom' })), run('x')])])).pages;
  expect(pages.map((page) => bodyOf(page).length)).toEqual([7, 1]);
  expect(pages.map(({ bands }) => bands[0]!.columns[0]!.floats.length)).toEqual([0, 1]);
});

test('text that stands above and below only', () => {
  expect(places(paragraph([embedded(drawing(40, 15, { wrap: 'topAndBottom' })), run('one')]))).toEqual([['10,25 one']]);
  expect(places(paragraph([embedded(drawing(40, 15, { wrap: 'none' })), run('one')]))).toEqual([['10,10 one']]);
});

test('a drawing found late moves the text above it', () => {
  const late = drawing(100, 20, { y: AT('page', 20), wrap: 'topAndBottom' });
  expect(places(paragraph('a'), paragraph('b'), paragraph([embedded(late), run('c')]))).toEqual([['10,10 a', '10,40 b', '10,50 c']]);
});

test('an anchor that its own drawing pushes to the next page settles', () => {
  const big = drawing(100, 95, { y: AT('margin', 0), wrap: 'topAndBottom' });
  const layout = lay(wordDocument([paragraph('a'), paragraph('b'), paragraph([embedded(big), run('c')])]));
  expect(layout.pages.length).toBeLessThanOrEqual(3);
  expect(bodiesOf(layout).flat().map((line) => line.split(' ')[1])).toEqual(['a', 'b', 'c']);
});

test('a frame, and the text beside it', () => {
  const frame = { width: 30, x: { relativeTo: 'column', align: 'right' }, wrap: 'around' } as const;
  expect(places(paragraph('fr', { frame }), paragraph('one two three four'))).toEqual([['10,10 one two three', '10,20 four', '80,10 fr']]);
});

test('automatic frame width fits one paragraph but spans the column for several', () => { // 0412-docx.docx
  const frame = { x: { relativeTo: 'margin', align: 'right' } } as const;
  const widths = (count: number) => lay(wordDocument(Array.from({ length: count }, () => paragraph('one', { frame })))).pages[0]!
    .bands[0]!.columns[0]!.floats.map(({ width }) => width);
  expect(widths(1)).toEqual([15]);
  expect(widths(2)).toEqual([100]);
});

test('frames that may not overlap go beside or below', () => { // forcepoint-105.rtf
  const at = (width: number, suppressOverlap = true, second = suppressOverlap) => {
    const frame = { width, x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'page', offset: 10 }, marginX: 3 } as const;
    const page = lay(wordDocument([paragraph('one', { frame, suppressOverlap }), paragraph('a'), paragraph('two', { frame, suppressOverlap: second }), paragraph('b')])).pages[0]!;
    return page.bands[0]!.columns[0]!.floats.map(({ x, y, width }) => [x, y, width]);
  };
  expect(at(100)).toEqual([[0, 0, 100], [0, 10, 100]]);
  expect(at(30)).toEqual([[0, 0, 30], [36, 0, 30]]);
  expect(at(30, false, true)).toEqual(at(30, true, false));
  expect(at(30, false)).toEqual([[0, 0, 30], [0, 0, 30]]);
});

test('changing whether a frame can overlap starts another one', () => {
  const frame = { width: 90, x: { relativeTo: 'margin', align: 'center' } } as const;
  const count = (suppressOverlap: boolean) => lay(wordDocument([paragraph('one', { frame, suppressOverlap: true }), paragraph('two', { frame, suppressOverlap })]))
    .pages[0]!.bands[0]!.columns[0]!.floats.length;
  expect([count(true), count(false)]).toEqual([1, 2]);
});

test('a frame beside another may enter the page margin only when positioned on the page', () => {
  const at = (relativeTo: 'page' | 'margin') => {
    const frame = { x: { relativeTo, align: 'center' }, y: { relativeTo: 'page', offset: 10 } } as const;
    const page = lay(wordDocument([paragraph('one', { frame: { ...frame, width: 100 }, suppressOverlap: true }), paragraph('a'),
      paragraph('x', { frame: { ...frame, width: 6 }, suppressOverlap: true }), paragraph('b')])).pages[0]!;
    return page.bands[0]!.columns[0]!.floats.map(({ x, y }) => [x, y]);
  };
  expect(at('page')).toEqual([[0, 0], [100, 0]]);
  expect(at('margin')).toEqual([[0, 0], [47, 10]]);
});

test('beside a frame text wants an inch until Word 2010, and since then no more than elsewhere', () => { // measured: 71 is too little in the modes 11, 12 and 14, 73 enough
  const beside = (gap: number, mode: string) => bodiesOf(lay(wordDocument([paragraph('fr', { frame: { width: 100 - gap, x: { relativeTo: 'column', offset: 0 }, wrap: 'around' } }), paragraph('one')],
    { settings: { compatibility: { compatibilityMode: mode } } })))[0]![0];
  expect([beside(73, '14'), beside(71, '14'), beside(71, '15'), beside(19, '15'), beside(17, '15')]).toEqual(['37,10 one', '10,20 one', '39,10 one', '91,10 one', '10,20 one']);
});

test('a frame begins a page if it wants that, also after nothing but frames', () => { // as Word 2021 has it; files that Acrobat made are all of these
  const at = (offset: number, pageBreakBefore = false) => ({ pageBreakBefore, frame: { width: 50, x: { relativeTo: 'page', offset: 10 }, y: { relativeTo: 'page', offset }, wrap: 'around' } }) as const;
  expect(places(paragraph('one', at(40, true)), paragraph('two', at(60)), paragraph('three', at(40, true)), paragraph('four', at(60, true)), paragraph('last')))
    .toEqual([['10,40 one', '10,60 two'], ['10,40 three'], ['10,10 last', '10,60 four']]);
});

test('a frame holds the tables whose rows stand in it, with the paragraphs around them', () => { // as Word 2021 has it (0187-doc.doc)
  const frame = { width: 40, x: { relativeTo: 'column', offset: 0 }, wrap: 'around' } as const;
  const table = (...frames: (typeof frame | undefined)[]) => ({ type: 'table', block: true, columns: [20, 20], props: { layout: 'fixed', cellMargins: { start: 0, end: 0 } },
    rows: frames.map((own, i) => ({ props: {}, cells: [{ props: {}, content: richText([paragraph(`a${i}`, own && { frame: own })]) }, { props: {}, content: richText(`b${i}`) }] })) }) as unknown as Block;
  expect(places(paragraph('head', { frame }), table(frame, frame), paragraph('foot', { frame }), paragraph('one two three four five')))
    .toEqual([['50,10 one two', '50,20 three four', '50,30 five', '10,10 head', '10,20 a0', '30,20 b0', '10,30 a1', '30,30 b1', '10,40 foot']]);
  expect(places(table(undefined, undefined), paragraph('one'))).toEqual([['10,10 a0', '30,10 b0', '10,20 a1', '30,20 b1', '10,30 one']]);
});

test('a frame whose text runs down is as high as its lines are long, and as wide as they are together', () => {
  const frame = { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 }, wrap: 'around', height: { points: 45, rule: 'exactly' } } as const;
  const layout = lay(wordDocument([paragraph('one two three', { frame, frameDirection: 'down' }), paragraph('a b')])), [area] = [...areasOf(layout.context, layout.pages[0]!)].filter(({ kind }) => kind === 'frame');
  expect(area!.fragment.blocks.flatMap((block) => (block.type === 'paragraph' ? [[block.last - block.first, block.height]] : []))).toEqual([[2, 20]]);
  expect([area!.matrix, area!.box]).toEqual([[0, 1, -1, 0, 30, 10], { x: 0, y: 0, width: 45, height: 20 }]);
  expect(places(paragraph('one two three', { frame, frameDirection: 'up' }), paragraph('a b'))[0]).toEqual(['30,10 a b', '10,10 one two', '10,20 three']);
});

test('a drop cap stands beside the first lines of the text', () => {
  const cap = paragraph([run('D', { size: 20 })],
    { frame: { dropCap: 'drop', lines: 2, height: { points: 20, rule: 'exactly' }, wrap: 'around' } });
  expect(places(cap, paragraph('one two three four five six'))).toEqual([['20,10 one two three four', '20,20 five six',
    '10,10 D']].map((page) => [...page]));
});

test('what floats in a cell stays with the cell', () => {
  const cell = richText([paragraph([embedded(drawing(20, 10, {})), run('x')])]);
  const table = { type: 'table', block: true, columns: [20, 80], props: { layout: 'fixed', cellMargins: { start: 0, end: 0 } },
    rows: [{ props: {}, cells: [{ props: {}, content: richText('a') }, { props: {}, content: cell }] }] } as unknown as Block;
  expect(places(table, paragraph('end'))[0]).toEqual(['10,10 a', '50,10 x', '10,20 end']);
});

const inCell = (...content: Block[]) => ({ type: 'table', block: true, columns: [100], props: { layout: 'fixed', cellMargins: { start: 0, end: 0 } },
  rows: [{ props: {}, cells: [{ props: {}, content: richText(content) }] }] }) as unknown as Block;

test('a cell reaches as far down as what its text goes around', () => {
  const end = (anchor: Partial<Anchor>, mode = '14') => bodiesOf(lay(wordDocument([inCell(paragraph([embedded(drawing(20, 35, anchor)),
    run('x')])), paragraph('end')], { settings: { compatibility: { compatibilityMode: mode } } })))[0]!.at(-1);
  expect([end({}), end({ wrap: 'none' }), end({ inCell: false }), end({ inCell: false }, '15')]).toEqual(['10,45 end', '10,20 end',
    '10,20 end', '10,45 end']);
});

test('a row goes to the next page if what floats in it does not fit', () => {
  const row = inCell(paragraph([embedded(drawing(20, 35, {})), run('x')]));
  expect(places(...Array.from({ length: 8 }, () => paragraph('l')), row).map((page) => page.length)).toEqual([8, 1]);
});

test('since Word 2013 a wrapped drawing in a cell takes its paragraph with it over the page', () => { // tdf172156.docx
  const pages = (compatibilityMode: string, height: number) => {
    const cell = inCell(paragraph('before'), paragraph([embedded(drawing(20, height, { y: AT('paragraph', 5) })), run('anchor')]),
      paragraph('a'), paragraph('b'), paragraph('c'));
    const blocks = [...Array.from({ length: 6 }, () => paragraph('above')), cell];
    return bodiesOf(lay(wordDocument(blocks, { settings: { compatibility: { compatibilityMode } } }))).map((page) => page.length);
  };
  expect(pages('15', 25)).toEqual([10, 1]);
  expect(pages('15', 26)).toEqual([7, 4]);
  expect(pages('14', 26)).toEqual([10, 1]);
});

test.each<[string, Partial<Anchor>, [number, number]]>([
  ['to the page', { x: AT('page', 5), y: AT('page', 7) }, [5, 7]],
  ['in the middle and at the bottom of the margins', { x: { relativeTo: 'margin', align: 'center' },
    y: { relativeTo: 'margin', align: 'bottom' } }, [50, 100]],
  ['by a share of the page', { x: { relativeTo: 'page', percent: 0.5 }, y: { relativeTo: 'page', percent: 0.25 } }, [60, 30]],
  ['to a letter and a line', { x: AT('character', 1), y: AT('line', 2) }, [16, 22]], // the one before it
  ['in the left and the bottom margin', { x: AT('leftMargin', 2), y: AT('bottomMargin', 0) }, [2, 110]],
  ['inside, which is left on odd pages', { x: { relativeTo: 'margin', align: 'inside' }, y: AT('page', 50) }, [10, 50]],
])('a place by its distance %s', (_, anchor, expected) => {
  const layout = lay(wordDocument([paragraph('a'), paragraph([run('bc'), embedded(drawing(20, 10, { wrap: 'none', ...anchor }))])]));
  const { fragment } = [...areasOf(layout.context, layout.pages[0]!)][0]!, [float] = fragment.floats;
  expect([float!.x + 10, float!.y + 10]).toEqual(expected);
});

test.each([
  ['without an outline', undefined, 37],
  ['with an outline', { fill: { type: 'solid', color: { rgb: '000000' } }, width: 2 }, 39],
  ['with one that is invisible but has a width', { fill: { type: 'none' }, width: 2 }, 39],
  ['with one that is invisible', { fill: { type: 'none' } }, 37],
])('a text box that fits itself to its text is as high as that, %s', (_, line, below) => {
  const box = { ...drawing(52, 5), drawing: { ...drawing(52, 5).drawing, line, text: richText('one two three'),
    body: { insetLeft: 0, insetRight: 0, insetTop: 3, insetBottom: 2, fit: { type: 'shape' } } } } as InlineDrawing;
  // two lines, margins, and what is below the baseline
  expect(places(paragraph([embedded(box), run('a')]), paragraph('b'))[0]!.at(-1)).toBe(`10,${below} b`);
});

test('a text box that fits itself to its text and does not break it is as wide as that', () => {
  const box = { ...drawing(0, 0, { wrap: 'none' }), drawing: { ...drawing(0, 0).drawing, text: richText('one two'),
    body: { insetLeft: 2, insetRight: 3, insetTop: 0, insetBottom: 0, wrap: false, fit: { type: 'shape' } } } } as InlineDrawing;
  const layout = lay(wordDocument([paragraph([embedded(box), run('a')])])), [{ fragment } = undefined!] = areasOf(layout.context, layout.pages[0]!);
  expect(fragment.floats[0]!.width).toBeCloseTo(7 * 5 + 5, 0);
});

test('small text over a word makes the line higher', () => {
  const ruby = { type: 'ruby', base: richText('base'), text: richText('ruby'), size: 5 } as never;
  const [first, second] = places(paragraph([run('a'), embedded(ruby)]), paragraph('b'))[0]!;
  expect([first, second]).toEqual(['10,10 a#', '10,24 b']);
});

test('small text stands over the word as its alignment and height say', () => {
  const letters = (align: string) => {
    const ruby = { type: 'ruby', base: richText('basebase'), text: richText('ruby'), size: 5, align, raise: 12 } as never;
    const layout = lay(wordDocument([paragraph([embedded(ruby)])])), texts: { text: string; x: number; y: number; spacing?: number }[] = [];
    const walk = (items: readonly Item[]): void => { for (const item of items) if (item.type === 'group') walk(item.items); else if (item.type === 'text' && item.text.trim()) texts.push(item); };
    walk(paintPage(layout.context, layout.pages[0]!).scene);
    const [small, base] = ['ruby', 'basebase'].map((text) => texts.find((item) => item.text === text)!);
    return [small!.x - base!.x, small!.spacing ?? 0, base!.y - small!.y];
  };
  // 40 wide, and 10
  expect(['left', 'right', 'center', 'distributeLetter', 'distributeSpace'].map(letters)).toEqual([[0, 0, 12], [30, 0, 12], [15, 0, 12], [0, 10, 12], [3.75, 7.5, 12]]);
});

test('Writer aligns the shorter base under long ruby text and leaves room for both lines', () => {
  const letters = (align: string) => {
    const ruby = { type: 'ruby', base: richText('ab'), text: richText('longtext'), size: 5, align } as never;
    const layout = lay(wordDocument([paragraph([embedded(ruby)]), paragraph('next')], { settings: { textRules: 'writer' } }));
    const texts: { text: string; x: number; spacing?: number }[] = [];
    const walk = (items: readonly Item[]): void => { for (const item of items) if (item.type === 'group') walk(item.items); else if (item.type === 'text') texts.push(item); };
    walk(paintPage(layout.context, layout.pages[0]!).scene);
    const base = texts.find(({ text }) => text === 'ab')!, above = texts.find(({ text }) => text === 'longtext')!;
    expect(bodiesOf(layout)[0]![1]).toBe('10,25 next');
    return [base.x - above.x, base.spacing ?? 0];
  };
  expect(['left', 'right', 'center', 'distributeLetter', 'distributeSpace'].map(letters)).toEqual([[0, 0], [10, 0], [5, 0], [0, 10], [2.5, 5]]);
});

test('small text stands below its word or beside it, and the line has room for it', () => {
  const place = (position: string) => {
    const ruby = { type: 'ruby', base: richText('base'), text: richText('ru'), size: 5, position } as never, texts: { text: string; x: number; y: number }[] = [];
    const layout = lay(wordDocument([paragraph([embedded(ruby)]), paragraph('next')]));
    const look = (items: readonly Item[]): void => { for (const item of items) if (item.type === 'group') look(item.items); else if (item.type === 'text' && item.text.trim()) texts.push(item); };
    look(paintPage(layout.context, layout.pages[0]!).scene);
    const [base, next] = ['base', 'next'].map((text) => texts.find((item) => item.text === text)!);
    return { small: texts.filter(({ text }) => !['base', 'next'].includes(text)).map(({ text, x, y }) => [text, x - base!.x, y - base!.y]), next: next!.y - base!.y };
  };
  const below = place('below'), beside = place('beside');
  expect(below.small).toEqual([['ru', 7.5, expect.any(Number)]]);
  expect(below.small[0]![2]).toBeGreaterThan(4);
  expect(below.next).toBeGreaterThan(12);
  expect(beside.small.map(([text, x]) => [text, x])).toEqual([['r', 20], ['u', 20]]);
  expect(beside.small[1]![2] as number - (beside.small[0]![2] as number)).toBe(5);
});

test('a word with small text over it that is longer than a line is broken, and the small text stays at its start', () => {
  const words = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
  const ruby = { type: 'ruby', base: richText(words.join(' ')), text: richText('r'), size: 5 } as never;
  const lines = places(paragraph([embedded(ruby)]), paragraph('next'))[0]!, texts: { text: string; y: number }[] = [];
  const layout = lay(wordDocument([paragraph([embedded(ruby)])]));
  const look = (items: readonly Item[], down = 0): void => { for (const item of items) if (item.type === 'group') look(item.items, down + (item.transform?.[5] ?? 0)); else if (item.type === 'text' && item.text.trim()) texts.push({ text: item.text, y: item.y + down }); };
  look(paintPage(layout.context, layout.pages[0]!).scene);
  expect(texts.filter(({ text }) => text !== 'r').map(({ text }) => text)).toEqual(words);
  expect(new Set(texts.filter(({ text }) => text !== 'r').map(({ y }) => Math.round(y))).size).toBeGreaterThan(1);
  expect(texts.findIndex(({ text }) => text === 'r')).toBe(0);
  expect(lines.at(-1)).toMatch(/next$/);
});

test('the letters below small text have their own size', () => {
  const place = (size?: number) => {
    const ruby = { type: 'ruby', base: richText([paragraph([run('base', size ? { size } : {})])]), text: richText('r'), size: 5 } as never;
    const layout = lay(wordDocument([paragraph([embedded(ruby), run('x')])])), found: number[] = [];
    const walk = (items: readonly Item[]): void => { for (const item of items) if (item.type === 'group') walk(item.items); else if (item.type === 'text' && item.text === 'x') found.push(item.x); };
    walk(paintPage(layout.context, layout.pages[0]!).scene);
    return found;
  };
  expect([place(), place(20)]).toEqual([[30], [50]]);
});

test('a break after which the text goes on below what floats', () => {
  const broken = (side: string) =>
    places(paragraph([embedded(drawing(40, 35, {})), run('one'), embedded({ type: 'clearingBreak', side } as never), run('two')]))[0];
  expect([broken('all'), broken('left'), broken('right')]).toEqual([['50,10 one', '10,45 two'], ['50,10 one', '10,45 two'],
    ['50,10 one', '50,20 two']]);
});

test('what floats from the end of a paragraph after a page break goes to the next page, and takes no line there', () => {
  const layout = lay(wordDocument([paragraph([run('a\f'), embedded(drawing(20, 10, { wrap: 'none' }))]), paragraph('b')]));
  expect(bodiesOf(layout).map((page) => page.filter((line) => /[ab]$/.test(line)))).toEqual([['10,10 a'], ['10,10 b']]);
  expect(layout.pages.map(({ bands }) => bands[0]!.columns[0]!.floats.length)).toEqual([0, 1]);
});

test('a drawing anchored before a page break keeps the space above the paragraph with it', () => { // 0527-doc.doc
  const shape = embedded(drawing(10, 10, { wrap: 'none' })), split = run('\f'), text = run('next');
  const next = (before: boolean) => places(paragraph('first'), paragraph(before ? [shape, split, text] : [split, shape, text], { spaceBefore: 14 }))[1];
  expect([next(true), next(false)]).toEqual([['10,10 next'], ['10,24 next']]);
});

test('in a cell, what floats from a paragraph is beside that, not at the top', () => {
  const cell = richText([paragraph('a'), paragraph([embedded(drawing(20, 10, {})), run('b')])]);
  const table = { type: 'table', block: true, columns: [100], props: { layout: 'fixed', cellMargins: { start: 0, end: 0 } },
    rows: [{ props: {}, cells: [{ props: {}, content: cell }] }] } as never;
  expect(places(table, paragraph(''))[0]!.slice(0, 2)).toEqual(['10,10 a', '30,20 b']);
});

test('a drawing that may not cover others does not go out of its own way', () => {
  const [page] = lay(wordDocument([paragraph('one\vtwo'),
    paragraph([embedded(drawing(100, 20, { y: AT('page', 15), wrap: 'topAndBottom', overlap: false })), run('x')])])).pages;
  expect(page!.bands[0]!.columns[0]!.floats.map(({ y }) => y + 10)).toEqual([15]);
});

test('a paragraph goes to the next page with a drawing that would hang into the margin below', () => { // word-floats.docx F20, word-floats2.docx G11, G16
  const above = Array.from({ length: 8 }, (_, i) => paragraph(`${i}`)), texts = (height: number, anchor: Partial<Anchor> = {}) =>
    bodiesOf(lay(wordDocument([...above, paragraph([embedded(drawing(20, height, anchor)), run('x')])]))).map((page) => page.length);
  expect([texts(20), texts(21), texts(200)]).toEqual([[9], [8, 1], [8, 1]]);
  expect([texts(21, { wrap: 'none' }), texts(21, { y: AT('page', 90) })]).toEqual([[9], [9]]); // over the text, and placed on the page
});

test('a drawing taller than the page of text takes one full line with it', () => { // word-floats2.docx G16
  const body = (height: number, anchor: Partial<Anchor> = {}) => paragraph([
    embedded(drawing(40, height, anchor)), run('one two three four five six seven eight nine'),
  ]);
  expect(places(paragraph('above'), body(101))).toEqual([
    ['10,10 above'], ['10,10 one two three four'], ['10,10 five six seven eight', '10,20 nine'],
  ]);
  expect(places(body(100))[0]![0]).toBe('50,10 one two');
  expect(places(body(101, { y: AT('page', 10) }))[0]![0]).toBe('50,10 one two');
  expect(places(body(101, { wrap: 'none' }))).toHaveLength(1);
});

test('a drawing may hang into the margin before Word 2013, and is moved up to the end of the text since then', () => {
  const above = Array.from({ length: 7 }, (_, i) => paragraph(`${i}`)), place = (mode: string, height: number, anchor: Partial<Anchor>) =>
    lay(wordDocument([...above, paragraph([embedded(drawing(20, height, anchor)), run('x')])], { settings: { compatibility: { compatibilityMode: mode } } })).pages
      .flatMap(({ bands }, page) => bands[0]!.columns[0]!.floats.map(({ y }) => `${page}: ${y + 10}`)).join();
  const low = { y: AT('paragraph', 15) };
  expect([place('14', 20, low), place('15', 20, low)]).toEqual(['0: 95', '0: 90']); // the text is from 10 to 110, the paragraph at 80
  expect([place('14', 25, low), place('15', 25, low)]).toEqual(['0: 95', '1: 25']);
  expect([place('14', 60, low), place('14', 60, { ...low, wrap: 'none' })]).toEqual(['0: 60', '0: 95']); // the paper ends at 120
});

test('beside a drawing the space below a paragraph has to fit too until Word 2010', () => { // testWORD_numbered_list.doc
  const above = Array.from({ length: 8 }, () => paragraph('a'));
  const page = (mode: string, spaceAfter: number, y = 0, wrap: Anchor['wrap'] = 'square') => {
    const shape = embedded(drawing(20, 5, { y: AT('paragraph', y), wrap }));
    return lay(wordDocument([...above, paragraph([shape, run('x')], { spaceAfter }), paragraph('b')],
      { settings: { compatibility: { compatibilityMode: mode } } })).pages[0]!.bands[0]!.columns[0]!.floats.length;
  };
  expect([page('14', 10), page('14', 11), page('15', 11)]).toEqual([1, 0, 1]);
  expect([page('14', 11, 25), page('14', 11, 0, 'none')]).toEqual([1, 1]);
});

test('a drawing that may not cover others goes beside them, at the same height', () => { // word-stops-drawings.docx DR2, word-floats2.docx G3
  const at = (x: AnchorPosition) => ({ x, y: AT('paragraph', 0), overlap: false }), column = (offset: number) => at({ relativeTo: 'column', offset });
  const floats = (...each: Block[]) => lay(wordDocument(each)).pages[0]!.bands[0]!.columns[0]!.floats.map(({ x, y }) => [x, y]);
  const pair = (one: object, other: object) => floats(paragraph([embedded(drawing(30, 20, one)), embedded(drawing(20, 10, other)), run('x')]));
  expect(pair(column(10), column(20))).toEqual([[10, 0], [40, 0]]);
  expect(pair(at({ relativeTo: 'column', align: 'right' }), at({ relativeTo: 'column', align: 'right' }))).toEqual([[70, 0], [50, 0]]);
  expect(pair(column(70), column(80))[1]).toEqual([80, 20]); // no room up to the edge of the page
});

test('a drawing that pushes down the lines above its paragraph stays where it was, the paragraph goes down', () => { // word-floats2.docx G4
  const [page] = lay(wordDocument([paragraph('one\vtwo'), paragraph([embedded(drawing(100, 20, { y: AT('paragraph', -5), wrap: 'topAndBottom' })), run('x')])])).pages;
  expect(bodyOf(page!)).toEqual(['10,10 one', '10,45 two', '10,55 x']);
  expect(page!.bands[0]!.columns[0]!.floats.map(({ y }) => y + 10)).toEqual([25]);
});

test('what floats from after a page break does not disturb the text before it', () => {
  const layout = lay(wordDocument([paragraph('a'),
    paragraph([run('b\f'), embedded(drawing(100, 20, { y: AT('paragraph', -8) }))]), paragraph('c')]));
  expect(bodiesOf(layout).map((page) => page.filter((line) => /[abc]$/.test(line)))).toEqual([['10,10 a', '10,20 b'], ['10,22 c']]);
});

test('the text of a header goes around what floats in it since Word 2013, before that over it', () => { // asked Word with 42 documents
  const header = (mode: string) => lay(wordDocument([paragraph('text')], { headers: { h: richText([paragraph([embedded(drawing(50, 20, { wrap: 'square' })), run('one two three four')])]) },
    section: { headers: { default: 'h' } }, settings: { compatibility: { compatibilityMode: mode } } })).pages[0]!.header!;
  expect(linesOf(header('15').content)).toEqual(['60,0 one two', '60,10 three four']);
  expect(linesOf(header('14').content)).toEqual(['10,0 one two three four']);
});
