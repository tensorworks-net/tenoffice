import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { PAGE_BREAK, COLUMN_BREAK, paragraph, richText, run } from '../../core/text/text.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import type { Settings } from '../model.ts';
import type { WordLayoutOptions } from './layout.ts';
import { bodiesOf, lay, SECTION, textsOf, wordDocument, type Parts } from './testing.ts';

const lines = (count: number, name = 'l'): string => Array.from({ length: count }, (_, i) => `${name}${i + 1}`).join('\v');
const texts = (blocks: Parameters<typeof wordDocument>[0], parts?: Parts, options?: Partial<WordLayoutOptions>): string[][] =>
  textsOf(lay(wordDocument(blocks, parts), options));
const places = (blocks: Parameters<typeof wordDocument>[0], parts?: Parts): string[][] => bodiesOf(lay(wordDocument(blocks, parts)));
const free: ParagraphProps = { widowControl: false };

test('lines go down the page and on to the next', () => {
  expect(places([paragraph('one two three four five six'), paragraph('end')])).toEqual([['10,10 one two three four',
    '10,20 five six', '10,30 end']]);
  expect(texts([paragraph(lines(12), free)])).toEqual([Array.from({ length: 10 }, (_, i) => `l${i + 1}`), ['l11', 'l12']]);
});

test('an empty document is one page', () => {
  expect(places('')).toEqual([['10,10']]);
});

test('at least two lines of a paragraph stay together on both sides of a break', () => {
  expect(texts([paragraph(lines(11))]).map((page) => page.length)).toEqual([9, 2]);
  expect(texts([paragraph(lines(9, 'a')), paragraph(lines(4, 'b'))]).map((page) => page.length)).toEqual([9, 4]);
  expect(texts([paragraph(lines(8, 'a')), paragraph(lines(3, 'b'))]).map((page) => page.length)).toEqual([8, 3]);
});

test('Writer counts the lines on either side of a page or frame break separately', () => {
  const split = (above: number, count: number, widows: number, orphans: number): number[] =>
    texts([paragraph(lines(above)), paragraph(lines(count), { widows, orphans })]).map((page) => page.length);
  expect(split(9, 4, 2, 0)).toEqual([10, 3]); // the first line alone may fit at the bottom
  expect(split(8, 5, 0, 3)).toEqual([8, 5]);
  expect(split(3, 8, 0, 3)).toEqual([10, 1]);
  expect(split(3, 8, 4, 2)).toEqual([7, 4]);
});

test('lines kept together move to the next page, unless they are more than a page', () => {
  expect(texts([paragraph(lines(5, 'a')), paragraph(lines(7, 'b'), { keepLines: true })]).map((page) => page.length)).toEqual([5, 7]);
  expect(texts([paragraph(lines(13), { keepLines: true, widowControl: false })]).map((page) => page.length)).toEqual([10, 3]);
});

test('a heading goes with the text after it, and so do headings before it', () => {
  const heading = (text: string) => paragraph(text, { keepWithNext: true });
  expect(texts([paragraph(lines(8, 'a')), heading('h1'), heading('h2'), paragraph(lines(3, 'b'))])[1]).toEqual(['h1', 'h2', 'b1',
    'b2', 'b3']);
});

test('a chain longer than a page breaks where it has to', () => {
  const all = Array.from({ length: 23 }, (_, i) => paragraph(`p${i}`, { keepWithNext: true }));
  expect(texts(all).map((page) => page.length)).toEqual([10, 10, 3]);
});

test('between paragraphs the larger of the two spaces counts', () => {
  expect(places([paragraph('a', { spaceAfter: 6 }), paragraph('b', { spaceBefore: 4 }),
    paragraph('c', { spaceBefore: 9 })])[0]).toEqual(['10,10 a', '10,26 b', '10,45 c']);
});

test('without HTML spacing both spaces count', () => {
  const settings = { compatibility: { compatibilityMode: '15', doNotUseHTMLParagraphAutoSpacing: true } };
  expect(places([paragraph('a', { spaceAfter: 6 }), paragraph('b', { spaceBefore: 4 })], { settings })[0]).toEqual(['10,10 a', '10,30 b']);
});

