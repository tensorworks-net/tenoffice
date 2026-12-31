import { describe, expect, test } from 'vitest';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import type { Fonts } from '../../fonts/fonts.ts';
import { solid } from '../../paint/scene.ts';
import { caretAt } from './caret.ts';
import { layoutParagraph, type LayoutInline, type LayoutParagraph, type ParagraphLayout, type TextStyle } from '../layout.ts';

// At size 10 every letter is 5 wide, and a line 10 high.
const fonts = fixedFonts();
const style: TextStyle = { font: { latin: 'Test' }, size: 10, fill: solid([0, 0, 0, 1]) };
const embed = { type: 'x' };
type Rest = Partial<Omit<LayoutParagraph, 'inlines'>>;
const para = (content: string | readonly LayoutInline[], rest: Rest = {}): LayoutParagraph =>
  ({ inlines: typeof content === 'string' ? [{ text: content, style }] : content, mark: style, ...rest });
const layout = (content: string | readonly LayoutInline[], width = 100, rest: Rest = {}): ParagraphLayout =>
  layoutParagraph(para(content, rest), { fonts, width });
const texts = ({ lines }: ParagraphLayout) =>
  lines.map(({ fragments }) => fragments.map(({ text }) => text ?? '').join('').trimEnd());
const edges = ({ lines }: ParagraphLayout) => lines.map(({ x, width }) => [x, x + width]);
const places = (result: ParagraphLayout, line = 0) =>
  result.lines[line]!.fragments.filter(({ text }) => text?.trim()).map(({ text, x }) => [text!.trimEnd(), x]);

test('Writer grids can start text at the edge of each cell or limit cells to East Asian text', () => {
  const inGrid = (more: Partial<LayoutParagraph['grid']>) => places(layout('中a文', 100, { grid: { pitch: 20, characters: 16, ...more } }));
  expect(inGrid({})).toEqual([['中', 3], ['a', 21.5], ['文', 35]]);
  expect(inGrid({ snap: false })).toEqual([['中', 0], ['a', 16], ['文', 32]]);
  expect(inGrid({ onlyEastAsian: true })).toEqual([['中', 3], ['a', 16], ['文', 24]]);
  expect(inGrid({ onlyEastAsian: true, snap: false })).toEqual([['中', 0], ['a', 16], ['文', 21]]);
});

describe('breaking lines', () => {
  test('words that do not fit go to the next line, spaces hang at the end', () => {
    const result = layout('one two three four', 40);
    expect(texts(result)).toEqual(['one two', 'three', 'four']);
    expect(result.lines.map(({ start, end }) => [start, end])).toEqual([[0, 8], [8, 14], [14, 18]]);
    expect(result.lines.map(({ top }) => top)).toEqual([0, 10, 20]);
    expect(result.height).toBe(30);
    expect(result.lines[2]!.ends).toBe('paragraph');
  });
  test('any number of spaces hangs', () => expect(texts(layout('one two          three', 35))).toEqual(['one two', 'three']));
  test('a word longer than a line is broken anywhere',
    () => expect(texts(layout('ab abcdefghijk', 25))).toEqual(['ab', 'abcde', 'fghij', 'k']));
  test('after a slash only if the word does not fit into a line of its own, in text from LibreOffice', () => {
    const cut = (text: string, breaks?: 'unicode') => texts(layout(text, 30, { compatibility: { ...(breaks && { breaks }) } }));
    expect(cut('a one/two', 'unicode')).toEqual(['a', 'one/', 'two']);
    expect(cut('a on/tw', 'unicode')).toEqual(['a', 'on/tw']);
    expect(cut('one/two')).toEqual(['one/tw', 'o']);
  });
  test('a word of many lines fills each of them, however many letters that takes', () => {
    for (const letters of [1, 31, 32, 33, 64, 70, 200]) {
      const lines = texts(layout('x'.repeat(500), letters * 5));
      expect(lines.map(({ length }) => length)).toEqual([...Array.from({ length: Math.ceil(500 / letters) - 1 }, () => letters), 500 % letters || letters]);
    }
  });
  test('a word of several styles stays together', () => {
    expect(texts(layout([{ text: 'one tw', style }, { text: 'oo', style: { ...style, bold: true } }], 35))).toEqual(['one',
      'twoo']);
  });
  test('an empty paragraph has one line, as high as its mark', () => {
    const result = layout([], 100, { mark: { ...style, size: 20 } });
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ start: 0, end: 0, height: 20, ends: 'paragraph' });
  });
  test('breaks in the text end a line and say which they are', () => {
    const result = layout('a\vb\fc\x0ed');
    expect(result.lines.map(({ ends }) => ends)).toEqual(['line', 'page', 'column', 'paragraph']);
    expect(result.lines.map(({ start, end }) => [start, end])).toEqual([[0, 2], [2, 4], [4, 6], [6, 7]]);
  });
  test('a break at the end leaves an empty line', () => expect(layout('a\v').lines).toHaveLength(2));
  test('without wrapping there is one line',
    () => expect(texts(layout('one two three', 20, { wrap: false }))).toEqual(['one two three']));
  test('a line that does not wrap is aligned in the width it was given, and may stick out on both sides', () => {
    const [line] = layout('one two', 100, { wrap: false, align: 'center' }).lines;
    expect(line!.x + line!.width / 2).toBeCloseTo(50);
    const [long] = layout('one two three', 20, { wrap: false, align: 'center' }).lines;
    expect(long!.x + long!.width / 2).toBeCloseTo(10);
  });
  test('the rest of a paragraph can be laid out in another width', () => {
    const paragraph = para('one two three four', { indentFirst: 10 });
    expect(texts(layoutParagraph(paragraph, { fonts, width: 60, from: 8 }))).toEqual(['three four']);
  });
  test('an optional hyphen shows only where the line ends', () => {
    expect(texts(layout('wonder\u00adful', 40))).toEqual(['wonder\u00ad-', 'ful']);
    expect(layout('wonder\u00adful', 50).lines).toHaveLength(1);
    // no room for the hyphen after 'a wonder'
    expect(texts(layout('a wonder\u00adful', 40)).slice(0, 2)).toEqual(['a', 'wonder\u00ad-']);
  });
  test('a dictionary divides words', () => {
    const result = layout('a wonderful day', 45, { hyphenate: (word) => (word === 'wonderful' ? [3, 6] : []) });
    expect(texts(result)).toEqual(['a wonder-', 'ful day']);
    expect(result.lines[0]!.end).toBe(8);
  });
  test('objects take their room and make the line higher', () => {
    const result = layout([{ text: 'ab ', style }, { embed, style, width: 30, ascent: 25, descent: 5 }, { text: ' cd', style }],
      50);
    expect(result.lines.map(({ height }) => height)).toEqual([30, 10]);
    expect(result.lines[0]!.fragments.find(({ kind }) => kind === 'object')).toMatchObject({ x: 15, y: 0, width: 30, height: 30,
      start: 3, end: 4 });
  });
  test('an object that is lowered goes below the line, with room for it', () => {
    const [line] = layout([{ text: 'ab ', style }, { embed, style: { ...style, shift: { raise: -6, scale: 1 } }, width: 30, ascent: 20, descent: 0 }]).lines;
    expect(line).toMatchObject({ height: 20, baseline: 14 });
    expect(line!.fragments.at(-1)).toMatchObject({ y: 0, height: 20 });
  });
  test('objects without room do not divide words',
    () => expect(texts(layout([{ text: 'one tw', style }, { embed, style }, { text: 'o', style }], 30))).toEqual(['one', 'two']));
  test('hidden text is counted and not shown', () => {
    const result = layout([{ text: 'ab', style }, { text: 'XX', style, hidden: true }, { text: 'cd', style }]);
    expect(result.lines[0]).toMatchObject({ width: 20, end: 6 });
  });
  test('text that stands for one object', () => {
    const result = layout([{ text: 'Page ', style }, { embed, style, shows: '12' }, { text: '.', style }]);
    expect(places(result)).toEqual([['Page', 0], ['12', 25], ['.', 35]]);
    expect(result.lines[0]!.end).toBe(7);
  });
});

