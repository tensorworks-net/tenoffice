// Styles that Word brings along, by their ids, as they look since 2023. A new document has the first of them; the others
// are for whoever needs one: a link, a table with lines, a footnote. Word finds its own by the name, so that has to be right.
// And the levels of the lists that its buttons make.
import type { Color } from '../core/color.ts';
import type { BorderLine, CharacterProps, ParagraphProps } from '../core/text/properties.ts';
import type { ListLevel, Style, StyleCondition, TableProps } from './model.ts';

const accent: Color = { theme: 'accent1', changes: [['themeShade', 0xbf / 255]] };
const gray = (tint: number): Color => ({ theme: 'tx1', changes: [['themeTint', tint / 255]] });
const HEADING_FONT = { latin: '+mj-lt', other: '+mj-lt', eastAsian: '+mj-ea', complex: '+mj-cs' };
const HEADING_FONT_OTHERS = { eastAsian: '+mj-ea', complex: '+mj-cs' };

type Rest = Omit<Style, 'type' | 'name' | 'character' | 'paragraph' | 'table'>;

const paragraph = (name: string, props: ParagraphProps, character: CharacterProps = {}, rest: Rest = {}): Style => ({
  type: 'paragraph', name, basedOn: 'Normal', ...rest, ...(Object.keys(props).length && { paragraph: props }), ...(Object.keys(character).length && { character }),
});
const character = (name: string, props: CharacterProps, rest: Rest = {}): Style => ({ type: 'character', name, basedOn: 'DefaultParagraphFont', ...rest, character: props });

// A paragraph style with the character style that is linked to it, 'Heading1' and 'Heading1Char'.
const linked = (id: string, style: Style, names = `${style.name.replace(/^./, (first) => first.toUpperCase())} Char`): Record<string, Style> => ({
  [id]: { ...style, linked: `${id}Char` },
  [`${id}Char`]: character(names, style.character ?? {}, { custom: true, linked: id, ...(style.priority !== undefined && { priority: style.priority }) }),
});

function heading(level: number, before: number, after: number, look: CharacterProps): Record<string, Style> {
  return linked(`Heading${level}`, paragraph(`heading ${level}`, { keepWithNext: true, keepLines: true, ...(before && { spaceBefore: before }), spaceAfter: after, outlineLevel: level - 1 }, look,
    { next: 'Normal', priority: 9, quick: true, ...(level > 1 && { unhideWhenUsed: true }), ...(level > 3 && { hidden: true }) }));
}

const line = (color: Color, width = 0.5, space?: number): BorderLine => ({ style: 'single', width, ...(space !== undefined && { space }), color });
const single = { spaceAfter: 0, lineSpacing: { multiple: 1 } } as const;
const margins = { top: 0, start: 5.4, bottom: 0, end: 5.4 };
const grid = (color: Color): TableProps => {
  const edge = line(color);
  return { borders: { top: edge, start: edge, bottom: edge, end: edge, insideHorizontal: edge, insideVertical: edge } };
};

const NO_LINE: BorderLine = { style: 'none', width: 0 }, ACCENT: Color = { theme: 'accent1' }, lightGray: Color = { theme: 'bg1', changes: [['themeShade', 0xbf / 255]] };

const shaded = (fill: Color): StyleCondition => ({ cell: { shading: { fill, color: { auto: true } } } });
const between = (...sides: ('top' | 'bottom' | 'start' | 'end')[]): StyleCondition => ({ cell: { borders: Object.fromEntries(sides.map((side) => [side, line(gray(0x80))])) } });
const PALE = shaded({ theme: 'bg1', changes: [['themeShade', 0xf2 / 255]] }), TINTED = shaded({ theme: 'accent1', changes: [['themeTint', 0x33 / 255]] });

// Their first and last columns are bold, too.
const STRONG = { character: { bold: true, boldComplex: true } } as const;
const tableStyle = (name: string, priority: number, table: TableProps, conditions: Partial<Record<'firstRow' | 'lastRow' | 'oddRows' | 'oddColumns' | 'evenColumns', StyleCondition>>): Style => ({
  type: 'table', name, basedOn: 'TableNormal', priority, paragraph: single, table: { rowBandSize: 1, columnBandSize: 1, ...table }, conditions: { firstColumn: STRONG, lastColumn: STRONG, ...conditions },
});

