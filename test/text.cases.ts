// Paragraphs that each show one thing layout has to do, for text.corpus.ts.
import type { LayoutInline, LayoutParagraph, TextStyle } from '../src/core/text/layout.ts';

export interface Case {
  readonly name: string;
  readonly paragraphs: readonly LayoutParagraph[];
  readonly width?: number;
  readonly compatibilityMode?: number;
  readonly grid?: number;
  readonly differs?: string;               // why it is not as in LibreOffice, on purpose
}

type Style = Partial<Omit<TextStyle, 'font'>> & { readonly family?: string; readonly font?: Partial<TextStyle['font']> };
const BLACK = { type: 'solid', color: [0, 0, 0, 1] } as const;
// LibreOffice has ligatures always
const style = ({ family = 'Liberation Serif', font, ...rest }: Style = {}): TextStyle =>
  ({ font: { latin: family, ...font }, size: 11, fill: BLACK, kerning: false, features: ['liga'], ...rest });
const t = (text: string, how?: Style): LayoutInline => ({ text, style: style(how) });
const p = (inlines: string | readonly LayoutInline[], props: Partial<LayoutParagraph> = {}, mark?: Style): LayoutParagraph =>
  ({ inlines: typeof inlines === 'string' ? [t(inlines, mark)] : inlines, mark: style(mark),
  compatibility: { expandBrokenLines: true, shrinkSpaces: true }, ...props });

const LOREM = 'The quick brown fox jumps over the lazy dog, while seven wizards box with five dozen liquor jugs. Pack my box; then “sphinx of black quartz” may judge my vow at last.';
const each = <T>(values: readonly T[], make: (value: T) => Case): Case[] => values.map(make);

