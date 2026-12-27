// The values that several kinds of formatting have in common: borders, shading, dates, kinds of numbers.
import type { Color } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import type { BorderLine, Shading } from '../../core/text/properties.ts';
import { NUMBER_FORMATS as FORMATS, PICTURES } from '../doc/values.ts';
import { twipsOf, type Codec, type Mutable, type ReadWord } from './codec.ts';
import type { AnchorPosition } from '../model.ts';
import type { Side, WriteContext } from './context.ts';

export const AUTO: Color = { auto: true };
export const isAuto = (color: Color | undefined): boolean => !color || 'auto' in color;

// Control words for characters in both stories and document variables.
export const CHARACTERS: Readonly<Record<string, string>> = {
  tab: '\t', page: '\f', column: '\x0e', emdash: '—', endash: '–', emspace: '\u2003', enspace: '\u2002', qmspace: '\u2005', bullet: '•',
  lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', zwbo: '\u200b', zwnbo: '\u2060', zwj: '\u200d', zwnj: '\u200c', ltrmark: '\u200e', rtlmark: '\u200f',
};

// ---- places ----

// Of a frame or a table: left and so on, or how far from there. The last that is said counts.
export const placed = ({ relativeTo, ...now }: Partial<AnchorPosition> = {}, said: Partial<AnchorPosition>, usual: AnchorPosition['relativeTo']): AnchorPosition =>
  ({ relativeTo: relativeTo ?? usual, ...(said.relativeTo && now), ...said });

// ---- borders ----

export const NO_BORDER: BorderLine = { style: 'none', width: 0 };

const LINES: Readonly<Record<string, string>> = {
  brdrs: 'single', brdrdb: 'double', brdrdot: 'dotted', brdrdash: 'dashed', brdrdashsm: 'dashSmallGap',
  brdrdashd: 'dotDash', brdrdashdd: 'dotDotDash', brdrdashdot: 'dotDash', brdrdashdotdot: 'dotDotDash', brdrtriple: 'triple',
  brdrtnthsg: 'thinThickSmallGap', brdrthtnsg: 'thickThinSmallGap', brdrtnthtnsg: 'thinThickThinSmallGap', brdrtnthmg: 'thinThickMediumGap',
  brdrthtnmg: 'thickThinMediumGap', brdrtnthtnmg: 'thinThickThinMediumGap', brdrtnthlg: 'thinThickLargeGap', brdrthtnlg: 'thickThinLargeGap',
  brdrtnthtnlg: 'thinThickThinLargeGap', brdrwavy: 'wave', brdrwavydb: 'doubleWave', brdrdashdotstr: 'dashDotStroked', brdremboss: 'threeDEmboss',
  brdrengrave: 'threeDEngrave', brdroutset: 'outset', brdrinset: 'inset', brdrnone: 'none', brdrtbl: 'none', brdrnil: 'none',
};
const NAMES = new Map(Object.entries(LINES).map(([word, style]) => [style, word] as const).reverse());

// What the words after \brdrt and its like do to the line.
type ReadLine = (line: Mutable<BorderLine>, value: number | undefined, color: (index: number) => Color) => void;
export const LINE_WORDS: ReadonlyMap<string, ReadLine> = new Map<string, ReadLine>([
  ...Object.entries(LINES).map(([word, style]): [string, ReadLine] => [word, (line) => { line.style = style; }]),
  ['brdrart', (line, value = 1) => { line.style = PICTURES[value - 1] ?? 'single'; }],
  // Word stores eighths as it reads each word. A later width replaces a hairline or a doubled line.
  ['brdrw', (line, value = 0) => {
    // A 22-inch measure plus one twip is the last Word 2021 accepts. Larger ones behave like zero.
    const eighths = value > 31681 ? 0 : Math.floor(value * 2 / 5);
    line.width = Math.max(2, Math.min(96, eighths)) / 8;
  }],
  ['brdrhair', (line) => { line.style = 'single'; line.width = 0.25; }],
  ['brdrth', (line) => { line.style = 'single'; line.width = (line.width * 2) % 32; }], // the count of eighths is a byte
  ['brdrcf', (line, value = 0, color) => { line.color = color(value); }],
  ['brsp', (line, value = 0) => { line.space = value / 20; }],
  ['brdrsh', (line) => { line.shadow = true; }],
  ['brdrframe', (line) => { line.frame = true; }],
]);