export const TEMPLATE_STYLES: Readonly<Record<string, Style>> = {
  Normal: { type: 'paragraph', name: 'Normal', default: true, quick: true },
  DefaultParagraphFont: { type: 'character', name: 'Default Paragraph Font', default: true, priority: 1, hidden: true, unhideWhenUsed: true },
  TableNormal: { type: 'table', name: 'Normal Table', default: true, priority: 99, hidden: true, unhideWhenUsed: true, table: { indent: 0, cellMargins: margins } },
  NoList: { type: 'list', name: 'No List', default: true, priority: 99, hidden: true, unhideWhenUsed: true },
  ...heading(1, 18, 4, { font: HEADING_FONT, color: accent, size: 20, sizeComplex: 20 }),
  ...heading(2, 8, 4, { font: HEADING_FONT, color: accent, size: 16, sizeComplex: 16 }),
  ...heading(3, 8, 4, { font: HEADING_FONT_OTHERS, color: accent, size: 14, sizeComplex: 14 }),
  ...heading(4, 4, 2, { font: HEADING_FONT_OTHERS, italic: true, italicComplex: true, color: accent }),
  ...heading(5, 4, 2, { font: HEADING_FONT_OTHERS, color: accent }),
  ...heading(6, 2, 0, { font: HEADING_FONT_OTHERS, italic: true, italicComplex: true, color: gray(0xa6) }),
  ...heading(7, 2, 0, { font: HEADING_FONT_OTHERS, color: gray(0xa6) }),
  ...heading(8, 0, 0, { font: HEADING_FONT_OTHERS, italic: true, italicComplex: true, color: gray(0xd8) }),
  ...heading(9, 0, 0, { font: HEADING_FONT_OTHERS, color: gray(0xd8) }),
  ...linked('Title', paragraph('Title', { spaceAfter: 4, lineSpacing: { multiple: 1 }, contextualSpacing: true },
    { font: HEADING_FONT, spacing: -0.5, kerning: 14, size: 28, sizeComplex: 28 }, { next: 'Normal', priority: 10, quick: true })),
  ...linked('Subtitle', paragraph('Subtitle', {}, { font: HEADING_FONT_OTHERS, color: gray(0xa6), spacing: 0.75, size: 14, sizeComplex: 14 }, { next: 'Normal', priority: 11, quick: true })),
  ...linked('Quote', paragraph('Quote', { spaceBefore: 8, align: 'center' }, { italic: true, italicComplex: true, color: gray(0xbf) }, { next: 'Normal', priority: 29, quick: true })),
  ...linked('IntenseQuote', paragraph('Intense Quote', {
    borderTop: line(accent, 0.5, 10), borderBottom: line(accent, 0.5, 10), spaceBefore: 18, spaceAfter: 18, indentStart: 43.2, indentEnd: 43.2, align: 'center',
  }, { italic: true, italicComplex: true, color: accent }, { next: 'Normal', priority: 30, quick: true })),
  ListParagraph: paragraph('List Paragraph', { indentStart: 36, contextualSpacing: true }, {}, { priority: 34, quick: true }),
  IntenseEmphasis: character('Intense Emphasis', { italic: true, italicComplex: true, color: accent }, { priority: 21, quick: true }),
  IntenseReference: character('Intense Reference', { bold: true, boldComplex: true, caps: 'small', color: accent, spacing: 0.25 }, { priority: 32, quick: true }),
};

const small = { size: 10, sizeComplex: 10 };
const contents = (level: number): Style => paragraph(`toc ${level}`, { spaceAfter: 5, ...(level > 1 && { indentStart: 12 * (level - 1) }) }, {}, { next: 'Normal', priority: 39, unhideWhenUsed: true });