describe('where lines stand', () => {
  test('indents', () => expect(edges(layout('one two three', 60, { indentStart: 10, indentFirst: 10, indentEnd: 5 }))).toEqual([[20,
    55], [10, 35]]));
  test('alignment', () => {
    expect(edges(layout('one', 100, { align: 'center' }))).toEqual([[42.5, 57.5]]);
    expect(edges(layout('one', 100, { align: 'end' }))).toEqual([[85, 100]]);
    expect(edges(layout('one two', 30, { align: 'right' }))).toEqual([[15, 30], [15, 30]]);
  });
  test('justified lines stretch their spaces, but not in the last line', () => {
    const result = layout('a b c d', 28, { align: 'justify' });
    expect(edges(result)).toEqual([[0, 28], [0, 5]]);
    expect(result.lines[0]!.fragments[0]).toMatchObject({ text: 'a b c', wordSpacing: 1.5, width: 28 });
  });
  test('distributed lines stretch between all letters, the last line too', () => {
    const result = layout('abc', 25, { align: 'distribute' });
    expect(edges(result)).toEqual([[0, 25]]);
    expect(places(result)).toEqual([['ab', 0], ['c', 20]]);
    expect(result.lines[0]!.fragments[0]!.spacing).toBe(5);
  });
  test('on slides a justified line stretches up to a manual break, or centers a single word there', () => {
    for (const align of ['justify', 'justifyLow', 'thaiDistribute'] as const) {
      const slide = { align, compatibility: { lineHeight: 'slides' } } as const;
      const lines = layout('aa bb\vabc\vaa bb', 40, slide);
      expect(edges(lines)).toEqual([[0, 40], [12.5, 27.5], [0, 25]]);
      expect(lines.lines[0]!.fragments[0]).toMatchObject({ wordSpacing: 15 });
      expect(edges(layout('abc defgh', 30, slide))).toEqual([[0, 15], [0, 25]]);
    }
  });
  test('on slides a letter alone on a distributed line is centered, and text without wrapping stays together', () => {
    const slide = { align: 'distribute', compatibility: { lineHeight: 'slides' } } as const;
    expect(edges(layout('ab\vc', 25, slide))).toEqual([[0, 25], [10, 15]]);
    expect(edges(layout('ab\vc', 25, { ...slide, wrap: false }))).toEqual([[0, 10], [0, 5]]);
    expect(edges(layout('a b\vc', 25, { ...slide, align: 'justify', wrap: false }))).toEqual([[0, 15], [0, 5]]);
  });
  test('Thai distribution on a slide stretches Thai letters and the spaces between Latin words', () => {
    const slide = { align: 'thaiDistribute', compatibility: { lineHeight: 'slides' } } as const;
    expect(places(layout('ไทย\vab cd', 40, slide))).toEqual([['ไท', 0], ['ย', 35]]);
    expect(places(layout('ภาษา ไทย\va', 60, slide))).toEqual([['ภาษา', 0], ['ไทย', 45]]);
    expect(layout('aa bb cccc', 30, slide).lines[0]!.fragments[0]).toMatchObject({ wordSpacing: 5 });
  });
  test('PowerPoint keeps leading blanks at their natural width on stretched lines', () => {
    const slide = { align: 'justify', compatibility: { lineHeight: 'slides' } } as const;
    expect(edges(layout(' x\va', 40, slide))[0]).toEqual([15, 25]);
    expect(layout('  x y\va', 40, slide).lines[0]!.fragments).toMatchObject([
      { text: '  ', width: 10 }, { text: 'x y', x: 10, width: 30, wordSpacing: 15 }, { kind: 'break' },
    ]);
  });
  test('East Asian lines stretch between letters', () => {
    const result = layout('中文字中文', 34, { align: 'justify' });
    expect(edges(result)).toEqual([[0, 34], [0, 20]]);
    expect(places(result)).toEqual([['中文', 0], ['字', 24]]);
  });
  test('a first line is indented from what stands at its side, in Word', () => {
    const beside = (indentStart: number, lineHeight?: 'writer') => layoutParagraph(para('one two three four', { indentStart, indentFirst: 10, ...(lineHeight && { compatibility: { lineHeight } }) }),
      { fonts, width: 80, region: () => ({ spans: [{ x: 30, width: 50 }] }) }).lines.slice(0, 2).map(({ x }) => x);
    expect([beside(0), beside(25), beside(40), beside(0, 'writer')]).toEqual([[40, 30], [40, 30], [50, 40], [30, 30]]);
  });
  test('a word that is alone beside something is at the end of its room in a justified line, in Word', () => {
    const second = (rest: Rest) => layoutParagraph(para('one two three four five', { align: 'justify', ...rest }),
      { fonts, width: 100, region: () => ({ spans: [{ x: 0, width: 40 }, { x: 60, width: 30 }] }) }).lines[0]!.fragments.find(({ text }) => text === 'three')!.x;
    expect([second({}), second({ compatibility: { lineHeight: 'writer' } }), second({ align: 'start' })]).toEqual([65, 60, 60]);
  });
  test('a single gap after an object keeps a lone justified word at the right edge', () => { // word-stops-drawings.docx DR10a
    const first = (x: number, rest: Rest = {}) => layoutParagraph(para('one more', { align: 'justify', ...rest }),
      { fonts, width: 100, region: () => ({ spans: [{ x, width: 30 }] }) }).lines[0]!.x;
    expect([first(70), first(0), first(70, { indentStart: 70 }), first(70, { align: 'start' })]).toEqual([85, 0, 70, 70]);
    expect(first(70, { compatibility: { lineHeight: 'writer' } })).toBe(70);
  });
  test('around something in the middle', () => {
    const region = (top: number) =>
      (top < 15 ? { spans: [{ x: 0, width: 30 }, { x: 60, width: 40 }] } : { spans: [{ x: 0, width: 100 }] });
    const result = layoutParagraph(para('one two three four five six'), { fonts, width: 100, region });
    expect(result.lines.map((line) =>
      line.fragments.filter(({ text }) => text?.trim()).map(({ text, x }) => [text!.trim(), x]))).toEqual([[['one', 0],
      ['two', 60]], [['three', 0], ['four', 60]], [['five six', 0]]]);
  });
  test('below something that leaves too little room', () => {
    const region = (top: number) => (top < 20 ? { spans: [{ x: 0, width: 10 }], next: 20 } : { spans: [{ x: 0, width: 100 }] });
    expect(layoutParagraph(para('one'), { fonts, width: 100, region }).lines[0]!.top).toBe(20);
  });
  test('a word that fits into no line stays where it is, for it gains nothing below', () => {
    const region = (top: number) => ({ spans: [{ x: top < 20 ? 40 : 0, width: top < 20 ? 60 : 100 }], ...(top < 20 && { next: 20 }) });
    const tops = (content: Parameters<typeof para>[0]) =>
      layoutParagraph(para(content), { fonts, width: 100, region }).lines.map(({ top }) => top);
    expect(tops('w'.repeat(20))).toEqual([20]);
    expect(tops('w'.repeat(22))).toEqual([0, 10]);
    expect(tops([{ embed, style, width: 0, ascent: 1, descent: 0 }, { embed, style, width: 110, ascent: 5, descent: 0 }])[0]).toBe(0);
  });
  test('an anchor alone is no line above a picture that has to go below', () => {
    const region = (top: number) => ({ spans: [{ x: top < 20 ? 40 : 0, width: top < 20 ? 60 : 100 }], ...(top < 20 && { next: 20 }) });
    const style = { font: { latin: 'Test' }, size: 10 } as never, anchor = { embed: { type: 'drawing' }, style };
    const { lines } = layoutParagraph(para([anchor, { ...anchor, width: 80, ascent: 30, descent: 0 }]), { fonts, width: 100, region });
    expect(lines.map(({ top, start, end }) => [top, start, end])).toEqual([[20, 0, 2]]);
  });
});