// A missing line width gives six eighths. Only paragraph borders apply the default to pictures
// too, and limit the final width again after a doubling.
export function tidyLine({ style, width, color, space, shadow, frame }: BorderLine, paragraph = false): BorderLine {
  if (style === 'none') return NO_BORDER;
  const size = paragraph ? Math.min(12, width || 0.75) : width;
  return {
    style, width: PICTURES.includes(style) ? size * 8 : size || 0.75, color: color ?? AUTO,
    ...(space && { space }), ...(shadow && { shadow }), ...(frame && { frame }),
  };
}

export function writeLine(line: BorderLine | undefined, word: string, context: WriteContext, none = '\\brdrnone'): string {
  if (!line) return '';
  if (line.style === 'none') return `\\${word}${none}`;
  const picture = PICTURES.indexOf(line.style);
  const stroke = picture < 0 ? `\\${NAMES.get(line.style) ?? 'brdrs'}\\brdrw${twipsOf(line.width)}`
    : `\\brdrart${picture + 1}${line.width ? `\\brdrw${twipsOf(line.width / 8)}` : ''}`;
  return `\\${word}${stroke}`
    + `${line.space ? `\\brsp${twipsOf(line.space)}` : ''}${line.shadow ? '\\brdrsh' : ''}${line.frame ? '\\brdrframe' : ''}\\brdrcf${context.color(line.color)}`;
}

// A word that says which side is next. \box is all four of a paragraph's.
export function border<P>(on: Side['on'], key: keyof P & string, word: string, also: readonly string[] = []): Codec<P> {
  const side: Side = { on, get: (props) => props[key], set: (props, line) => { props[key] = line; } };
  return {
    words: Object.fromEntries([word, ...also].map((name): [string, ReadWord<P>] => [name, (props, _, context) => {
      delete props[key];
      context.side = side;
    }])),
    write: (props, context) => writeLine(props[key] as BorderLine | undefined, word, context),
  };
}

// One of the borders of an object of borders, as tables and sections have them.
export const innerSide = (on: Side['on'], key: string): Side => ({
  on,
  get: (props) => props.borders?.[key],
  set: (props, line) => {
    const { [key]: _, ...others } = props.borders ?? {};
    props.borders = line ? { ...others, [key]: line } : others;
  },
});

// ---- shading ----

// In hundredths of a percent.
const PERCENTS = [5, 10, 12, 15, 20, 25, 30, 35, 37, 40, 45, 50, 55, 60, 62, 65, 70, 75, 80, 85, 87, 90, 95];
const exact = (percent: number): number => (percent === 12 || percent === 37 || percent === 62 || percent === 87 ? percent + 0.5 : percent) * 100;
const STRIPES: Readonly<Record<string, string>> = {
  bghoriz: 'thinHorzStripe', bgvert: 'thinVertStripe', bgfdiag: 'thinReverseDiagStripe', bgbdiag: 'thinDiagStripe', bgcross: 'thinHorzCross',
  bgdcross: 'thinDiagCross', bgdkhoriz: 'horzStripe', bgdkhor: 'horzStripe', bgdkvert: 'vertStripe', bgdkfdiag: 'reverseDiagStripe', bgdkbdiag: 'diagStripe',
  bgdkcross: 'horzCross', bgdkdcross: 'diagCross',
};

export function patternOf(shade: number): string | undefined {
  if (shade <= 0) return undefined;
  if (shade >= 10000) return 'solid';
  const nearest = PERCENTS.reduce((best, percent) => (Math.abs(exact(percent) - shade) < Math.abs(exact(best) - shade) ? percent : best));
  return `pct${nearest}`;
}

export interface ShadingWords {
  readonly prefix: string;                 // of the words for stripes: 'ch' in \chbghoriz
  readonly shade: string;
  readonly fill: string;
  readonly color: string;
  readonly also?: Readonly<Record<string, 'shade' | 'fill' | 'color'>>;
}