export const cases: readonly Case[] = [
  // ---- lines and their height ----
  ...each(['Liberation Serif', 'Liberation Sans', 'Liberation Mono', 'Carlito', 'Caladea', 'Open Sans', 'DejaVu Sans', 'Gelasio',
    'Noto Sans', 'EB Garamond', 'Source Sans 3', 'Lato', 'Noto Serif CJK JP', 'Selawik', 'Inconsolata', 'P052'],
    (family) => ({ name: `font ${family}`, paragraphs: [p(LOREM, {}, { family }), p('Next', {}, { family })] })),
  ...each([1.08, 1.15, 1.5, 2, 3, 0.8, 0.5],
    (multiple) => ({ name: `lines of ${multiple}`,
    paragraphs: [p(LOREM, { lineSpacing: { multiple } }, { family: 'Carlito' }),
    p('Next', { lineSpacing: { multiple } }, { family: 'Carlito' })] })),
  ...each([1.15, 2, 0.7], (multiple) =>
    ({ name: `lines of ${multiple} with a gap`,
    paragraphs: [p(LOREM, { lineSpacing: { multiple } }, { family: 'Liberation Serif' }),
    p('Next', { lineSpacing: { multiple } }, { family: 'Liberation Serif' })] })),
  ...each([8, 12, 20, 40], (exactly) =>
    ({ name: `lines of exactly ${exactly}`, paragraphs: [p(LOREM, { lineSpacing: { exactly } }), p('Next')] })),
  ...each([8, 20, 40], (atLeast) =>
    ({ name: `lines of at least ${atLeast}`, paragraphs: [p(LOREM, { lineSpacing: { atLeast } }), p('Next')] })),
  { name: 'sizes in a line', paragraphs: [p([t('small '), t('Large', { size: 24 }),
    t(' small again and on to more text that goes to the next line of it, where all is '), t('tiny', { size: 6 })]), p('Next')] },
  { name: 'fonts in a line', paragraphs: [p([t('Serif '), t('Carlito', { family: 'Carlito', size: 12 }),
    t(' mono', { family: 'Liberation Mono', size: 14 })]), p('Next')] },
  { name: 'empty paragraphs', paragraphs: [p([], {}, { size: 20 }), p('One'), p([], {}, { family: 'Carlito' }), p('Two')] },
  { name: 'a large mark', paragraphs: [p([t('text')], {}, { size: 30 }), p('Next')] },
  { name: 'a multiple of a mixed line',
    paragraphs: [p([t('small '), t('Large', { size: 24 }), t(' small')], { lineSpacing: { multiple: 1.5 } }), p('Next')] },
  { name: 'super- and subscript',
    differs: 'How far up they go is up to whoever asks for them, and it is taken from another font size here',
    paragraphs: [p([t('x'), t('2', { shift: { raise: 3.63, scale: 0.58 } }), t(' and H'),
    t('2', { shift: { raise: -0.88, scale: 0.58 } }), t('O')]), p('Next')] },
  { name: 'document grid', grid: 18,
    paragraphs: [p(LOREM, { grid: { pitch: 18 } }), p([t('a '), t('Large', { size: 24 })], { grid: { pitch: 18 } }),
    p('Next', { grid: { pitch: 18 } })] },
  { name: 'document grid and 1.5 lines', differs: 'LibreOffice gives the last line of the paragraph less than the others', grid: 18,
    paragraphs: [p(LOREM, { grid: { pitch: 18 }, lineSpacing: { multiple: 1.5 } }), p('Next', { grid: { pitch: 18 } })] },

  // ---- alignment and indents ----
  ...each(['center', 'end', 'justify', 'distribute'] as const,
    (align) => ({ name: `aligned ${align}`,
    ...(align === 'distribute' && { differs: 'LibreOffice spreads only the words, Word the letters too' }),
    paragraphs: [p(LOREM, { align }), p('Next')] })),
  ...each(['center', 'end', 'justify'] as const,
    (align) => ({ name: `aligned ${align} with spaces and breaks`,
    paragraphs: [p('Trailing spaces   \vA line that ends in a break\vand one long enough to be broken by itself into two lines',
    { align }), p('Next   ', { align })] })),
  { name: 'indents', paragraphs: [p(LOREM, { indentStart: 30, indentEnd: 20, indentFirst: 18 }),
    p(LOREM, { indentStart: 30, indentFirst: -18 }), p(LOREM, { indentStart: -20, indentEnd: -20 })] },
  { name: 'words too long', differs: 'LibreOffice may end a line after the ? of an address, Word does not', width: 80,
    paragraphs: [p('Incomprehensibilities notwithstanding, counterrevolutionaries-disestablishmentarianism http://www.example.com/a/long/address?with=query&and=more')] },

  // Spaces give way for a word that almost fits, unless it is the last.
  ...each([165, 168, 170, 173, 176],
    (width) => ({ name: `squeezed into ${width}`, width,
    paragraphs: [p('aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk llll', { align: 'justify' },
    { family: 'Liberation Mono', size: 10 }),
    p('aaaa bbbb cccc dddd eeee ffff', { align: 'justify' }, { family: 'Liberation Mono', size: 10 }), p('Next')] })),
  ...each([165, 170], (width) =>
    ({ name: `squeezed into ${width} for a break`, width,
    paragraphs: [p('aaaa bbbb cccc dddd eeee ffff\vgggg hhhh iiii', { align: 'justify' }, { family: 'Liberation Mono', size: 10 }),
    p('Next')] })),

  // ---- tabs ----
  { name: 'default tab stops', paragraphs: [p('a\tb\tcd\tefg\thijklmnop\tq')] },
  { name: 'tab stops of all kinds',
    paragraphs: [p('a\tcenter\tend\t12.345',
    { tabs: [{ at: 80, align: 'center' }, { at: 160, align: 'end' }, { at: 230, align: 'decimal' }] }),
    p('b\tc\te\t7', { tabs: [{ at: 80, align: 'center' }, { at: 160, align: 'end' }, { at: 230, align: 'decimal' }] })] },
  { name: 'a tab in a hanging indent',
    paragraphs: [p(`1.\t${LOREM}`, { indentStart: 36, indentFirst: -18 }),
    p(`Longer than that\t${LOREM}`, { indentStart: 36, indentFirst: -18 })] },
  { name: 'a tab to the right edge',
    paragraphs: [p('Chapter one\t12', { tabs: [{ at: 300, align: 'end', leader: 'dot' }] }),
    p(`${LOREM.slice(0, 80)}\t123`, { tabs: [{ at: 300, align: 'end' }] })] },
  { name: 'a tab past the right edge',
    paragraphs: [p('one\ttwo', { tabs: [{ at: 320, align: 'end' }] }), p('one\ttwo three', { tabs: [{ at: 320 }] }),
    p('one\ttwo', { tabs: [{ at: 280, align: 'end' }], indentEnd: 40 })] },
  { name: 'a tab between the indent and the edge', paragraphs: [p('one\ttwo', { tabs: [{ at: 270 }], indentEnd: 40 }), p('Next')] },
  { name: 'a centered tab near the edge', differs: 'LibreOffice lets the text go beyond the margin, Word moves it back',
    paragraphs: [p('one\ttwo and three', { tabs: [{ at: 280, align: 'center' }] }), p('Next')] },
  { name: 'text too long for its tab',
    paragraphs: [p('some words that go far beyond\tthe end', { tabs: [{ at: 100, align: 'end' }] }),
    p('one\tmuch more than would fit before it', { tabs: [{ at: 100, align: 'end' }] })] },
  { name: 'tabs at the end of a line',
    differs: 'Word leaves the tab in the line; LibreOffice takes it along with the word after it',
    paragraphs: [p('This line is filled with words up to its very end, or so it is\tafter')] },
  { name: 'more tabs than fit', paragraphs: [p('a\t\t\t\t\t\t\t\t\t\tb')] },
  { name: 'tabs in justified text', paragraphs: [p(`One two\t${LOREM}`, { align: 'justify' })] },
  { name: 'tabs in centered text', paragraphs: [p('one\ttwo', { align: 'center' }), p('one\ttwo', { align: 'end' })] },

  // ---- characters ----
  { name: 'letter spacing', differs: 'LibreOffice leaves out the spacing after the last letter of a run',
    paragraphs: [p([t('spaced words here', { spacing: 2 }), t(' and tight ones', { spacing: -0.5 }), t(' plain')])] },
  { name: 'scaled letters', paragraphs: [p([t('wide words', { scale: 1.5 }), t(' narrow words', { scale: 0.66 }), t(' plain')])] },
  { name: 'capitals', paragraphs: [p([t('All Capitals ', { caps: 'all' }), t('Small Capitals and 123', { caps: 'small' }),
    t(' plain')])] },
  { name: 'kerning', paragraphs: [p([t('AVATAR To Wolves.', { kerning: true }), t(' AVATAR To Wolves.')])] },
  { name: 'ligatures', paragraphs: [p('office fluffy fjord', {}, { family: 'Carlito' }),
    p('office fluffy fjord', {}, { family: 'Liberation Serif' })] },
  { name: 'soft hyphens', width: 100,
    paragraphs: [p('Incom\u00adprehen\u00adsibi\u00adlities notwith\u00adstanding coun\u00adterrevo\u00adlutionaries')] },
  { name: 'no-break characters', width: 120,
    paragraphs: [p('some words 100\u00a0000\u00a0km and twenty\u2011one or twenty-one more')] },

  // ---- East Asia ----
  ...each(['start', 'justify', 'distribute'] as const,
    (align) => ({ name: `Japanese ${align}`, width: 150,
    paragraphs: [p('日本語の文章は、単語の間に空白を入れない。「括弧」や句読点は、行の先頭に来てはならない（禁則処理）。', { align }, { family: 'Noto Serif CJK JP' })] })),
  { name: 'Chinese with Latin', width: 150,
    paragraphs: [p('中文與English混排的時候，標點符號不能放在行首。數字123也一樣。', { autoSpaceLatin: true, autoSpaceNumbers: true },
    { family: 'Liberation Serif', font: { eastAsian: 'Noto Serif CJK TC' } })] },
  { name: 'Korean', width: 150, paragraphs: [p('모든 인간은 태어날 때부터 자유로우며 그 존엄과 권리에 있어 동등하다.', {},
    { family: 'Noto Sans CJK KR', language: 'ko-KR' })] },
  { name: 'Latin and East Asian with room between', width: 200,
    paragraphs: [p('日本語とEnglishと123の間には空きがある。', { autoSpaceLatin: true, autoSpaceNumbers: true },
    { font: { eastAsian: 'Noto Serif CJK JP' } })] },
  { name: 'hanging punctuation', width: 110,
    paragraphs: [p('これは長い文章です。これは長い文章です。これは長い文章です。これは長い文章です。', { hangingPunctuation: true },
    { family: 'Noto Serif CJK JP', size: 10 })] },

  // ---- from right to left, and others ----
  { name: 'Hebrew', width: 150, paragraphs: [p('כל בני האדם נולדו בני חורין ושווים בערכם ובזכויותיהם. 123 (סוף)', { rtl: true },
    { font: { complex: 'Noto Serif Hebrew' }, rtl: true })] },
  { name: 'Arabic justified', differs: 'The words are in the same places, but the letters come out of the PDF in another order',
    width: 150, paragraphs: [p('يولد جميع الناس أحراراً متساوين في الكرامة والحقوق. وقد وهبوا عقلاً وضميراً',
    { rtl: true, align: 'justify' }, { font: { complex: 'Noto Naskh Arabic' }, rtl: true })] },
  { name: 'Hebrew in English', width: 150,
    paragraphs: [p([t('The word '), t('שלום עולם', { font: { complex: 'Noto Serif Hebrew' }, rtl: true }),
    t(' means hello, and it goes on to a second line.')])] },
  { name: 'English in Hebrew', width: 150,
    paragraphs: [p([t('המילה ', { font: { complex: 'Noto Serif Hebrew' }, rtl: true }), t('hello world'),
    t(' פירושה שלום, והיא ממשיכה', { font: { complex: 'Noto Serif Hebrew' }, rtl: true })], { rtl: true })] },
  { name: 'Hebrew with indents and tabs',
    paragraphs: [p([t('אחד\tשתיים', { font: { complex: 'Noto Serif Hebrew' }, rtl: true })],
    { rtl: true, indentStart: 20, indentEnd: 40, tabs: [{ at: 100 }] })] },
  { name: 'Thai', width: 150, paragraphs: [p('มนุษย์ทั้งหลายเกิดมามีอิสระและเสมอภาคกันในเกียรติศักดิ์และสิทธิ', {},
    { font: { complex: 'Noto Serif Thai' }, complex: true })] },
];