describe('tabs', () => {
  test('regular stops that count from the indent', () => expect(places(layout('a\tb\tc', 200, { defaultTabSize: 20, indentStart: 30, indentFirst: -10, compatibility: { tabsFromIndent: true } })))
    .toEqual([['a', 20], ['b', 30], ['c', 50]]));
  test('regular stops', () => expect(places(layout('a\tb\t\tc', 200, { defaultTabSize: 20 }))).toEqual([['a', 0], ['b', 20],
    ['c', 60]]));
  test('stops that are set come first, the regular ones follow after the last', () => {
    expect(places(layout('a\tb\tc', 200, { defaultTabSize: 20, tabs: [{ at: 50 }] }))).toEqual([['a', 0], ['b', 50], ['c', 60]]);
  });
  test('a stop just behind the text is reached all the same', () => // 003043.doc: 0.018 behind it
    expect(places(layout('a\tb', 200, { tabs: [{ at: 5.018 }, { at: 50 }] }))).toEqual([['a', 0], ['b', 5.018]]));
  test('aligned stops', () => {
    expect(places(layout('a\tbcd', 200, { tabs: [{ at: 100, align: 'end' }] }))).toEqual([['a', 0], ['bcd', 85]]);
    expect(places(layout('a\tbcd\te', 200, { tabs: [{ at: 100, align: 'center' }, { at: 150 }] }))).toEqual([['a', 0],
      ['bcd', 92.5], ['e', 150]]);
    expect(places(layout('\t12.75', 200, { tabs: [{ at: 100, align: 'decimal' }] }))).toEqual([['12.75', 90]]);
    expect(places(layout('\t12', 200, { tabs: [{ at: 100, align: 'decimal' }] }))).toEqual([['12', 90]]);
  });
  test('the hanging indent is a stop',
    () => expect(places(layout('1\tb', 200, { indentStart: 25, indentFirst: -25 }))).toEqual([['1', 0], ['b', 25]]));
  test('leaders fill the tab', () => {
    const result = layout('a\tb', 200, { tabs: [{ at: 50, align: 'end', leader: 'dot' }] });
    expect(result.lines[0]!.fragments[1]).toMatchObject({ kind: 'tab', x: 5, width: 40, leader: { text: '........', width: 40 } });
  });
  test.each([0, 1e-12, NaN])('a leader of unusable width %s still advances to the tab stop', (width) => {
    const missing: Fonts = { ...fonts, width: (text, font, options) => text === '.' ? width : fonts.width(text, font, options) };
    const result = layoutParagraph(para('a\tb', { tabs: [{ at: 50, align: 'end', leader: 'dot' }] }), { fonts: missing, width: 200 });
    expect(result.lines[0]!.fragments[1]).toMatchObject({ kind: 'tab', width: 40, leader: { text: '', width: 0 } });
    expect(places(result)).toEqual([['a', 0], ['b', 45]]);
  });
  test('a tab that an object brings along', () => {
    expect(places(layout([{ text: 'a', style }, { embed, style, tab: { at: 80, align: 'end' } }, { text: 'bc', style }],
      200))).toEqual([['a', 0], ['bc', 70]]);
  });
});

describe('found by comparing with LibreOffice', () => {
  test('a tab whose stop is past the edge ends, on a line of its own if need be', () => {
    for (const align of ['start', 'center', 'end', 'decimal'] as const) {
      for (const text of ['a\tb', '\tb', '\t\t\tb', 'aaaaaa\tbbbbbb'])
        expect(layout(text, 30, { tabs: [{ at: 500, align }] }).lines.length).toBeLessThan(8);
    }
    expect(texts(layout('a\tb', 30, { tabs: [{ at: 50 }] }))).toEqual(['a', '', 'b']);
  });
  test('what ends at a stop may go beyond the indent', () => {
    expect(places(layout('one\ttwo', 100, { tabs: [{ at: 90, align: 'end' }], indentEnd: 40 }))).toEqual([['one', 0], ['two', 75]]);
    expect(places(layout('one\ttwo', 100, { tabs: [{ at: 110, align: 'end' }] }))).toEqual([['one', 0], ['two', 95]]);
  });
  test('in Word and Writer what stands at a stop beyond the margin ends where the line does', () => {
    const word = (text: string, align: 'center' | 'end' | 'decimal', more: Omit<Partial<LayoutParagraph>, 'inlines'> = {}) =>
      places(layout(text, 100, { tabs: [{ at: 110, align }], compatibility: { tabsPastMargin: false }, ...more }));
    for (const align of ['center', 'end', 'decimal'] as const) expect(word('one\ttwo', align)).toEqual([['one', 0], ['two', 85]]);
    expect(word('one\ttwo', 'end', { indentEnd: 20 })).toEqual([['one', 0], ['two', 65]]);
    expect(word('one\ttwo', 'end', { compatibility: { wordTabs: true, tabsPastMargin: true } })).toEqual([['one', 0], ['two', 95]]);
  });
  test('in Word a word that does not fit behind a tab takes it along, and is broken if it does not fit there either', () => {
    const lines = (compatibility: LayoutParagraph['compatibility']) => texts(layout('a\tlonger word', 60, { tabs: [{ at: 45 }], compatibility }));
    expect(lines({ wordTabs: true })).toEqual(['a', 'lon', 'ger word']);
    expect(lines({})).toEqual(['a', 'longer word']);
  });
  test('in Writer a tab that leads past the margin takes the rest of its line, and does not go to the next', () => {
    const lines = (tabsFillLine: boolean) => layout('one\ttwo', 60, { tabs: [{ at: 100 }], compatibility: { tabsPastMargin: false, tabsFillLine } }).lines.length;
    expect([lines(true), lines(false)]).toEqual([2, 3]);
  });
  test('negative indents lead out of the text area', () => {
    const result = layout('one two three four', 60, { indentStart: -10, indentEnd: -10 });
    expect(texts(result)).toEqual(['one two three', 'four']);
    expect(result.lines[0]!.x).toBe(-10);
  });
  test.each([['12.5%', 2], ['$1,234.50', 6], ['a.b', 1], ['1.2.3', 1], ['12%', 2], ['12, 34', 3], ['e.g. 7', 1], ['1 234.5', 1], ['x 1.5', 3],
    ['.75', 0], ['abc', 3], ['-', 1]])('at a decimal stop, as in Word: %s', (text, before) =>
    expect(places(layout(`\t${text}`, 200, { tabs: [{ at: 100, align: 'decimal' }] }))[0]![1]).toBe(100 - 5 * before));
  test('the decimal point is the one of the language', () => {
    const decimal = (text: string, language: string) =>
      places(layout([{ text, style: { ...style, language } }], 200, { tabs: [{ at: 100, align: 'decimal' }] }))[0]![1];
    expect(decimal('\t1,234.5', 'en-US')).toBe(75);
    expect(decimal('\t1.234,5', 'de-DE')).toBe(75);
    expect(decimal('\t1,234', 'en-US')).toBe(75);
    expect(decimal('\t.5', 'en-US')).toBe(100);
    expect(decimal('\tnone', 'en-US')).toBe(80);
  });
  test('tabs take the font of a run that is complex', () => {
    const complex = { ...style, font: { latin: 'Test', complex: 'Other' }, complex: true };
    const [line] = layout([{ text: 'a\tb', style: complex }]).lines;
    expect(line!.fragments.map(({ font }) => font?.family)).toEqual(['Other', 'Other', 'Other']);
  });
  test('lines of less than their height keep four fifths above the baseline',
    () => expect(layout('a', 100, { lineSpacing: { multiple: 0.5 } }).lines[0]).toMatchObject({ height: 5, baseline: 4 }));
  test('a line on a slide is 1.2 times as high as its letters are large, whatever the font', () => {
    const tall = { ...fonts, metrics: () => ({ ...fonts.metrics({ family: '', size: 10 }), ascent: 12, descent: 4, lineGap: 3 }) };
    const compatibility = { lineHeight: 'slides' } as const;
    expect(layoutParagraph(para('a', { compatibility }), { fonts: tall, width: 100 }).lines[0]).toMatchObject({ height: 12,
      baseline: 9 });
    expect(layoutParagraph(para('a'), { fonts: tall, width: 100 }).lines[0]).toMatchObject({ height: 19 });
    const label = { text: '•', style: { ...style, size: 40 } };
    expect(layoutParagraph(para('a', { compatibility, label }), { fonts, width: 100 }).lines[0]).toMatchObject({ height: 12 });
    expect(layoutParagraph(para('a', { compatibility: { lineHeight: 'cells' }, label }), { fonts, width: 100 }).lines[0]).toMatchObject({ height: 10 });
    expect(layoutParagraph(para('a', { label }), { fonts, width: 100 }).lines[0]).toMatchObject({ height: 34 });
  });
  test('on slides the size of a line break counts only where nothing else is in the line', () => {
    const high = (lineHeight: 'slides' | 'cells', ...texts: readonly (readonly [string, number])[]) => layoutParagraph(
      { ...para('', { compatibility: { lineHeight } }), inlines: texts.map(([text, size]) => ({ text, style: { ...style, size } })) }, { fonts, width: 100 },
    ).lines.map(({ height }) => height);
    expect(high('slides', ['a', 10], ['\v', 30], ['b', 10])).toEqual([12, 12]);
    expect(high('cells', ['a', 10], ['\v', 30], ['b', 10])).toEqual([30, 10]);
    expect(high('slides', ['a\v', 10], ['\v', 30], ['b', 10])).toEqual([12, 36, 12]);
  });

  test('nor do several fonts in it make it higher, though they divide it differently', () => { // as in 214550.pptx
    const shares = { ...fonts, metrics: (font: Parameters<typeof fonts.metrics>[0]) => ({ ...fonts.metrics(font), ascent: font.family === 'Low' ? 6 : 9, descent: font.family === 'Low' ? 4 : 1 }) };
    const inlines = ['High', 'Low'].map((latin) => ({ text: 'a', style: { ...style, font: { latin } } })), high = (lineHeight: 'slides' | 'cells') =>
      layoutParagraph({ ...para('', { compatibility: { lineHeight } }), inlines }, { fonts: shares, width: 100 }).height;
    expect([high('slides'), high('cells')]).toEqual([12, 13]);
  });
  test('superscript and subscript make no line of a slide higher', () => {
    const inlines = [{ text: 'a', style }, { text: '2', style: { ...style, shift: { raise: -2.5, scale: 0.7 } } }, { text: '3', style: { ...style, shift: { raise: 3, scale: 0.7 } } }];
    const [line] = layoutParagraph({ ...para('', { compatibility: { lineHeight: 'slides' } }), inlines }, { fonts, width: 100 }).lines;
    expect(line!.height).toBeCloseTo(12);
    expect(line!.fragments.map(({ baseline }) => baseline - line!.baseline)).toEqual([0, 2.5, -3]);
  });
});