test('suppressTopSpacing takes back only the excess over the first baseline or minimum on a page', () => {
  const parts = { settings: { compatibility: { compatibilityMode: '15', suppressTopSpacing: true } } };
  const exact = { lineSpacing: { exactly: 30 } };
  const blocks = [paragraph('a\vb', exact), paragraph('c', exact), paragraph('d', { pageBreakBefore: true, lineSpacing: { atLeast: 18 } }), paragraph('e')];
  expect(places(blocks, parts)).toEqual([['10,-4.4 a', '10,25.6 b', '10,55.6 c'], ['10,1.6 d', '10,19.6 e']]);
  expect(places(blocks)).toEqual([['10,10 a', '10,40 b', '10,70 c'], ['10,10 d', '10,28 e']]);
  expect(places([paragraph(lines(5), { ...exact, ...free })], parts)).toEqual([
    ['10,-4.4 l1', '10,25.6 l2', '10,55.6 l3'], ['10,-4.4 l4', '10,25.6 l5']]);
  const ordinary = [paragraph(lines(5), { ...exact, borderTop: { style: 'single', width: 1 } }),
    paragraph('b', { pageBreakBefore: true, lineSpacing: { multiple: 2 } })];
  expect(places(ordinary, parts)).toEqual(places(ordinary));
});

test('in older documents of OpenOffice what multiples of the line height add is a space between paragraphs', () => {
  const double = (text: string, props: ParagraphProps = {}) => paragraph(text, { lineSpacing: { multiple: 2 }, ...props });
  const blocks = [paragraph('a'), double('b', { spaceAfter: 4 }), paragraph('c', { spaceBefore: 16 }), double('d')];
  const placesOf = (adds: boolean, linesAbove: boolean) => places(blocks, { section: { height: 220 },
    settings: { compatibility: { compatibilityMode: '15', ...(adds && { doNotUseHTMLParagraphAutoSpacing: true }) }, ...(linesAbove && { olderSpacing: { linesAbove } }) } })[0];
  expect(placesOf(false, false)).toEqual(['10,10 a', '10,20 b', '10,56 c', '10,66 d']);
  expect(placesOf(false, true)).toEqual(['10,10 a', '10,30 b', '10,56 c', '10,76 d']);
  expect(placesOf(true, true)).toEqual(['10,10 a', '10,30 b', '10,70 c', '10,90 d']);
});

test('what a multiple of the line height adds below the last line of a page need not fit, in Word and in Writer', () => {
  const blocks = ['a', 'b', 'c', 'd'].map((text) => paragraph(text, { lineSpacing: { multiple: 2 } }));
  for (const settings of [{}, { textRules: 'writer' }] as const) {
    expect(places(blocks, { section: { height: 70 }, settings }).map((page) => page.length)).toEqual([3, 1]); // room for 50, and three lines of 20
    expect(places(blocks, { section: { height: 69 }, settings }).map((page) => page.length)).toEqual([2, 2]);
  }
});

test('older documents of OpenOffice may have no space above the first paragraph of a page', () => {
  const blocks = [paragraph('a', { spaceBefore: 5 }), paragraph('b', { spaceBefore: 5, pageBreakBefore: true }), paragraph('c', { spaceBefore: 5 })];
  expect(places(blocks, { settings: { olderSpacing: { noneAtStart: true } } })).toEqual([['10,10 a'], ['10,10 b', '10,25 c']]);
});

test('lines are without the gap of their font in documents that say so', () => {
  const height = (compatibility: Record<string, boolean>) => lay(wordDocument('a', { settings: { compatibility } }), { fonts: fixedFonts(0.3) }).pages[0]!.bands[0]!.columns[0]!.height;
  expect([height({}), height({ noLeading: true })]).toEqual([13, 10]);
});

test('paragraphs of one style can leave out the space between them', () => {
  const styles = { A: { type: 'paragraph', name: 'A' }, B: { type: 'paragraph', name: 'B' } } as const;
  const own = (style: string) => ({ style, spaceBefore: 5, spaceAfter: 5, contextualSpacing: true });
  expect(places([paragraph('a', own('A')), paragraph('b', own('A')), paragraph('c', own('B'))],
    { styles })[0]).toEqual(['10,15 a', '10,25 b', '10,40 c']);
});

test('space above is dropped at the top of a page, in older documents not where the paragraph begins the page itself', () => {
  const next = paragraph('next', { spaceBefore: 7 }), second = (blocks: Parameters<typeof wordDocument>[0]) =>
    ['15', '14'].map((mode) => places(blocks, { settings: { compatibility: { compatibilityMode: mode } } })[1]![0]);
  expect(second([paragraph(lines(10)), next])).toEqual(['10,10 next', '10,10 next']);
  expect(second([paragraph(`a${PAGE_BREAK}`), next])).toEqual(['10,10 next', '10,10 next']);
  expect(second([paragraph('a'), paragraph('next', { spaceBefore: 7, pageBreakBefore: true })])).toEqual(['10,10 next', '10,17 next']);
  expect(second([paragraph('a', { section: SECTION }), paragraph('next', { spaceBefore: 7, pageBreakBefore: true })])).toEqual(['10,17 next', '10,17 next']);
});