export const BUILT_IN_STYLES: Readonly<Record<string, Style>> = {
  ...TEMPLATE_STYLES,
  Hyperlink: character('Hyperlink', { color: { theme: 'hlink' }, underline: 'single' }, { priority: 99, unhideWhenUsed: true }),
  FollowedHyperlink: character('FollowedHyperlink', { color: { theme: 'folHlink' }, underline: 'single' }, { priority: 99, hidden: true, unhideWhenUsed: true }),
  Strong: character('Strong', { bold: true, boldComplex: true }, { priority: 22, quick: true }),
  Emphasis: character('Emphasis', { italic: true, italicComplex: true }, { priority: 20, quick: true }),
  SubtleEmphasis: character('Subtle Emphasis', { italic: true, italicComplex: true, color: gray(0xbf) }, { priority: 19, quick: true }),
  SubtleReference: character('Subtle Reference', { caps: 'small', color: gray(0xa5) }, { priority: 31, quick: true }),
  BookTitle: character('Book Title', { bold: true, boldComplex: true, italic: true, italicComplex: true, spacing: 0.25 }, { priority: 33, quick: true }),
  PlaceholderText: character('Placeholder Text', { color: { rgb: '666666' } }, { priority: 99, hidden: true }),
  PageNumber: character('page number', {}, { priority: 99, hidden: true, unhideWhenUsed: true }),
  LineNumber: character('line number', {}, { priority: 99, hidden: true, unhideWhenUsed: true }),
  NoSpacing: { type: 'paragraph', name: 'No Spacing', priority: 1, quick: true, paragraph: single },
  Caption: paragraph('caption', { spaceAfter: 10, lineSpacing: { multiple: 1 } }, { italic: true, italicComplex: true, color: { theme: 'tx2' }, size: 9, sizeComplex: 9 },
    { next: 'Normal', priority: 35, unhideWhenUsed: true, quick: true }),
  ...linked('Header', paragraph('header', { ...single, tabs: [{ at: 234, align: 'center' }, { at: 468, align: 'end' }] }, {}, { priority: 99, unhideWhenUsed: true })),
  ...linked('Footer', paragraph('footer', { ...single, tabs: [{ at: 234, align: 'center' }, { at: 468, align: 'end' }] }, {}, { priority: 99, unhideWhenUsed: true })),
  ...linked('FootnoteText', paragraph('footnote text', single, small, { priority: 99, hidden: true, unhideWhenUsed: true }), 'Footnote Text Char'),
  FootnoteReference: character('footnote reference', { script: 'super' }, { priority: 99, hidden: true, unhideWhenUsed: true }),
  ...linked('EndnoteText', paragraph('endnote text', single, small, { priority: 99, hidden: true, unhideWhenUsed: true }), 'Endnote Text Char'),
  EndnoteReference: character('endnote reference', { script: 'super' }, { priority: 99, hidden: true, unhideWhenUsed: true }),
  ...linked('CommentText', paragraph('annotation text', { lineSpacing: { multiple: 1 } }, small, { priority: 99, unhideWhenUsed: true }), 'Comment Text Char'),
  CommentReference: character('annotation reference', { size: 8, sizeComplex: 8 }, { priority: 99, hidden: true, unhideWhenUsed: true }),
  TOCHeading: paragraph('TOC Heading', { spaceBefore: 12, spaceAfter: 0, lineSpacing: { multiple: 259 / 240 }, outlineLevel: 9 }, { kerning: 0, size: 16, sizeComplex: 16 },
    { basedOn: 'Heading1', next: 'Normal', priority: 39, unhideWhenUsed: true, quick: true }),
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((level) => [`TOC${level}`, contents(level)])),
  TableofFigures: paragraph('table of figures', { spaceAfter: 0 }, {}, { next: 'Normal', priority: 99, unhideWhenUsed: true }),
  TableofAuthorities: paragraph('table of authorities', { spaceAfter: 0, indentStart: 12, indentFirst: -12 }, {}, { next: 'Normal', priority: 99, hidden: true, unhideWhenUsed: true }),
  TOAHeading: paragraph('toa heading', { spaceBefore: 6 }, { bold: true, boldComplex: true }, { next: 'Normal', priority: 99, hidden: true, unhideWhenUsed: true }),
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((level) => [`Index${level}`, paragraph(`index ${level}`, { spaceAfter: 0, lineSpacing: { multiple: 1 }, indentStart: 12 * level, indentFirst: -12 }, {},
    { next: 'Normal', priority: 99, hidden: true, unhideWhenUsed: true })])),
  Bibliography: paragraph('Bibliography', {}, {}, { next: 'Normal', priority: 37, unhideWhenUsed: true }),
  IndexHeading: paragraph('index heading', {}, { bold: true, boldComplex: true }, { next: 'Index1', priority: 99, hidden: true, unhideWhenUsed: true }),
  TableGrid: { type: 'table', name: 'Table Grid', basedOn: 'TableNormal', priority: 39, paragraph: single, table: grid({ auto: true }) },
  TableGridLight: { type: 'table', name: 'Grid Table Light', basedOn: 'TableNormal', priority: 40, paragraph: single, table: grid(lightGray) },
  PlainTable1: tableStyle('Plain Table 1', 41, grid(lightGray), {
    firstRow: STRONG, lastRow: { ...STRONG, cell: { borders: { top: { ...line(lightGray), style: 'double' } } } }, oddRows: PALE, oddColumns: PALE,
  }),
  PlainTable2: tableStyle('Plain Table 2', 42, { borders: { top: line(gray(0x80)), bottom: line(gray(0x80)) } }, {
    firstRow: { ...STRONG, ...between('bottom') }, lastRow: { ...STRONG, ...between('top') }, oddRows: between('top', 'bottom'), oddColumns: between('start', 'end'), evenColumns: between('start', 'end'),
  }),
  GridTable1Light: tableStyle('Grid Table 1 Light', 46, grid(gray(0x66)), {
    firstRow: { ...STRONG, cell: { borders: { bottom: line(gray(0x99), 1.5) } } }, lastRow: { ...STRONG, cell: { borders: { top: { ...line(gray(0x99), 0.25), style: 'double' } } } },
  }),
  'GridTable4-Accent1': tableStyle('Grid Table 4 Accent 1', 49, grid({ theme: 'accent1', changes: [['themeTint', 0x99 / 255]] }), {
    firstRow: {
      character: { ...STRONG.character, color: { theme: 'bg1' } },
      cell: { borders: { top: line(ACCENT), start: line(ACCENT), bottom: line(ACCENT), end: line(ACCENT), insideHorizontal: NO_LINE, insideVertical: NO_LINE }, ...shaded(ACCENT).cell },
    },
    lastRow: { ...STRONG, cell: { borders: { top: { ...line(ACCENT), style: 'double' } } } },
    oddRows: TINTED, oddColumns: TINTED,
  }),
};

