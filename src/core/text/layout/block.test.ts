import { describe, expect, test } from 'vitest';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import { solid, type Item, type Scene } from '../../paint/scene.ts';
import { blockCaretAt, blockOffsetAt, blockSelectionRects, layoutBlock, layoutParagraph, paintBlock, paintLines, type BlockOptions,
  type BlockParagraph, type LayoutInline, type TextStyle } from '../layout.ts';

const fonts = fixedFonts();
const style: TextStyle = { font: { latin: 'Test' }, size: 10, fill: solid([0, 0, 0, 1]) };
const para = (text: string, rest: Partial<Omit<BlockParagraph, 'paragraph'>> = {}): BlockParagraph =>
  ({ paragraph: { inlines: [{ text, style }], mark: style }, ...rest });
const block = (paragraphs: readonly BlockParagraph[], options: Partial<BlockOptions> = {}) =>
  layoutBlock(paragraphs, { fonts, width: 100, ...options });
const tops = (result: ReturnType<typeof block>) => result.parts.flatMap(({ y, lines }) => lines.map(({ top }) => y + top));

describe('a block', () => {
  test('stacks paragraphs with the space between them', () => {
    const result = block([para('one', { before: 50, after: 4 }), para('two', { before: 6, after: 50 })]);
    expect(tops(result)).toEqual([0, 20]);
    expect(result).toMatchObject({ height: 30, width: 15 });
  });
  test('has the space before the first and after the last paragraph if that is asked for, in points or lines', () => {
    const result = block([para('one', { before: { lines: 0.5 }, after: 4 }), para('two', { after: 6 })], { spaceAround: true });
    expect([tops(result), result.height]).toEqual([[5, 19], 35]);
  });
  test('space in lines is of the paragraph\'s own font',
    () => expect(tops(block([para('one', { after: { lines: 0.5 } }), para('two')]))).toEqual([0, 15]));
  test('aligns in the height', () => {
    const two = [para('one'), para('two')];
    expect(tops(block(two, { height: 100, align: 'center' }))).toEqual([40, 50]);
    expect(tops(block(two, { height: 100, align: 'bottom' }))).toEqual([80, 90]);
    expect(tops(block(two, { height: 100, align: 'justify' }))).toEqual([0, 90]);
    expect(tops(block(two, { height: 10, align: 'center' }))).toEqual([-5, 5]);   // more text than room sticks out on both sides
  });
  test('fills columns', () => {
    const result = block([para('aaaa bbbb cccc')], { height: 20, columns: { count: 2, gap: 20 }, width: 60 });
    expect(result.parts.map(({ x, lines }) => [x, lines.length])).toEqual([[0, 2], [40, 1]]);
    expect(block([para('aaaa bbbb cccc')], { height: 20, columns: { count: 2, gap: 20, rtl: true }, width: 60 }).parts.map(({ x }) => x)).toEqual([40, 0]);
  });
  test('turns text that runs down or up', () => {
    const down = block([para('one two')], { width: 40, height: 80, direction: 'down' }),
      up = block([para('one two')], { width: 40, height: 80, direction: 'up' });
    expect(blockCaretAt(down, 0, fonts)).toMatchObject({ x: 30, y: 0, width: 10, height: 0 });
    expect(blockCaretAt(down, 3, fonts)).toMatchObject({ x: 30, y: 15 });
    expect(blockCaretAt(up, 0, fonts)).toMatchObject({ x: 0, y: 80 });
    expect(paintBlock(down)).toMatchObject([{ type: 'group', transform: [0, 1, -1, 0, 40, 0] }]);
    expect(layoutBlock([para('one two')], { fonts, width: 40, height: 20, direction: 'down' }).parts[0]!.lines).toHaveLength(2);
  });
  test('its lines may go the other way', () => {
    const result = block([para('a\vb')], { width: 40, height: 80, direction: 'mongolian' });
    expect(blockCaretAt(result, 0, fonts)).toMatchObject({ x: 0 });
    expect(blockCaretAt(result, 2, fonts)).toMatchObject({ x: 10 });
  });
  test('a selection in a justified Mongolian paragraph covers each column once, in reading order', () => {
    const result = block([para('a\vb\vc\vd')], { width: 70, height: 80, direction: 'mongolian', align: 'justify' });
    const across = (from: number, to: number) => blockSelectionRects(result, from, to, fonts).map(({ x }) => x);
    expect(across(0, 8)).toEqual([0, 20, 40, 60]);
    expect(across(2, 5)).toEqual([20, 40]);
    expect(across(7, 8)).toEqual([60]);
    expect(blockCaretAt(result, 4, fonts)?.x).toBe(40);
    expect(blockOffsetAt(result, 45, 200, fonts)).toMatchObject({ offset: 5 });
  });
  test('a selection spans columns in either order and stops at the last visible line', () => {
    for (const rtl of [true, false]) {
      const result = block([para('aaaa bbbb cccc')], { height: 20, columns: { count: 2, gap: 20, rtl }, width: 60 });
      const left = rtl ? 40 : 0, right = 40 - left;
      expect(blockSelectionRects(result, 5, 13, fonts).map(({ x, y }) => [x, y])).toEqual([[left, 10], [right, 0]]);
      expect(blockCaretAt(result, 10, fonts, -1)).toMatchObject({ y: 10 });
      expect(blockCaretAt(result, 10, fonts, 1)).toMatchObject({ x: right, y: 0 });
      expect(blockOffsetAt(result, 100, 5, fonts)).toMatchObject({ offset: rtl ? 5 : 14 });
      const clipped = { ...result, parts: result.parts.slice(0, 1) };
      expect(blockSelectionRects(clipped, 5, 15, fonts)).toHaveLength(1);
    }
  });
  test('letters that are stacked keep their width and are centered', () => {
    const result = block([para('ab c')], { width: 40, height: 80, direction: 'stackedLtr' });
    expect(blockCaretAt(result, 3, fonts)).toMatchObject({ x: 0, y: 30 });
    const [turned] = paintBlock(result) as [Extract<Item, { type: 'group' }>];
    expect(turned.items[1]).toMatchObject({ transform: [0, -1, 1, 0, 15, 5 + 30], items: [{ text: 'b', x: -2.5, width: 5 }] });
  });
  test('letters that are stacked on slides have a fifth of their size around them, as do their lines', () => {
    const { paragraph } = para('abcd'), slides = { paragraph: { ...paragraph, compatibility: { lineHeight: 'slides' } } } as const;
    const result = layoutBlock([slides], { fonts, width: 40, height: 30, direction: 'stackedLtr' });
    expect(blockCaretAt(result, 1, fonts)?.y).toBeCloseTo(12);
    expect(blockCaretAt(result, 3, fonts)?.x).toBeCloseTo(12);
  });
  test('counts offsets through all paragraphs', () => {
    const result = block([para('one'), para(''), para('two')]);
    expect(blockCaretAt(result, 5, fonts)).toMatchObject({ x: 0, y: 20 });
    expect(blockCaretAt(result, 4, fonts)).toMatchObject({ x: 0, y: 10 });
    expect([[0, 5], [99, 5], [3, 15], [7, 25]].map(([x, y]) => blockOffsetAt(result, x!, y!, fonts).offset)).toEqual([0, 3, 4, 6]);
    expect(blockSelectionRects(result, 1, 6, fonts).map(({ y }) => y)).toEqual([0, 10, 20]);
  });
  test('finds places in columns and in turned text', () => {
    for (const options of [{ height: 20, columns: { count: 3, gap: 10 }, width: 110 }, { width: 60, height: 40, direction: 'down' },
      { width: 60, height: 40, direction: 'up' }, { width: 60, height: 40, direction: 'mongolian' }] as const) {
      const result = block([para('aaaa bbbb'), para('cccc dddd')], options);
      for (let offset = 0; offset <= 19; offset++) {
        const { x, y, width, height } = blockCaretAt(result, offset, fonts)!;
        const { x: x2, y: y2 } = blockCaretAt(result, blockOffsetAt(result, x + width / 2, y + height / 2, fonts).offset, fonts)!;
        expect([options, offset, x2, y2]).toEqual([options, offset, x, y]);
      }
    }
  });
});