test('a page break ends the page in the middle of a paragraph', () => {
  expect(texts([paragraph(`one${PAGE_BREAK}two`), paragraph('three')])).toEqual([['one'], ['two', 'three']]);
});

test('nothing but the mark after a page break: it stays on the page, or goes along if the document says so', () => {
  const blocks = [paragraph(`one${PAGE_BREAK}`), paragraph('two')];
  expect(texts(blocks)).toEqual([['one'], ['two']]);
  const asked = (compatibilityMode: string) => texts(blocks, { settings: { compatibility: { compatibilityMode, splitPgBreakAndParaMark: true } } });
  expect([asked('14'), asked('15')]).toEqual([[['one'], ['', 'two']], [['one'], ['two']]]); // Word 2013 does not look at that any more
});

test('columns are filled one after the other', () => {
  const section = { columns: { count: 2, gap: 20 } };
  expect(places([paragraph(lines(12), free)], { section })[0]!.slice(9)).toEqual(['10,100 l10', '70,10 l11', '70,20 l12']);
  expect(places([paragraph(`a${COLUMN_BREAK}b`)], { section })).toEqual([['10,10 a', '70,10 b']]);
});

test('columns are made equally long before a section that follows on the same page', () => {
  const two = { ...wordDocument('').section, columns: { count: 2, gap: 20 } };
  const blocks = [paragraph(lines(5, 'a'), free), paragraph('a6', { section: two }), paragraph('below')];
  expect(places(blocks, { section: { start: 'continuous' } })).toEqual([['10,10 a1', '10,20 a2', '10,30 a3', '70,10 a4',
    '70,20 a5', '70,30 a6', '10,40 below']]);
});

test('a section starts on a new page, on an odd one if it says so', () => {
  const first = wordDocument('').section, blocks = [paragraph('a', { section: first }), paragraph('b')];
  expect(texts(blocks)).toEqual([['a'], ['b']]);
  const layout = lay(wordDocument(blocks, { section: { start: 'oddPage' } }));
  expect(textsOf(layout)).toEqual([['a'], [], ['b']]);
  expect(layout.pages.map(({ number, blank }) => [number.text, blank])).toEqual([['1', undefined], ['2', true], ['3', undefined]]);
});

test('a tall header pushes the text down, unless the margin is exact', () => {
  const headers = { h: richText([paragraph('one'), paragraph('two'), paragraph('three')]) }, section = { headers: { default: 'h' } };
  expect(places('text', { headers, section })).toEqual([['10,30 text']]);
  expect(places('text', { headers, section: { ...section, marginTop: -10 } })).toEqual([['10,10 text']]);
});

test('automatic space is not put between the items of a list', () => {
  const item = (id: string): ParagraphProps => ({ spaceBefore: 'auto', spaceAfter: 'auto', list: { id, level: 0 } });
  const tops = (...ids: string[]) => places(ids.map((id) => paragraph('x', item(id))))[0]!.map((line) =>
    Number(/,([\d.]+)/.exec(line)![1]));
  expect(tops('1', '1', '2')).toEqual([10, 20, 44]);
});

test('a page break for which there is no room does not make a page', () => {
  expect(textsOf(lay(wordDocument([paragraph(lines(10)), paragraph('\fa', { spaceBefore: 5 })]))).map((page) =>
    page.at(-1))).toEqual(['', 'a']);
});

test('a page break on a full page that has the mark of its paragraph makes a page', () => {
  const pages = (mode: string, compatibility = {}) => textsOf(lay(wordDocument([paragraph(lines(10)), paragraph('\f'), paragraph('a')],
    { settings: { compatibility: { compatibilityMode: mode, ...compatibility } } }))).map((page) => page.length);
  expect([pages('14'), pages('15')]).toEqual([[10, 1, 1], [10, 1, 1]]);
  expect([pages('14', { splitPgBreakAndParaMark: true }), pages('15', { splitPgBreakAndParaMark: true })]).toEqual([[11, 2], [10, 1, 1]]);
});