describe('between scripts', () => {
  test('there is room between East Asian letters and Latin ones or digits', () => {
    const props = { autoSpaceLatin: true, autoSpaceNumbers: true };
    expect(places(layout('日ab1日', 200, props))).toEqual([['日', 0], ['ab1', 12], ['日', 29]]);
    expect(places(layout('日1', 200, { autoSpaceLatin: true }))).toEqual([['日', 0], ['1', 10]]);
    expect(places(layout('日 a、b', 200, props))).toEqual([['日', 0], [' a', 10], ['、', 20], ['b', 30]]);
  });
  test('in Word a quarter of the size of what stands before, in Writer a fifth of that of the East Asian letters', () => {
    const at = (gapOfLettersBefore: boolean) => places(layout([{ text: '日', style: { ...style, size: 20 } }, { text: 'a', style }, { text: '日', style: { ...style, size: 20 } }], 200,
      { autoSpaceLatin: true, compatibility: { gapOfLettersBefore } })).map(([, x]) => x);
    expect([at(true), at(false)]).toEqual([[0, 25, 32.5], [0, 24, 33]]);
  });
  test('and Hangul, where that is not switched off', () => {
    const at = (text: string, gapBesideHangul?: boolean) => places(layout(text, 200, { autoSpaceLatin: true, autoSpaceNumbers: true,
      compatibility: { ...(gapBesideHangul !== undefined && { gapBesideHangul }) } })).at(-1)![1];
    expect([at('한a'), at('한a', false), at('1한', false), at('日a', false)]).toEqual([12, 10, 5, 12]);
  });
  test('spaces beside one another or letters of East Asia, where a line begins and after tabs, are half as wide as such letters or as wide as letters are on average', () => { // asked of Word 2021
    const narrow: Fonts = { ...fonts, width: (text, font, options) => fonts.width(text, font, options) - 3 * (text.match(/ /g)?.length ?? 0) };
    const width = (text: string, balanceSpaces?: 'half' | 'average') => layoutParagraph(para(text, { ...(balanceSpaces && { compatibility: { balanceSpaces } }) }),
      { fonts: { ...narrow, averageWidth: ({ size }) => size * 0.4 }, width: 200 }).lines.at(-1)!.width;
    expect(['日 日', '日   a', 'a  b', 'ab 日', 'a b', ' a', 'a\v b', 'a\u00a0b', 'a\u00a0 b'].map((text) => [width(text), width(text, 'half'), width(text, 'average')]))
      .toEqual([[22, 25, 24], [21, 30, 27], [14, 20, 18], [22, 25, 24], [12, 12, 12], [7, 10, 9], [7, 10, 9], [15, 15, 15], [17, 20, 18]]);
  });
  test('also beside pictures and numbers of notes, but not beside fields and bookmarks', () => { // asked of Word 2021
    const embed = { type: 'any' }, gained = (...between: LayoutInline[]): number => {
      const end = (balanceSpaces?: 'half') => layoutParagraph(para([{ text: 'a ', style }, ...between, { text: ' b', style }], balanceSpaces && { compatibility: { balanceSpaces } }),
        { fonts: { ...fonts, width: (text, font, options) => fonts.width(text, font, options) - 3 * (text.match(/ /g)?.length ?? 0) }, width: 200 }).lines[0]!.width;
      return end('half') - end();
    };
    expect([gained({ embed, style, width: 20, ascent: 5, descent: 0 }), gained({ embed, style, shows: '1' }), gained({ embed, style, shows: '1', isText: true })]).toEqual([6, 6, 0]);
    expect([gained({ embed, style }), gained({ text: 'x', style, hidden: true }), gained({ embed, style }, { text: 'x', style }, { embed, style })]).toEqual([6, 6, 0]); // two beside each other, or none
  });
  test('but not where a line is broken', () => {
    const result = layout('日日ab', 22, { autoSpaceLatin: true });
    expect(texts(result)).toEqual(['日日', 'ab']);
    expect(result.lines[1]!.fragments[0]!.x).toBe(0);
  });
});

test('the space after a right-to-left word takes room at the end of a line that runs left to right, as in Word', () => {
  const text = 'ab \u05d0\u05d1\u05d2 \u05d0\u05d1\u05d2 \u05d0\u05d1\u05d2', fits = (width: number, more = {}) => layout(text, width, more).lines[0]!.fragments.map((one) => one.text).join('');
  const lengths = [56, 54].map((width) => [fits(width), fits(width, { compatibility: { breaks: 'unicode' } }), fits(width, { rtl: true })].map((one) => one.trim().length));
  expect(lengths).toEqual([[10, 10, 10], [6, 10, 10]]);
});

test('spaces in a run that is not marked as right to left stay with its English words, as in Word', () => {
  const inlines = [{ text: 'ab ', style }, { text: '\u05d0\u05d1 ', style: { ...style, rtl: true } }, { text: '\u05d2', style: { ...style, rtl: true } }];
  const shown = (wordBlanks: boolean) => layout(inlines, 100, { rtl: true, compatibility: { wordBlanks } }).lines[0]!.fragments.map(({ text, x }) => [text, x]);
  expect(shown(false)).toEqual([['\u05d2', 65], ['\u05d0\u05d1 ', 70], [' ', 85], ['ab', 90]]);
  expect(shown(true)).toEqual([['\u05d2', 65], ['\u05d0\u05d1 ', 70], ['ab ', 85]]);
});

test('small capitals are of the size the style says, and all blanks too then', () => {
  const sizes = (smallCapitals?: number) => layout([{ text: 'Ab cD e', style: { ...style, caps: 'small', ...(smallCapitals && { smallCapitals }) } }], 200)
    .lines[0]!.fragments.map(({ text, font }) => [text, font!.size]);
  expect(sizes()).toEqual([['A', 10], ['B', 8], [' ', 10], ['C', 8], ['D ', 10], ['E', 8]]);
  expect(sizes(0.7)).toEqual([['A', 10], ['B C', 7], ['D', 10], [' E', 7]]); // Word 2021: after capitals and digits as well
});

test('justified lines have room between letters of East Asia, or in spaces only', () => {
  const ends = (stretchesEastAsian: boolean) => edges(layout('日日日日 日日日日日日日', 48, { align: 'justify', compatibility: { stretchesEastAsian } })).map(([, end]) => end);
  expect([ends(true), ends(false)]).toEqual([[48, 48, 30], [40, 40, 30]]);
});

test('punctuation does not hang where a line may begin with it, as in text of no language in Word', () => {
  const lines = (languageEastAsian?: string) => texts(layout([{ text: '日日。日', style: { ...style, ...(languageEastAsian && { languageEastAsian }) } }], 20,
    { hangingPunctuation: true, lineBreakRules: { byLanguage: true } }));
  expect([lines(), lines('ja-JP')]).toEqual([['日日', '。日'], ['日日。', '日']]);
});

test('punctuation hangs in the margin after letters of East Asia only', () => {
  const lines = (...parts: string[]) => texts(layout(parts.map((text) => ({ text, style })), 20, { hangingPunctuation: true }));
  expect(lines('日日。日')).toEqual(['日日。', '日']);
  expect(lines('日日。 日')).toEqual(['日日。', '日']);
  expect(lines('日日。」日')).toEqual(['日', '日。', '」日']);
  expect(lines('日日。。')).toEqual(['日', '日。。']);
  // the others are spread up to the margin
  expect(places(layout('日日。日', 24, { hangingPunctuation: true, align: 'justify' })).at(-1)).toEqual(['。', 24]);
  expect(lines('a', ' abc', '. b')).not.toContain('a abc.');
});