// ---- lists ----

const nine = (level: (index: number) => ListLevel): ListLevel[] => Array.from({ length: 9 }, (_, i) => level(i));
const indent = (index: number, hanging = 18): ParagraphProps => ({ indentStart: 36 * (index + 1), indentFirst: -hanging });

const BULLETS = [{ text: '\uf0b7', font: 'Symbol' }, { text: 'o', font: 'Courier New' }, { text: '\uf0a7', font: 'Wingdings' }];
const NUMBERS = ['decimal', 'lowerLetter', 'lowerRoman'];

export const bulletLevels = (bullets: readonly { readonly text: string; readonly font?: string }[] = BULLETS): ListLevel[] => nine((i) => {
  const { text, font } = bullets[i % bullets.length]!;
  return { start: 1, format: 'bullet', text, align: 'start', paragraph: indent(i), ...(font && { character: { font: { latin: font, other: font, hint: 'eastAsian' } } }) };
});

// 1. a. i. and so on; `text` has % where the number goes: '%)'.
export const numberLevels = (formats: readonly string[] = NUMBERS, text = '%.'): ListLevel[] => nine((i) => {
  const format = formats[i % formats.length]!, roman = format.endsWith('Roman');
  return { start: 1, format, text: text.replace('%', `%${i + 1}`), align: roman ? 'end' : 'start', paragraph: indent(i, roman ? 9 : 18) };
});

// 1. 1.1. 1.1.1. and so on
export const outlineLevels = (): ListLevel[] => nine((i) => ({
  start: 1, format: 'decimal', text: Array.from({ length: i + 1 }, (_, level) => `%${level + 1}.`).join(''), align: 'start',
  paragraph: { indentStart: 18 + 21.6 * i, indentFirst: -(18 + 3.6 * i) },
}));