export function shading<P>(key: keyof P & string, names: ShadingWords, dark = 'bgdkhor'): Codec<P> {
  const change = (props: Mutable<P>, part: Partial<Shading>): void => { (props as Record<string, unknown>)[key] = { ...(props[key] as Shading | undefined), ...part }; };
  const readers = {
    shade: (props: Mutable<P>, value = 0) => change(props, { pattern: patternOf(value) }),
    fill: (props, value = 0, context) => change(props, { fill: context.color(value) }),
    color: (props, value = 0, context) => change(props, { color: context.color(value) }),
  } satisfies Record<string, ReadWord<P>>;
  return {
    words: {
      [names.shade]: readers.shade, [names.fill]: readers.fill, [names.color]: readers.color,
      ...Object.fromEntries(Object.entries(names.also ?? {}).map(([word, kind]) => [word, readers[kind]])),
      ...Object.fromEntries(Object.entries(STRIPES).map(([word, pattern]): [string, ReadWord<P>] => [names.prefix + word, (props) => change(props, { pattern })])),
    },
    write(props, context) {
      const value = props[key] as Shading | undefined;
      if (!value) return '';
      const { pattern, fill, color } = value;
      const stripe = Object.keys(STRIPES).find((word) => entryOf(STRIPES, word) === pattern && (word !== 'bgdkhor' && word !== 'bgdkhoriz' || word === dark));
      const percent = /^pct(\d+)$/.exec(pattern ?? '')?.[1];
      return (stripe ? `\\${names.prefix}${stripe}` : `\\${names.shade}${pattern === 'solid' ? 10000 : percent ? exact(Number(percent)) : 0}`)
        + `\\${names.color}${context.color(color)}\\${names.fill}${context.color(fill)}`;
    },
  };
}

// Without what goes without saying. Undefined: there is none.
export function tidyShading(value: Shading | undefined): Shading | undefined {
  if (!value) return undefined;
  const { fill, pattern, color } = value;
  if (!pattern && isAuto(fill)) return undefined;
  return { fill: fill ?? AUTO, ...(pattern && { pattern }), ...(color && !isAuto(color) && { color }) };
}

// ---- kinds of numbers ----

// By the endings of the words for page numbers and notes: \pgnucrm, \ftnnruc. What is written comes first.
export const NOTE_FORMATS: Readonly<Record<string, string>> = {
  ar: 'decimal', alc: 'lowerLetter', auc: 'upperLetter', rlc: 'lowerRoman', ruc: 'upperRoman', chi: 'chicago', chosung: 'chosung', cnum: 'decimalEnclosedCircle',
  dbnum: 'ideographDigital', dbnumd: 'japaneseCounting', dbnumt: 'japaneseLegal', dbnumk: 'japaneseDigitalTenThousand', dbar: 'decimalFullWidth',
  ganada: 'ganada', gbnum: 'decimalEnclosedFullstop', gbnumd: 'decimalEnclosedParen', gbnuml: 'decimalEnclosedCircleChinese', gbnumk: 'ideographEnclosedCircle',
  zodiac: 'ideographTraditional', zodiacd: 'ideographZodiac', zodiacl: 'ideographZodiacTraditional',
};
export const PAGE_FORMATS: Readonly<Record<string, string>> = {
  dec: 'decimal', ucrm: 'upperRoman', lcrm: 'lowerRoman', ucltr: 'upperLetter', lcltr: 'lowerLetter', bidia: 'hebrew1', bidib: 'hebrew2', chosung: 'chosung',
  cnum: 'decimalEnclosedCircle', dbnum: 'ideographDigital', dbnumd: 'japaneseCounting', dbnumt: 'japaneseLegal', dbnumk: 'japaneseDigitalTenThousand',
  decd: 'decimalFullWidth', ganada: 'ganada', gbnum: 'decimalEnclosedFullstop', gbnumd: 'decimalEnclosedParen', gbnuml: 'decimalEnclosedCircleChinese',
  gbnumk: 'ideographEnclosedCircle', zodiac: 'ideographTraditional', zodiacd: 'ideographZodiac', zodiacl: 'ideographZodiacTraditional', hindia: 'hindiVowels',
  hindib: 'hindiConsonants', hindic: 'hindiNumbers', hindid: 'hindiCounting', thaia: 'thaiLetters', thaib: 'thaiNumbers', thaic: 'thaiCounting',
  vieta: 'vietnameseCounting', id: 'numberInDash',
};
export const formatOfNumber = (code: number): string => FORMATS.read(code) ?? 'decimal';
export const numberOfFormat = (format: string): number => FORMATS.write(format) ?? 0;