describe('letters of several sizes', () => {
  const mixed = [{ text: 'a', style }, { text: 'B', style: { ...style, size: 20 } }];
  const baselines = (verticalAlign: LayoutParagraph['verticalAlign']) =>
    layout(mixed, 100, { verticalAlign }).lines[0]!.fragments.map(({ baseline }) => baseline);
  test('stand on the baseline, or are in line at the top, the middle or the bottom', () => {
    expect(baselines('baseline')).toEqual([16, 16]);
    expect(baselines('top')).toEqual([8, 16]);
    expect(baselines('bottom')).toEqual([18, 16]);
    expect(baselines('center')).toEqual([13, 16]);
  });
});

describe('labels', () => {
  const label = { text: '1.', style };
  test('text after a label starts at the indent', () => {
    const result = layout('one two three', 60, { indentStart: 20, indentFirst: -20, label });
    expect(places(result)).toEqual([['1.', 0], ['one two', 20]]);
    expect(places(result, 1)).toEqual([['three', 20]]);
  });
  test('a wide label pushes the text to the next stop', () => {
    expect(places(layout('a', 200,
      { indentStart: 20, indentFirst: -20, defaultTabSize: 36, label: { text: '10.10.', style } }))).toEqual([['10.10.', 0],
      ['a', 36]]);
  });
  test('a label may have a room of its own, which the text is behind', () => { // asked Word 2021 with 360 numbers that have w:legacy
    const of = (width: number, distance: number, more: Partial<LayoutParagraph> = {}, align?: 'center' | 'end'): unknown =>
      places(layout('a', 200, { ...more, label: { text: '1.', style, room: { width, distance }, ...(align && { align }) } })).filter(([text]) => text).map(([, x]) => x);
    expect([of(36, 0), of(0, 0), of(36, 30), of(18, 0, { indentStart: 50, indentFirst: -50 })]).toEqual([[0, 36], [0, 10], [0, 40], [0, 50]]);
    expect([of(36, 0, {}, 'end'), of(36, 10, {}, 'end'), of(36, 0, {}, 'center'), of(18, 6, {}, 'center')]).toEqual([[26, 36], [16, 36], [13, 36], [2, 18]]);
  });
  test('the indent may be no tab stop, or none after a label that a regular one comes before', () => { // asked of Word 2021 with 11 indents
    const starts = (hangingStop?: 'late' | 'never') => [[54, -36], [54, -18], [15, -15]].map(([indentStart, indentFirst]) =>
      places(layout('a', 200, { indentStart, indentFirst, label, compatibility: { ...(hangingStop && { hangingStop }) } }))[1]![1]);
    expect([starts(), starts('late'), starts('never')]).toEqual([[54, 54, 15], [36, 54, 15], [36, 72, 36]]);
    const tabbed = (hangingStop: 'late' | 'never') => places(layout('a\tb', 200, { indentStart: 54, indentFirst: -36, compatibility: { hangingStop } }))[1]![1];
    expect([tabbed('late'), tabbed('never')]).toEqual([54, 36]);
  });
  test('text may follow a wide label at a distance, whatever tab stops there are', () => {
    const start = (text: string) => places(layout('a', 200, { indentStart: 20, indentFirst: -20, label: { text, style, distance: 7 } }))[1]![1];
    expect([start('1.'), start('10.10.')]).toEqual([20, 37]);
  });
  test('labels end or are centered where they are asked to', () => {
    const at = (align: 'center' | 'end', lineHeight: 'word' | 'writer') =>
      places(layout('a', 200, { indentStart: 20, label: { ...label, align, follow: 'space' }, compatibility: { lineHeight } }));
    expect(at('end', 'word')).toEqual([['1.', 5], ['a', 20]]);
    expect(at('center', 'word')).toEqual([['1.', 12.5], ['a', 27.5]]);
    expect(at('end', 'writer')).toEqual([['1.', 10], ['a', 25]]);
  });
  test('Word leaves an Arial space after a label, including one with no digits', () => {
    const type: Fonts = { ...fonts, width: (text, font, options) =>
      text === ' ' && font.family === 'Arial' ? 3 : fonts.width(text, font, options) };
    const start = (text: string, lineHeight: 'word' | 'writer') => places(layoutParagraph(
      para('a', { label: { text, style, follow: 'space' }, compatibility: { lineHeight } }), { fonts: type, width: 100 })).at(-1)![1];
    expect([start('1.', 'word'), start('', 'word'), start('1.', 'writer'), start('', 'writer')]).toEqual([13, 3, 15, 0]);
  });
  test('a label goes with its text when that is centered or at the end', () => {
    const label = { text: '1.', style },
      at = (align: 'center' | 'right') => places(layout('ab', 200, { indentStart: 20, indentFirst: -20, align, label }));
    expect(at('center')).toEqual([['1.', 85], ['ab', 105]]);
    expect(at('right')).toEqual([['1.', 170], ['ab', 190]]);
  });
  test('a label counts nothing in the text',
    () => expect(layout('ab', 200, { label }).lines[0]).toMatchObject({ start: 0, end: 2 }));
  test('symbols of a font that is missing', () => {
    const missing = { ...fonts, resolve: () => 'Other' };
    const result = layoutParagraph(para('a', { label: { text: '\uf0a7', style: { ...style, font: { latin: 'Wingdings' } } } }),
      { fonts: missing, width: 100 });
    expect(result.lines[0]!.fragments[0]!.text).toBe('▪');
  });
  test('a symbol font beside others is for its own signs only', () => {
    const missing = { ...fonts, resolve: () => 'Other' };
    const text = layoutParagraph(para([{ text: '\uf0de Jo', style: { ...style, font: { latin: 'Arial', symbol: 'Symbol' } } }]), { fonts: missing, width: 200 });
    expect(text.lines[0]!.fragments.map((fragment) => fragment.text).join('')).toBe('⇒ Jo');
    expect(text.lines[0]!.fragments.map(({ font }) => font?.family)).toEqual(['Symbol', 'Arial']);
  });
});

describe('spaces at the end', () => {
  test('may count for the last line', () => {
    expect(edges(layout('ab  ', 100, { align: 'end' }))).toEqual([[90, 100]]);
    expect(places(layout('ab  ', 100, { align: 'end', compatibility: { trailingSpaces: 'count' } }))).toEqual([['ab', 80]]);
  });
});

describe('an object in several pieces', () => {
  const piece = (width: number, rest = {}) => ({ width, ascent: 8, descent: 2, ...rest });
  const formula = (pieces: ReturnType<typeof piece>[], rest = {}): LayoutInline =>
    ({ embed, style, width: 0, ascent: 8, descent: 2, pieces, ...rest });
  const widths = ({ lines }: ParagraphLayout) => lines.map(({ fragments }) => fragments.map(({ width }) => width));

  test('is broken between them, in parts of the one place it has', () => {
    const result = layout([{ text: 'ab ', style }, formula([piece(20), piece(30, { gap: 2 }), piece(40, { gap: 2 })]), { text: ' c', style }], 70);
    expect(result.lines.map(({ start, end }) => [start, end])).toEqual([[0, 3 + 2 / 3], [3 + 2 / 3, 6]]);
    expect(result.lines[0]!.fragments.map(({ x }) => x)).toEqual([0, 15, 37]);
    expect(result.lines[1]!.fragments[0]).toMatchObject({ x: 0, width: 40 });
    expect(layoutParagraph(result.paragraph, { fonts, width: 70, from: 3 + 2 / 3 }).lines[0]!.fragments[0]!.width).toBe(40);
  });
  test('and where they say so', () => {
    const result = layout([formula([piece(20, { breaks: true }), piece(30)])]);
    expect(widths(result)).toEqual([[20], [30]]);
    expect(result.lines[0]!.ends).toBe('line');
  });
  test('goes its own way in text of the other direction', () => {
    const xs = (rest: object, rtl: boolean) =>
      layout([formula([piece(20), piece(30, { gap: 2 })], rest)], 100, { rtl }).lines[0]!.fragments.map(({ width, x }) => [width, x]);
    expect(xs({}, true)).toEqual([[20, 48], [30, 70]]);
    expect(xs({ rtl: true }, false)).toEqual([[30, 0], [20, 32]]);
  });
});