test('words are divided if the document wants it and it is known where', () => {
  const divided = (hyphenation: object, props?: ParagraphProps, compatibility = {}) => texts([paragraph('one two three abcdefgh ABCDEFGH', props)],
    { settings: { hyphenation, compatibility } }, { hyphenate: () => [4] })[0];
  expect(divided({ auto: true })).toEqual(['one two three abcd-', 'efgh ABCDEFGH']);
  expect(divided({})).toEqual(['one two three', 'abcdefgh ABCDEFGH']);
  expect(divided({ auto: true }, { suppressHyphens: true })).toEqual(divided({}));
  // Nor those that are not checked (word-hyphenation.docx, HY7a).
  expect(texts([paragraph([{ text: 'one two three abcdefgh ABCDEFGH', props: { noProof: true } }])], { settings: { hyphenation: { auto: true } } }, { hyphenate: () => [4] })[0]).toEqual(divided({}));
  // Since 2013 Word does not care how much would stay empty without it.
  expect(divided({ auto: true, zone: 40 }, undefined, { compatibilityMode: '14' })).toEqual(divided({}));
  expect(divided({ auto: true, zone: 40 }, undefined, { compatibilityMode: '15' })).toEqual(divided({ auto: true }));
});

test('Word 2013 does not end a page with a divided word, unless that is allowed', () => { // tdf160518_….docx
  const starts = (compatibility: object) => texts([paragraph(lines(7)), paragraph('one two three abcdefgh ABCDEFGH ijkl', { widowControl: false })],
    { settings: { hyphenation: { auto: true }, compatibility } as never, section: { height: 100 } }, { hyphenate: () => [4] }).map((page) => page[0]);
  expect(starts({ useWord2013TrackBottomHyphenation: '1' })[1]).toBe('one two three abcd-');
  expect(starts({ useWord2013TrackBottomHyphenation: '1', allowHyphenationAtTrackBottom: '1' })[1]).toBe('efgh ABCDEFGH ijkl');
});

test('the last line left by widow control must also respect the rule for divided words', () => {
  // Word 2021, Courier New, twenty letters per line and ten lines per page. The split is Word's.
  const text = 'one two three atmosphere continues for miles';
  const options = { hyphenate: (word: string) => word === 'atmosphere' ? [2] : [] };
  const settings = { hyphenation: { auto: true }, compatibility: { useWord2013TrackBottomHyphenation: '1' } };
  const blocks = [paragraph(lines(7)), paragraph('intro\v' + text)];
  expect(texts(blocks, { settings }, options)[1]).toEqual(['intro', 'one two three at-', 'mosphere continues', 'for miles']);
  const compatibility = { ...settings.compatibility, allowHyphenationAtTrackBottom: '1' };
  expect(texts(blocks, { settings: { ...settings, compatibility } }, options)[1]).toEqual(['mosphere continues', 'for miles']);
  // Even a page with room for only one line keeps that line.
  expect(texts([paragraph(text, free)], { settings, section: { height: 30 } }, options))
    .toEqual([['one two three at-'], ['mosphere continues'], ['for miles']]);
});

test('a line with superscript is as high as one without', () => {
  const next = (props: CharacterProps) => places([paragraph([run('a'), run('b', { script: 'super', ...props })]), paragraph('c')])[0]!.at(-1);
  expect(next({})).toBe('10,20 c');
  expect(next({ raise: 4 })).not.toBe('10,20 c');
});

test('room between letters of East Asia and Latin ones, unless the paragraph wants none', () => {
  const starts = (props?: ParagraphProps, compatibility: Settings['compatibility'] = { compatibilityMode: '15', useFELayout: true }) =>
    lay(wordDocument([paragraph('日本a', props)], { settings: { compatibility } })).pages[0]!.bands[0]!.columns[0]!.blocks
      .flatMap((block) => (block.type === 'paragraph' ? block.layout.lines[0]!.fragments.map(({ x }) => x) : []));
  expect([starts(), starts({ autoSpaceLatin: false })]).toEqual([[0, 22.5], [0, 20]]);
  // Since Word 2010 only in documents that ask for the layout of East Asia.
  expect([starts({}, { compatibilityMode: '15' }), starts({}, {})]).toEqual([[0, 20], [0, 22.5]]);
});

test('lines of documents from LibreOffice Writer follow its rules', () => {
  const lines = (text: string, settings: object = {}) => textsOf(lay(wordDocument([paragraph(text)], { settings })))[0];
  expect(lines('sixteen letters. one/two?yes')).toEqual(['sixteen letters.', 'one/two?yes']);
  expect(lines('fourteen/letters.one?yes')).toEqual(['fourteen/letters.one', '?yes']);
  expect(lines('fourteen/letters.one?yes', { textRules: 'writer' })).toEqual(['fourteen/', 'letters.one?yes']);
  const fonts = fixedFonts(), high = (settings: object) => lay(wordDocument([paragraph('a'), paragraph('b')], { settings }),
    { fonts: { ...fonts, metrics: (...of) => ({ ...fonts.metrics(...of), wordGap: 3 }) } }).pages[0]!.bands[0]!.columns[0]!.blocks[1]!.y;
  expect([high({}), high({ plainEastAsianLines: true })]).toEqual([13, 10]);
  const inGrid = (settings: object, props: object = {}) => lay(wordDocument([paragraph('a', props), paragraph('b', props)], { settings, section: { grid: { type: 'lines', linePitch: 12 } } }),
    { fonts: { ...fonts, metrics: (...of) => ({ ...fonts.metrics(...of), wordGap: 3 }) } }).pages[0]!.bands[0]!.columns[0]!.blocks[1]!.y;
  expect([inGrid({}), inGrid({ plainEastAsianLines: 'inGrid' }), inGrid({ plainEastAsianLines: 'inGrid' }, { snapToGrid: false })]).toEqual([24, 12, 13]);
});