describe('painting', () => {
  const paint = (inlines: readonly LayoutInline[], width = 200): Scene =>
    paintLines(layoutParagraph({ inlines, mark: style }, { fonts, width }), 10, 20);
  const of = <T extends Item['type']>(scene: Scene, type: T) => scene.filter((item): item is Extract<Item, { type: T }> => item.type === type);
  const t = (text: string, more: Partial<TextStyle> = {}): LayoutInline => ({ text, style: { ...style, ...more } });
  const ends = (item: Item | undefined) => (item?.type === 'path' ? [item.path[0], item.path.at(-1)] : undefined);

  test('text goes on its baseline',
    () => expect(paint([t('one')])).toMatchObject([{ type: 'text', text: 'one', x: 10, y: 28, width: 15 }]));
  test('letters that lie on one another are as wide as ever', () => {
    expect(paint([t('ab', { spacing: -400 }), t('c')])).toMatchObject([{ text: 'a', x: 10, width: 5 }, { text: 'b', x: 10, width: 5 }, { text: 'c', x: 10, width: 5 }]);
    expect(paint([t('ab', { spacing: -400 })])[0]).not.toHaveProperty('spacing');
  });
  test('an underline goes on through runs of the same style', () => {
    const lines = of(paint([t('one ', { underline: { style: 'single' } }), t('two', { underline: { style: 'single' }, bold: true }),
      t(' x')]), 'path');
    expect(lines).toHaveLength(1);
    expect(ends(lines[0])).toEqual([['M', 10, 29], ['L', 45, 29]]);
  });
  test('in lines that run down brackets are turned, commas stand in the other corner, and half-wide letters lie', () => {
    const cjk = { ...style, font: { latin: 'Test', eastAsian: 'Test' } }, text = '漢「。ｱA';
    const scene = paintLines(layoutParagraph({ inlines: [{ text, style: cjk }], mark: cjk }, { fonts, width: 200, vertical: 'eastAsian' }), 0, 0);
    const [plain, bracket, comma, small, latin] = scene;
    expect([plain, bracket, comma, small, latin].map((item) => item?.type)).toEqual(['group', 'text', 'group', 'text', 'text']);
    const [letter, moved] = [plain, comma].map((item) => (item as Extract<Item, { type: 'group' }>).items[0] as Extract<Item, { type: 'text' }>);
    expect([moved!.x - letter!.x, letter!.y - moved!.y]).toEqual([expect.closeTo(6.2), expect.closeTo(6.2)]);
  });
  test('the letters of East Asia have a language of their own', () => {
    const own = { ...style, language: 'en-US', languageEastAsian: 'ja-JP' };
    expect(of(paint([{ text: 'a漢', style: own }]), 'text').map(({ language }) => language)).toEqual(['en-US', 'ja-JP']);
  });
  test('it ends with the last word where a line is broken, but not where the paragraph ends', () => {
    for (const more of [{ underline: { style: 'single' } }, { strike: 'single' }] as const)
      expect(of(paint([t('one two ', more)], 20), 'path').map((line) => ends(line)!.map((command) => command?.[1]))).toEqual([[10, 25], [10, 30]]);
  });
  test('it changes its color with the text and keeps its height', () => {
    const lines = of(paint([t('one', { underline: { style: 'single' } }),
      t('two', { underline: { style: 'single' }, fill: solid([1, 0, 0, 1]), size: 20 })]), 'path');
    expect(lines).toHaveLength(2);
    expect(ends(lines[0])![0]![2]).toBe(ends(lines[1])![0]![2]);
  });
  test('it is as thick as it says itself, whatever the size of the letters', () => {
    const lines = of(paint([t('one', { underline: { style: 'single', width: 3 } }), t('two', { underline: { style: 'single', width: 3 }, size: 20 })]), 'path');
    expect(lines.map(({ stroke }) => stroke?.width)).toEqual(lines.map(() => 3));
  });
  test('under words only', () =>
    expect(of(paint([t('one two', { underline: { style: 'words' } })]), 'path').length).toBeGreaterThanOrEqual(1));
  test('every style of underline draws something', () => {
    for (const name of ['single', 'double', 'thick', 'dotted', 'dottedHeavy', 'dash', 'dashedHeavy', 'dashLong', 'dashLongHeavy',
      'dotDash', 'dashDotHeavy', 'dotDotDash', 'dashDotDotHeavy', 'wave', 'wavyHeavy', 'wavyDouble'] as const) {
      expect([name, of(paint([t('one', { underline: { style: name } })]), 'path').length]).toEqual([name,
        /double/i.test(name) ? 2 : 1]);
    }
    expect(of(paint([t('one', { underline: { style: 'none' } })]), 'path')).toEqual([]);
  });
  test('in drawings lines are where PowerPoint 2021 has them', () => {
    const looks = (style: 'single' | 'double' | 'thick' | 'dash' | 'dashedHeavy' | 'words') => of(paint([t('one two', { lines: 'drawing', underline: { style, width: 1 } })]), 'path')
      .map(({ path, stroke }) => [path[0]![2], stroke!.width, stroke!.dash]);
    const [[y]] = looks('single') as [[number]];
    expect([looks('double'), looks('thick'), looks('dash'), looks('dashedHeavy')]).toEqual([
      [[y - 1.25, 0.5, undefined], [y + 0.25, 0.5, undefined]], [[y - 0.75, 1.5, undefined]], [[y, 1, [3, 2]]], [[y - 0.75, 1.5, [3, 2]]]]);
    expect(looks('words')).toEqual(looks('single'));
    expect(of(paint([t('one', { lines: 'drawing', strike: 'single' })]), 'path')[0]!.stroke!.width).toBe(0.5);
  });
  test('a highlight is behind the text, strikes and frames are over it', () => {
    const scene = paint([t('one', { background: solid([1, 1, 0, 1]), strike: 'double',
      border: { style: 'single', width: 1, paint: solid([0, 0, 0, 1]) } })]);
    expect(scene.map(({ type }) => type)).toEqual(['path', 'text', 'path', 'path', 'path']);
  });
  test('a border takes room around the text, however thick', () => {
    const [line] = of(paint([t('one', { border: { style: 'single', width: 4, paint: solid([0, 0, 0, 1]), space: 1 } })]), 'path');
    expect(ends(line)![0]).toEqual(['M', 12, 22]); // the block begins at 10, 20
  });
  test('emphasis marks, one for each letter', () => expect(of(paint([t('abc', { emphasis: 'dot' })]), 'path')).toHaveLength(3));
  test('effects are placed by what is seen: down to the line, or below it if a letter goes there', () => {
    const bottoms: number[] = [], shown = { ...style, effects: ({ y, height }: { y: number; height: number }) => { bottoms.push(y + height); return []; } };
    for (const text of ['TEXT', 'type']) paintBlock(block([{ paragraph: { inlines: [{ text, style: shown }], mark: style } }]));
    expect(bottoms).toEqual([8, 10]);
  });
  test('what parts words is there for those who copy it, but not seen', () => {
    const said = (scene: Scene): string[] => of(scene, 'text').map(({ text, means = text, fill }) => (fill ? means : means === ' ' ? '_' : '?'));
    expect(said(paint([t('one '), t('two\tthree\nfour')], 1000))).toEqual(['one ', 'two', '_', 'three', '_', 'four']);
    expect(said(paint([t('aaaa bbbb')], 25))).toEqual(['aaaa', '_', 'bbbb']);
    expect(paint([t(' \t ')], 1000)).toEqual([]);
  });
  test('says its language, and what a hyphen is there for', () => {
    const layout = layoutParagraph({ inlines: [t('wonderfully', { language: 'en-GB' })], mark: style, hyphenate: (word) => (word.length > 6 ? [5] : []) }, { fonts, width: 35 });
    expect(of(paintLines(layout, 0, 0), 'text').map(({ text, means, language }) => [text, means, language]))
      .toEqual([['wonde', undefined, 'en-GB'], ['-', '\u00ad', 'en-GB'], ['rfully', undefined, 'en-GB']]);
    expect(of(paint([t('a-')]), 'text')[0]).not.toHaveProperty('means');
  });
  test('links and effects take the text into a group', () => {
    expect(paint([t('one', { link: { url: 'https://example.com' } })])).toMatchObject([{ type: 'group',
      link: { url: 'https://example.com', bounds: { x: 10, y: 20, width: 15, height: 10 } } }]);
  });
});