describe('height', () => {
  const spaced = (lineSpacing: LayoutParagraph['lineSpacing'], gap = 0) => {
    const { height, baseline } = layoutParagraph(para('a', { lineSpacing }), { fonts: fixedFonts(gap), width: 100 }).lines[0]!;
    return { height, baseline };
  };
  test('the largest font of the line decides', () => {
    const { lines } = layout([{ text: 'a', style }, { text: 'b', style: { ...style, size: 20 } }]);
    expect(lines[0]).toMatchObject({ height: 20, baseline: 16 });
    expect(lines[0]!.fragments.map(({ y, height }) => [y, height])).toEqual([[8, 10], [0, 20]]);
  });
  test('a large bullet makes its line higher in Word and Writer only', () => {
    const label = { text: '•', style: { ...style, size: 40 } };
    const high = (lineHeight: 'word' | 'writer' | 'slides' | 'cells') => layout('a', 100, { label, compatibility: { lineHeight } }).height;
    expect([high('word'), high('writer'), high('cells')]).toEqual([34, 40, 10]); // in Word only above the baseline
  });
  test('fonts of East Asia have more room, but not in Writer', () => {
    const wide = { ...fonts, metrics: () => ({ ...fonts.metrics({ family: '', size: 10 }), wordGap: 3 }) };
    const high = (lineHeight?: 'writer') => layoutParagraph(para('a', { compatibility: { ...(lineHeight && { lineHeight }) } }),
      { fonts: wide, width: 100 }).height;
    expect([high(), high('writer')]).toEqual([13, 10]);
  });
  test('exact, at least, multiple', () => {
    expect(spaced({ exactly: 20 })).toEqual({ height: 20, baseline: 16 });
    expect(spaced({ atLeast: 15 })).toEqual({ height: 15, baseline: 13 });
    expect(spaced({ atLeast: 5 })).toEqual({ height: 10, baseline: 8 });
    expect(spaced({ multiple: 1.5 })).toEqual({ height: 15, baseline: 8 });
  });
  test('multiples of less than one may leave the first line as it is', () => {
    const high = (fullFirstLine: boolean) => layout('aaa bbb', 20, { lineSpacing: { multiple: 0.5 }, compatibility: { fullFirstLine } }).lines.map(({ height, baseline }) => [height, baseline]);
    expect([high(false), high(true)]).toEqual([[[5, 4], [5, 4]], [[10, 8], [5, 4]]]);
  });
  test('multiples do not enlarge objects, only what the text needs', () => {
    const result = layout([{ embed, style, width: 30, ascent: 40, descent: 0 }], 100, { lineSpacing: { multiple: 1.5 } });
    expect(result.lines[0]!.height).toBe(40 + 5);
  });
  test('superscript is smaller and higher', () => {
    const [, raised] = layout([{ text: 'a', style },
      { text: 'b', style: { ...style, shift: { raise: 4, scale: 0.5 } } }]).lines[0]!.fragments;
    expect(raised).toMatchObject({ baseline: 4, width: 2.5, font: { size: 5 } });
  });
  test('superscript does not make the line higher if it is to stay within it', () => {
    const line = (withinLine: boolean) => layout([{ text: 'a', style },
      { text: 'b', style: { ...style, shift: { raise: 6, scale: 0.5, withinLine } } }]).lines[0]!;
    expect([false, true].map((within) => [line(within).height, line(within).fragments[1]!.baseline])).toEqual([[12, 4], [10, 4]]);
  });
});

describe('what is shown', () => {
  test('all capitals, letter for letter',
    () => expect(texts(layout([{ text: 'Straße', style: { ...style, caps: 'all' } }]))).toEqual(['STRAßE']));
  test('small capitals are small where there were small letters', () => {
    const { fragments } = layout([{ text: 'Ab', style: { ...style, caps: 'small' } }]).lines[0]!;
    expect(fragments.map(({ text, font }) => [text, font!.size])).toEqual([['A', 10], ['B', 8]]);
  });
  test('letter spacing and width', () => {
    expect(layout([{ text: 'abc', style: { ...style, spacing: 1, scale: 2 } }]).lines[0]!.width).toBe(33);
  });
  test('each script in its font', () => {
    const { fragments } = layout([{ text: 'a中א',
      style: { ...style, font: { latin: 'L', eastAsian: 'E', complex: 'C' } } }]).lines[0]!;
    expect(fragments.map(({ text, font }) => text! + font!.family)).toEqual(['aL', '中E', 'אC']);
  });
});

test('in documents of LibreOffice, what stands in complex text is in its font too', () => { // tdf172169_linespacingBidi.odt
  const mixed = { ...style, font: { latin: 'L', eastAsian: 'E', complex: 'C' }, sizeComplex: 20 };
  const parts = (text: string, breaks: 'word' | 'unicode', rtl = false) => layout([{ text, style: mixed }], 1000, { rtl, compatibility: { breaks } }).lines[0]!.fragments
    .toSorted((a, b) => a.start - b.start).map((one) => [one.text, one.font!.family]);
  expect(parts('אב, 12 ab', 'word', true)).toEqual([['אב', 'C'], [', ', 'L'], ['12', 'L'], [' ', 'L'], ['ab', 'L']]);
  expect(parts('אב, 12 ab', 'unicode', true)).toEqual([['אב, ', 'C'], ['12', 'C'], [' ', 'C'], ['ab', 'L']]);
  expect(parts('ไทย ไทย – ab', 'unicode')).toEqual([['ไทย ไทย – ', 'C'], ['ab', 'L']]);
  expect(parts('– ไทย, ab', 'unicode')).toEqual([['– ไทย', 'C'], [', ab', 'L']]);
  expect(parts('“日 本” a “b', 'unicode')).toEqual([['“日 本” ', 'E'], ['a “b', 'L']]);               // tdf137894.odt
});

describe('hyphenation', () => {
  const hyphenate = (word: string) => Array.from({ length: Math.max(0, word.length - 3) }, (_, i) => i + 2);
  test('leaves as many letters on both sides as are asked for, and short words whole', () => {
    const at = (hyphenation: LayoutParagraph['hyphenation']) => texts(layout('one wonderful', 45, { hyphenate, hyphenation }));
    expect([at({ after: 5 }), at({ after: 6 }), at({ before: 5 }), at({ word: 9 }), at({ word: 10 })]).toEqual([
      ['one wond-', 'erful'], ['one won-', 'derful'], ['one', 'wonderful'], ['one wond-', 'erful'], ['one', 'wonderful']]);
  });
  test('leaves the last word of the paragraph whole if that is asked for', () => {
    const at = (text: string) => texts(layout(text, 50, { hyphenate, hyphenation: { lastWord: false } }));
    expect([at('one wonderful!'), at('one wonderful a')]).toEqual([['one', 'wonderful!'], ['one wonde-', 'rful a']]);
  });
  test('breaks a word where the dictionary allows', () => {
    expect(texts(layout('one wonderful', 45, { hyphenate }))).toEqual(['one wond-', 'erful']);
  });
  test('short words too: Word has БЫ-ЛО', () => {
    expect(texts(layout('one было', 35, { hyphenate: (word) => (word === 'было' ? [2] : []) }))).toEqual(['one бы-', 'ло']);
  });
  test('leaves it whole if little stays empty', () => {
    const at = (zone: number) => texts(layout('one wonderful', 45, { hyphenate, hyphenation: { zone } }));
    expect(at(30)).toEqual(['one wond-', 'erful']);                 // 'one' ends 30 before the end
    expect(at(31)).toEqual(['one', 'wonderful']);
    expect(texts(layout('wonderful', 30, { hyphenate, hyphenation: { zone: 100 } }))).toEqual(['wonde-', 'rful']);
  });
  test('in shapes of LibreOffice where the letter after the hyphen would fit too, whether the hyphen does or not', () => {
    const wide: Fonts = { ...fonts, width: (text, font) => fonts.width(text, font) + 5 * (text.split('m').length - 1) };
    const at = (word: string, width: number, room: 'hyphen' | 'letter') =>
      texts(layoutParagraph(para(word, { hyphenate: () => [2], hyphenation: { room } }), { fonts: wide, width }))[0];
    expect([at('x abmno', 25, 'hyphen'), at('x abmno', 25, 'letter'), at('x abmno', 30, 'letter')]).toEqual(['x ab-', 'x', 'x ab-']);
  });
  test('breaks at most so many in a row', () => {
    const hyphens = (consecutive: number) => texts(layout('abcdefgh '.repeat(8), 60, { hyphenate, hyphenation: { consecutive } }))
      .map((line) => (line.endsWith('-') ? '-' : '.')).join('');
    expect(hyphens(0)).toContain('---');
    expect(hyphens(2)).toContain('--');
    expect(hyphens(2)).not.toContain('---');
    expect(hyphens(1)).toContain('-');
    expect(hyphens(1)).not.toContain('--');
  });
});