test('text is compressed up to Word 2010 if the document has a font of East Asia, and in RTF', () => { // asked of Word 2021
  const first = (eastAsian: string, compatibilityMode: string, more: Partial<Settings> = {}) =>
    textsOf(lay(wordDocument([paragraph('aaaa bbbb cccc dd-eee')], { settings: { characterSpacing: 'punctuation', compatibility: { compatibilityMode }, ...more },
      defaults: { character: { size: 10, font: { latin: 'Test', eastAsian } }, paragraph: {} } })))[0]![0];
  const whole = 'aaaa bbbb cccc dd-eee', cut = 'aaaa bbbb cccc dd-'; // the whole needs 105 of 100, which its spaces give, and is not cut at the hyphen
  expect(['11', '12', '14', '15'].map((mode) => first('MS Mincho', mode))).toEqual([whole, whole, whole, cut]);
  expect([first('Times New Roman', '12'), first('MS Mincho', '12', { characterSpacing: 'none' })]).toEqual([cut, cut]);
  expect(first('Times New Roman', '12', { compressesAnyFont: true })).toBe(whole);
});

test('punctuation of East Asia gives up room for a letter more if the document wants it', () => {
  const first = (characterSpacing: 'none' | 'punctuation', languageEastAsian?: string, useFELayout = true) =>
    textsOf(lay(wordDocument([paragraph('aa日、本，日本日本日本')], { settings: { characterSpacing, compatibility: { compatibilityMode: '15', useFELayout } },
      defaults: { character: { size: 10, font: { latin: 'Test' }, ...(languageEastAsian && { languageEastAsian }) }, paragraph: {} } })))[0]![0];
  expect([first('none'), first('punctuation')]).toEqual(['aa日、本，日本日本', 'aa日、本，日本日本日']);  // that is 102.5 of 100
  expect(first('punctuation', 'ja-JP')).toBe(first('punctuation'));
  expect(first('punctuation', 'en-US')).toBe(first('none')); // the document's own language is not East Asian
  expect(first('punctuation', 'ja-JP', false)).toBe(first('none', 'ja-JP', false));
  const ja = [run('日本日本。日本', { languageEastAsian: 'ja-JP' })];
  const distributed = (characterSpacing: 'none' | 'punctuation') => textsOf(lay(wordDocument([paragraph(ja, { align: 'distribute' })],
    { settings: { characterSpacing }, section: { width: 67 } })))[0]![0];
  expect([distributed('none'), distributed('punctuation')]).toEqual(['日本日', '日本日本。']);
});

test('a paragraph that begins with breaks begins behind them', () => { // asked Word with 220 documents
  const props = { spaceBefore: 7, indentFirst: 5, borderTop: { style: 'single', width: 1, space: 2 } } as const;
  const [first, second] = places([paragraph('a', { spaceAfter: 3 }), paragraph(`${PAGE_BREAK}b`, props)]);
  expect([first!.slice(0, 1), second]).toEqual([['10,10 a'], ['15,17 b']]); // 4 of the space, and 3 for the border
  expect(places([paragraph('a'), paragraph(`${PAGE_BREAK}${PAGE_BREAK}b c`, { spaceBefore: 7 })])[2]).toEqual(['10,17 b c']);
  expect(places([paragraph('a'), paragraph(`b${PAGE_BREAK}c`, { spaceBefore: 7, indentFirst: 5 })])[1]).toEqual(['10,10 c']);
});

test('a line with nothing but a column break makes its section higher since Word 2013', () => {
  const below = (mode: string) => places([paragraph('a'), paragraph(`${COLUMN_BREAK}b`, { section: { ...SECTION, columns: { count: 2, gap: 10 } } }), paragraph('c')],
    { section: { start: 'continuous' }, settings: { compatibility: { compatibilityMode: mode } } })[0]!.at(-1);
  expect([below('14'), below('15')]).toEqual(['10,20 c', '10,30 c']);
});