describe('from right to left', () => {
  test('words of the other direction are turned', () => {
    expect(places(layout('ab אבג cd'))).toEqual([['ab', 0], ['אבג', 15], [' cd', 30]]);
  });
  test('a paragraph from right to left starts at the right', () => {
    const result = layout('אב ab', 100, { rtl: true, indentStart: 10 });
    expect(places(result)).toEqual([['ab', 65], ['אב', 80]]);
    expect(edges(result)).toEqual([[65, 90]]);
  });
  test('its tabs are measured from the right', () => {
    expect(places(layout('א\tב', 100, { rtl: true, tabs: [{ at: 40 }] }))).toEqual([['ב', 55], ['א', 95]]);
  });
  test('spaces at the end hang to the left', () => {
    expect(edges(layout('אב גד הו', 30, { rtl: true }))).toEqual([[5, 30], [20, 30]]);
  });
  test('letters of one word join though it is in several runs', () => {
    const drawn = (...runs: string[]) => layout(runs.map((text) => ({ text, style: { ...style } })), 200, { rtl: true }).lines[0]!.fragments.map(({ drawn, text }) => drawn ?? text).reverse();
    expect(drawn('ال', 'ملا', 'حة')).toEqual(['ال\u200d', '\u200dملا', 'حة']);         // an alef does not go on
    expect(drawn('ال\u064e', '\u0651م')).toEqual(['ال\u064e\u200d', '\u200d\u0651م']);
    expect(drawn('של', 'ום')).toEqual(['של', 'ום']);
    const joined = layout([{ text: 'ال', style }, { text: 'ملا', style: { ...style } }], 200, { rtl: true });
    expect([0, 1, 2, 3, 4].map((offset) => caretAt(joined, offset, fonts).x)).toEqual([200, 195, 190, 185, 180]);
  });
  test('in a run marked so, signs run that way too, but for those within a number', () => {
    // as it is seen from left to right
    const seen = (text: string): string => layout([{ text, style: { ...style, rtl: true } }], 400, { rtl: true }).lines[0]!.fragments
      .toSorted((a, b) => a.x - b.x).map(({ text = '', rtl }) => (rtl ? [...text].reverse().join('') : text)).join('');
    expect(['first second', 'א 102.3 ב', '9/4/2014', '09-7425733', '1$ = 25%', '+6'].map(seen)).toEqual(
      ['second first', 'ב 102.3 א', '9/4/2014', '09-7425733', '25% = 1$', '6+']);
    expect(seen('ا 112-117,5')).toBe('117,5-112 ا');            // not in Arabic
  });
});

describe('a tab stop beyond the margin', () => {
  const at = (compatibility: LayoutParagraph['compatibility']) =>
    texts(layout('ab\tcd ef', 50, { tabs: [{ at: 70 }], compatibility }));
  test('takes a line of its own', () => expect(at({})).toEqual(['ab', '', 'cd ef']));
  test('but counts in documents of Word 2010 and before', () => expect(at({ tabsPastMargin: true })).toEqual(['abcd ef']));
});

describe('East Asian punctuation', () => {
  const eastAsian = (text: string, width = 100, extra: Partial<LayoutParagraph> = {}) =>
    layout(text, width, { compressPunctuation: true, ...extra });
  const ends = (text: string, width: number, extra?: Partial<LayoutParagraph>) => eastAsian(text, width, extra).lines.map(({ end }) => end);
  test('gives up some of its empty half if a letter more fits for it', () => {
    expect(ends('日，本「日」本本本', 75)).toEqual([8, 9]);                    // five too long: each of three gives a third
    const [line] = eastAsian('日，本「日」本本本', 75).lines;
    expect(line!.width).toBeCloseTo(75);
    expect(line!.fragments.map(({ x }) => Math.round(x * 100) / 100)).toEqual([0, 18.33, 26.67, 55]);
    expect(ends('日，本「日」本本本', 75, { compressPunctuation: false })).toEqual([7, 9]);
  });
  test('keeps it if the line is not too long, also beside other punctuation', () => {
    expect(eastAsian('「日」、「本」').lines[0]!.width).toBe(70);
  });
  test('a distributed line can leave half the last mark in the margin, except at the end of a paragraph', () => {
    for (const mark of ['。', '」']) {
      const result = eastAsian(`日本日本${mark}日本${mark}`, 47, { align: 'distribute' });
      expect(texts(result)).toEqual([`日本日本${mark}`, `日本${mark}`]);
      expect(places(result).at(-1)).toEqual([mark, 42]);
      expect(places(result, 1).at(-1)).toEqual([mark, 37]);
    }
    const mixed = eastAsian('abc 日本。日本', 47, { align: 'distribute', compatibility: { stretchesEastAsian: false } });
    expect(places(mixed).at(-1)).toEqual(['日本。', 22]);
  });
  test('not if the line would be much too long, or has too little to give', () => {
    expect(ends('日，本「日」本本本', 72)).toEqual([7, 9]);                    // eight too long, and two would stay empty
    expect(ends('日本本本，日本本本', 74, { hangingPunctuation: false })).toEqual([7, 9]);  // six too long, one gives five
  });
});

test('spaces give way for one more word, in documents of Word 2010 and before', () => { // asked of Word 2021 with twelve fonts
  type Balance = NonNullable<LayoutParagraph['compatibility']>['balanceSpaces'];
  const uneven: Fonts = { ...fonts, width: (text, ...rest) => fonts.width(text, ...rest) + (text === 'W' ? 1 : 0), averageWidth: () => 8 };
  const line = (width: number, used = uneven, balanceSpaces?: Balance, text = 'aaaa bbbb cccc dddd eeee ffff', spacesGiveWay = true) =>
    layoutParagraph(para(text, { compatibility: { spacesGiveWay, ...(balanceSpaces && { balanceSpaces }) } }), { fonts: used, width }).lines[0]!;
  // The first five words need 120. Four spaces of 5 are to stay 4 wide, half of 8, or 2.5, a quarter of 10; or, where all letters are as wide, half of 5.
  const least = (used: Fonts, balance?: Balance): number | undefined => Array.from({ length: 50 }, (_, i) => 100 + i / 2).find((width) => line(width, used, balance).end === 25);
  expect(([undefined, 'half', 'average'] as const).map((balance) => [least(uneven, balance), least(fonts, balance)])).toEqual([[116, 110], [110, 110], [120, 110]]);
  expect(line(110, fonts, undefined, undefined, false).end).toBe(20);
  expect([line(110, fonts).width, line(110, fonts).fragments[0]!.wordSpacing]).toEqual([110, -2.5]);
  expect([78.5, 78].map((width) => line(width, fonts, undefined, 'aa aa\tbbbb cccc').end)).toEqual([15, 11]); // needs 81; only spaces after the last tab give way
});

describe('justified lines that squeeze their spaces', () => {
  const words = (width: number, text = 'aaaa bbbb cccc dddd eeee ffff', extra: Partial<LayoutParagraph> = {}) =>
    layout(text, width, { align: 'justify', compatibility: { shrinkSpaces: true }, ...extra });
  test('take in a word that almost fits', () => {            // it needs 120
    const [line] = words(115).lines;
    expect(line!.end).toBe(25);
    expect(line!.width).toBeCloseTo(115);
    expect(line!.fragments[0]).toMatchObject({ wordSpacing: -1.25 });
  });
  test('also one of several styles', () => {
    const [line] = layout([{ text: 'aaaa bbbb cccc dddd ee', style }, { text: 'ee, ffff', style: { ...style, bold: true } }], 120,
      { align: 'justify', compatibility: { shrinkSpaces: true } }).lines;
    expect(line!.end).toBe(26);
    expect(line!.width).toBeCloseTo(120);
  });
  test('not if it is too much for them', () => expect(words(114).lines[0]!.end).toBe(20));
  test('nor if the line needs little to be full without it',
    () => expect(words(125.5, 'aaaa bbbb cccc dddd eeee f gggg').lines[0]!.end).toBe(25));
  test('the last line too, which is not justified otherwise', () => {
    const [line, ...others] = words(115, 'aaaa bbbb cccc dddd eeee').lines;
    expect([line!.end, others.length, line!.fragments[0]!.wordSpacing]).toEqual([24, 0, -1.25]);
    expect(words(115, 'aaaa bbbb cccc dddd eeee f').lines[1]!.fragments[0]!.wordSpacing).toBeUndefined();
  });
  test('take in more of a word that is divided', () => {   // which need 115 and 125 with the hyphen, and 130
    const hyphenate = (word: string) => (word === 'eeeeee' ? [2, 4] : []), text = 'aaaa bbbb cccc dddd eeeeee ffff';
    const line = (width: number, more: Partial<LayoutParagraph> = {}, shown = text) => texts(words(width, shown, { hyphenate, ...more }))[0];
    expect([line(114), line(121), line(122)]).toEqual(['aaaa bbbb cccc dddd', 'aaaa bbbb cccc dddd ee-', 'aaaa bbbb cccc dddd eeee-']);
    expect(line(122, { align: 'distribute' })).toBe('aaaa bbbb cccc dddd ee-');
    // at optional hyphens also the first part
    expect(line(111, { hyphenate: undefined }, text.replace('eeeeee', 'ee\u00adeeee'))).toBe('aaaa bbbb cccc dddd ee\u00ad-');
  });
  test('distributed lines squeeze them less, for their letters move apart too', () => {
    const line = (width: number, align: LayoutParagraph['align']) => texts(words(width, 'aaaaaaaa bbbbbbbb f gggg', { align }))[0];
    expect([line(92.6, 'justify'), line(92.6, 'distribute'), line(93.5, 'distribute')]).toEqual(['aaaaaaaa bbbbbbbb f', 'aaaaaaaa bbbbbbbb', 'aaaaaaaa bbbbbbbb f']);
    expect(words(93.5, 'aaaaaaaa bbbbbbbb f gggg', { align: 'distribute' }).lines[0]!.fragments[0]).toMatchObject({ wordSpacing: -0.75 });
  });
  test('medium and high kashida leave more room between words', () => {
    const line = (align: LayoutParagraph['align']) => texts(words(100, 'aaaa bbb cccc dddd eeee ffff', { align }))[0];
    expect([line('justify'), line('justifyMedium'), line('justifyHigh')]).toEqual(['aaaa bbb cccc dddd', 'aaaa bbb cccc dddd', 'aaaa bbb cccc']);
  });
  test('as in WordPerfect, for all that is no more than 3.75 % too long', () => { // asked of Word 2021
    const line = (width: number, align?: LayoutParagraph['align']) => words(width, undefined, { compatibility: { shrinkSpaces: 'wordPerfect' }, ...(align && { align }) }).lines[0]!;
    expect([line(115.5).end, line(115.4).end, line(115.5, 'start').end]).toEqual([25, 20, 20]); // it needs 120
    expect(line(115.5).width).toBeCloseTo(115.5);
  });
  test('nor in a line that is aligned otherwise', () => {
    expect(words(115, undefined, { align: 'start' }).lines[0]!.end).toBe(20);
    expect(words(115, undefined, { compatibility: {} }).lines[0]!.end).toBe(20);
  });
});

describe('found by trying at random (layout.fuzz.test.ts)', () => {
  const beside = (top: number) =>
    (top < 20 ? { spans: [{ x: 0, width: 40 }, { x: 60, width: 40 }] } : { spans: [{ x: 0, width: 100 }] });
  test('what does not wrap takes no notice of what floats', () => {
    const paragraph = para('one two', { wrap: false, rtl: true, align: 'justify' });
    const [free, line] = [undefined,
      beside].map((region) => layoutParagraph(paragraph, { fonts, width: 100, ...(region && { region }) }).lines[0]!);
    expect(line!.fragments).toEqual(free!.fragments);
  });
  test('a last letter wider than the line is the end of the paragraph', () => {
    const region = () => ({ spans: [{ x: 0, width: 2 }] });
    expect(layoutParagraph(para('ab'), { fonts, width: 2, region }).lines.map(({ start, end }) => [start, end])).toEqual([[0, 1],
      [1, 2]]);
  });
  test('an accent stays with its small capital', () => {
    const { fragments } = layout([{ text: 'e\u0301', style: { ...style, caps: 'small' } }]).lines[0]!;
    expect(fragments).toMatchObject([{ text: 'E\u0301', start: 0, end: 2, font: { size: 8 } }]);
  });
  describe('text that fills a width, as in Word', () => {
    const fitted = (width: number, id?: string) => ({ ...style, fit: { width, ...(id !== undefined && { id }) } });
    const xs = (inlines: readonly LayoutInline[], width = 200) => layout(inlines, width).lines.map(({ fragments }) =>
      fragments.map(({ text, x, width: wide }) => [text, x, wide]));
    test('wider: room between its letters, none after the last', () => expect(xs([{ text: 'a ', style }, { text: 'b cd', style: fitted(50) },
      { text: ' e', style }])).toEqual([[['a ', 0, 10], ['b c', 10, 45], ['d', 55, 5], [' e', 60, 10]]]));
    test('narrower: narrower letters', () => {
      const [line] = layout([{ text: 'a ', style }, { text: 'b cd', style: fitted(10) }, { text: ' e', style }]).lines;
      expect(line!.width).toBe(30);
      expect(line!.fragments[1]!.style.scale).toBe(0.5);
    });
    test('runs of one id fill it together', () => {
      const [line] = xs([{ text: 'ab', style: fitted(50, '1') }, { text: 'cd', style: { ...fitted(50, '1'), size: 20 } }, { text: 'e', style: fitted(8, '2') }]);
      expect(line).toEqual([['ab', 0, 10 + 40 / 3], ['c', 10 + 40 / 3, 10 + 20 / 3], ['d', 40, 10], ['e', 50, 8]].map(([text, ...rest]) =>
        [text, ...rest.map((value) => expect.closeTo(Number(value), 6))]));
    });
    test('it is never divided, not even if a line is too short for it', () =>
      expect(texts(layout([{ text: 'a ', style }, { text: 'b cd', style: fitted(80) }, { text: ' e', style }], 40))).toEqual(['a', 'b cd', 'e']));
  });
  test('letters that are moved together by more than their width lie on one another', () => {
    const piled = (spacing: number) => layout([{ text: 'abc', style: { ...style, spacing } }, { text: 'd', style }]);
    expect(places(piled(-400))).toEqual([['a', 0], ['b', 0], ['c', 0], ['d', 0]]);
    expect(piled(-400).lines[0]!.fragments.slice(0, 3).map(({ width, spacing }) => [width, spacing])).toEqual([[0, -5], [0, -5], [0, -5]]);
    expect(places(piled(-4))).toEqual([['abc', 0], ['d', 3]]);
  });
  test('letter spacing leaves out what is not seen', () => {
    expect(layout([{ text: 'a\u00adb\u200bc', style: { ...style, spacing: 2 } }]).lines[0]!.width).toBe(3 * 7);
  });
  test('a label on the right comes last', () => {
    const { fragments } = layout('אב', 100,
      { rtl: true, indentStart: 20, indentFirst: -20, label: { text: '1.', style } }).lines[0]!;
    expect(fragments.map(({ x }) => x)).toEqual(fragments.map(({ x }) => x).sort((a, b) => a - b));
    expect(fragments.findLast(({ text }) => text)).toMatchObject({ kind: 'label', text: '1.' });
  });
  test('the number of a list runs in the direction of its paragraph, whatever is in it', () => { // LJ10 in Word's word-lists
    const label = (text: string, rtl: boolean) => {
      const { text: all, parts, width } = layout('אב', 100, { rtl, indentStart: 20, indentFirst: -20, label: { text, style } }).lines[0]!.fragments.find((one) => one.kind === 'label' && one.text)!;
      return [all, width, ...(parts ?? []).map((part) => [part.text, part.x, part.rtl ?? false])];
    };
    expect(label('2.', true)).toEqual(['2.', 10, ['.', 0, true], ['2', 5, false]]);
    expect(label('2.', false)).toEqual(['2.', 10]);
    expect(label('א.', true)).toEqual(['א.', 10, ['.', 0, true], ['א', 5, true]]);
    expect(label('א.', false)).toEqual(['א.', 10, ['א', 0, true], ['.', 5, false]]);
  });
  test('and is in the font of its letters', () => {
    const font = { latin: 'Arial', eastAsian: 'SimSun' }, [label] = layout('a', 100, { label: { text: '一.', style: { ...style, font } } }).lines[0]!.fragments;
    expect(label!.parts!.map(({ text, font: { family } }) => [text, family])).toEqual([['一', 'SimSun'], ['.', 'Arial']]);
  });
  test('a spread line has one hyphen at its end', () => {
    const { fragments, width } = layout('wonder\u00adful', 50, { align: 'distribute', indentEnd: 10 }).lines[0]!;
    expect(fragments.filter(({ text }) => text === '-')).toHaveLength(1);
    expect(fragments.every((fragment) => fragment.width >= 0)).toBe(true);
    expect(width).toBe(40);
  });
  test('text at the middle or the end of a stop beyond what floats goes there', () => {
    for (const align of ['center', 'end'] as const) {
      const [line] = layoutParagraph(para('a\tb', { tabs: [{ at: 90, align }] }), { fonts, width: 100, region: beside }).lines;
      expect(line!.fragments.find(({ text }) => text === 'b')!.x).toBe(align === 'end' ? 85 : 87.5);
    }
  });
});

test('a label stands behind the breaks that a paragraph begins with', () => {
  const { lines } = layout('\fa', 100, { indentStart: 20, indentFirst: -20, label: { text: '1.', style } });
  expect(lines.map(({ fragments }) => fragments.filter(({ kind }) => kind === 'label').map(({ text }) => text).join(''))).toEqual(['', '1.']);
});
