// Paragraph formatting.
import { entryOf } from '../../core/entries.ts';
import type { Alignment, LineSpacing, ParagraphProps, Shading, Spacing, TabStop } from '../../core/text/properties.ts';
import { validOutlineLevel, type AnchorPosition, type FrameProps } from '../model.ts';
import { flag, oneOf, pair, reading, twipsOf, wordsOf, writeProps, type Codec, type Mutable, type ReadWord } from './codec.ts';
import { revisionOf } from './character.ts';
import type { OldNumber } from './old-lists.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { border, placed, shading, tidyLine, tidyShading } from './values.ts';
import { writeDate } from '../doc/values.ts';

// What the file has said since \pard. Lengths that are only right together are kept as they come, in twips.
export interface RawParagraph extends ParagraphProps {
  readonly left?: number;                  // \li, \ri: of the page
  readonly right?: number;
  readonly before?: number;                // \lin, \rin: in the direction of the text
  readonly after?: number;
  readonly line?: number;                  // \sl, \slmult
  readonly lineMultiple?: boolean;
  readonly inTable?: boolean;
  readonly depth?: number;                 // \itap
  readonly listNumber?: number;
  readonly listLevel?: number;
  readonly nextTab?: Omit<TabStop, 'at'>;
  readonly dropCap?: FrameProps['dropCap'];
  readonly frame?: Mutable<FrameProps>;
  readonly changedBy?: number;
  readonly changedAt?: number;
  readonly was?: RawParagraph;
  readonly numbering?: OldNumber | null;   // which old-lists.ts makes a list of
}
type Raw = Mutable<RawParagraph>;

const twips = (key: 'indentFirst' | 'spaceBefore' | 'spaceAfter', word: string): Codec<RawParagraph> => ({
  words: { [word]: (props, value = 0) => { if (props[key] !== 'auto' && typeof props[key] !== 'object') props[key] = value / 20; } },
  write: (props) => (typeof props[key] === 'number' ? `\\${word}${twipsOf(props[key])}` : ''),
});
const raw = (key: 'left' | 'right' | 'before' | 'after' | 'line' | 'depth' | 'listNumber' | 'listLevel' | 'changedBy' | 'changedAt', word: string): Codec<RawParagraph> =>
  reading<RawParagraph>({ [word]: (props, value = 0) => { props[key] = value; } });

// Hundredths of a character, or of a line.
const chars = (key: 'indentStartChars' | 'indentEndChars' | 'indentFirstChars', word: string): Codec<RawParagraph> => ({
  words: { [word]: (props, value = 0) => { props[key] = value / 100; } },
  write: (props) => (props[key] === undefined ? '' : `\\${word}${Math.round(props[key] * 100)}`),
});
const space = (key: 'spaceBefore' | 'spaceAfter', inLines: string, automatic: string): Codec<RawParagraph> => ({
  words: {
    [inLines]: (props, value = 0) => { if (value && props[key] !== 'auto') props[key] = { lines: value / 100 }; },
    [automatic]: (props, value) => { if (value !== 0) props[key] = 'auto'; },
  },
  write: (props) => {
    const now: Spacing | undefined = props[key];
    return now === 'auto' ? `\\${automatic}1` : typeof now === 'object' ? `\\${inLines}${Math.round(now.lines * 100)}` : '';
  },
});

const LINE = 240;                          // twips a line is counted as
const lineSpacing: Codec<RawParagraph> = {
  words: { sl: (props, value = 0) => { props.line = value; }, slmult: (props, value) => { props.lineMultiple = value !== 0; } },
  write: ({ lineSpacing: now }) => (!now ? '' : 'multiple' in now ? `\\sl${Math.round(now.multiple * LINE)}\\slmult1`
    : 'atLeast' in now ? `\\sl${twipsOf(now.atLeast)}\\slmult0` : `\\sl${-twipsOf(now.exactly)}\\slmult0`),
};

// ---- tabs ----

const TAB_ALIGN = { tql: 'start', tqr: 'end', tqc: 'center', tqdec: 'decimal' } as const;
const LEADERS = { tldot: 'dot', tlmdot: 'middleDot', tlhyph: 'hyphen', tlul: 'underscore', tlth: 'heavy', tleq: 'dot' } as const;
const addTab = (props: Raw, tab: TabStop): void => {
  props.tabs = [...(props.tabs ?? []).filter(({ at }) => at !== tab.at), tab];
  delete props.nextTab;
};
const tabs: Codec<RawParagraph> = {
  words: {
    ...Object.fromEntries(Object.entries(TAB_ALIGN).map(([word, align]): [string, ReadWord<RawParagraph>] => [word, (props) => { props.nextTab = { ...props.nextTab, align }; }])),
    ...Object.fromEntries(Object.entries(LEADERS).map(([word, leader]): [string, ReadWord<RawParagraph>] => [word, (props) => { props.nextTab = { ...props.nextTab, leader }; }])),
    tx: (props, value = 0) => addTab(props, { at: value / 20, align: 'start', ...props.nextTab }),
    tb: (props, value = 0) => addTab(props, { at: value / 20, align: 'bar' }),
    jclisttab: () => {},                   // the tab after a number, which is one like any other
  },
  write: ({ tabs: now = [] }) => now.filter(({ align }) => align !== 'clear').map(({ at, align, leader }) => {
    if (align === 'bar') return `\\tb${twipsOf(at)}`;
    const word = Object.entries(TAB_ALIGN).find(([, value]) => value === align)?.[0], lead = Object.entries(LEADERS).find(([, value]) => value === leader)?.[0];
    return `${word && word !== 'tql' ? `\\${word}` : ''}${lead ? `\\${lead}` : ''}\\tx${twipsOf(at)}`;
  }).join(''),
};

// ---- frames ----

type X = 'left' | 'center' | 'right' | 'inside' | 'outside';
type Y = 'top' | 'center' | 'bottom' | 'inside' | 'outside';
const POSITIONS_X: Readonly<Record<string, X>> = { posxl: 'left', posxc: 'center', posxr: 'right', posxi: 'inside', posxo: 'outside' };
const POSITIONS_Y: Readonly<Record<string, Y>> = { posyt: 'top', posyc: 'center', posyb: 'bottom', posyin: 'inside', posyout: 'outside' };
const FROM_X = { phcol: 'column', phmrg: 'margin', phpg: 'page' } as const, FROM_Y = { pvmrg: 'margin', pvpara: 'paragraph', pvpg: 'page' } as const;
const WRAPS: Readonly<Record<string, NonNullable<FrameProps['wrap']>>> = { wrapdefault: 'auto', wraparound: 'around', wraptight: 'tight', wrapthrough: 'through', nowrap: 'notBeside', overlay: 'none' };

const inFrame = (change: (frame: Mutable<FrameProps>, value: number) => void): ReadWord<RawParagraph> => (props, value = 0) => {
  const frame = { ...props.frame };
  change(frame, value);
  props.frame = frame;
};
const place = (side: 'x' | 'y', change: (value: number) => Partial<AnchorPosition>): ReadWord<RawParagraph> => inFrame((frame, value) => {
  frame[side] = placed(frame[side], change(value), side === 'x' ? 'column' : 'margin');
});
const each = <T>(table: Readonly<Record<string, T>>, read: (value: T) => ReadWord<RawParagraph>): Record<string, ReadWord<RawParagraph>> =>
  Object.fromEntries(Object.entries(table).map(([word, value]) => [word, read(value)]));

const frame: Codec<RawParagraph> = {
  words: {
    absw: inFrame((frame, value) => { if (value) frame.width = value / 20; }),
    absh: inFrame((frame, value) => { if (value) frame.height = { points: Math.abs(value) / 20, rule: value < 0 ? 'exactly' : 'atLeast' }; }),
    ...each(FROM_X, (relativeTo) => place('x', () => ({ relativeTo }))),
    ...each(FROM_Y, (relativeTo) => place('y', () => ({ relativeTo }))),
    posx: place('x', (value) => ({ offset: value / 20 })),
    posnegx: place('x', (value) => ({ offset: value / 20 })),
    posy: place('y', (value) => ({ offset: value / 20 })),
    posnegy: place('y', (value) => ({ offset: value / 20 })),
    ...each(POSITIONS_X, (align) => place('x', () => ({ align }))),
    ...each(POSITIONS_Y, (align) => place('y', () => ({ align }))),
    posyil: inFrame((frame) => { delete frame.y; }),
    dxfrtext: inFrame((frame, value) => { if (value) frame.marginX = frame.marginY = value / 20; }),
    dfrmtxtx: inFrame((frame, value) => { if (value) frame.marginX = value / 20; else delete frame.marginX; }),
    dfrmtxty: inFrame((frame, value) => { if (value) frame.marginY = value / 20; else delete frame.marginY; }),
    ...each(WRAPS, (wrap) => inFrame((frame) => { frame.wrap = wrap; })),
    dropcapli: inFrame((frame, value) => { frame.lines = value; frame.dropCap ??= 'drop'; }),
    dropcapt: inFrame((frame, value) => { frame.dropCap = value === 2 ? 'margin' : 'drop'; }),
    abslock: inFrame((frame, value) => { if (value !== 0) frame.locked = true; }),
  },
  write({ frame: now }) {
    if (!now) return '';
    const { width, height, x, y, marginX, marginY, wrap, dropCap, lines, locked } = now;
    const find = <T>(table: Readonly<Record<string, T>>, value: T | undefined): string => {
      const word = Object.keys(table).find((name) => entryOf(table, name) === value);
      return word ? `\\${word}` : '';
    };
    const at = (position: AnchorPosition | undefined, words: Readonly<Record<string, string>>, axis: 'x' | 'y'): string =>
      (!position ? '' : position.align ? find<string | undefined>(words, position.align) : position.offset === undefined ? '' : `\\${position.offset < 0 ? 'posneg' : 'pos'}${axis}${twipsOf(position.offset)}`);
    return (width ? `\\absw${twipsOf(width)}` : '') + (height ? `\\absh${(height.rule === 'exactly' ? -1 : 1) * twipsOf(height.points)}` : '')
      + (x ? find<string>(FROM_X, x.relativeTo) + at(x, POSITIONS_X, 'x') : '') + (y ? find<string>(FROM_Y, y.relativeTo) + at(y, POSITIONS_Y, 'y') : '')
      + (marginX || marginY ? `\\dxfrtext${twipsOf(marginX ?? 0)}\\dfrmtxtx${twipsOf(marginX ?? 0)}\\dfrmtxty${twipsOf(marginY ?? 0)}` : '')
      + find(WRAPS, wrap) + (dropCap ? `\\dropcapli${lines ?? 1}\\dropcapt${dropCap === 'margin' ? 2 : 1}` : '') + (locked ? '\\abslock1' : '');
  },
};
// A frame is one if it says where it is, how large, or what goes around it. As in .doc, \phcol\posxl and \pvmrg\posyil are where
// a paragraph is anyway: Word writes them where a style has a frame and the paragraph none.
const isPlace = (at: AnchorPosition | undefined, usual: AnchorPosition['relativeTo']): boolean => !!at && (at.relativeTo !== usual || at.offset !== undefined || (at.align ?? 'left') !== 'left');
const isFrame = ({ width, height, x, y, dropCap, wrap = 'auto' }: FrameProps): boolean => !!(width || height || dropCap || wrap !== 'auto' || isPlace(x, 'column') || isPlace(y, 'margin'));

// ---- all of them ----

const OUTLINE_NONE = 9;
const shades = shading<RawParagraph>('shading', { prefix: '', shade: 'shading', fill: 'cbpat', color: 'cfpat' }, 'bgdkhoriz');

const box: Codec<RawParagraph> = reading<RawParagraph>({
  box: (props, _, context) => {
    const sides = ['borderTop', 'borderBottom', 'borderStart', 'borderEnd'] as const;
    for (const side of sides) delete props[side];
    context.side = { on: 'paragraph', get: (now) => now.borderTop, set: (now, line) => { for (const side of sides) now[side] = line; } };
  },
});

const CODECS: readonly Codec<RawParagraph>[] = [
  { words: { s: (props, value = 0, context) => { props.style = context.style(value, 'paragraph'); } } },
  oneOf<RawParagraph, 'align'>('align', {
    ql: 'left', qc: 'center', qr: 'right', qj: 'justify', qd: 'distribute', qk0: 'justifyLow', qk10: 'justifyMedium', qk20: 'justifyHigh', qt: 'thaiDistribute',
  }),
  reading<RawParagraph>({ qk: (props, value = 0) => { props.align = value >= 20 ? 'justifyHigh' : value >= 10 ? 'justifyMedium' : 'justifyLow'; } }),
  pair('rtl', 'rtlpar', 'ltrpar'),
  raw('left', 'li'), raw('right', 'ri'), raw('before', 'lin'), raw('after', 'rin'),
  twips('indentFirst', 'fi'),
  chars('indentFirstChars', 'cufi'), chars('indentStartChars', 'culi'), chars('indentEndChars', 'curi'),
  flag('mirrorIndents', 'indmirror'),
  twips('spaceBefore', 'sb'), twips('spaceAfter', 'sa'),
  space('spaceBefore', 'lisb', 'sbauto'), space('spaceAfter', 'lisa', 'saauto'),
  lineSpacing,
  flag('contextualSpacing', 'contextualspace'),
  pair('keepLines', 'keep'), pair('keepWithNext', 'keepn'), pair('pageBreakBefore', 'pagebb'),
  pair('widowControl', 'widctlpar', 'nowidctlpar'),
  pair('suppressLineNumbers', 'noline'),
  { words: { hyphpar: (props, value) => { props.suppressHyphens = value === 0; } }, write: ({ suppressHyphens }) => (suppressHyphens === undefined ? '' : `\\hyphpar${suppressHyphens ? 0 : 1}`) },
  { words: {
      outlinelevel: (props, value = OUTLINE_NONE) => { if (validOutlineLevel(value) !== undefined) props.outlineLevel = value; },
      level: (props, value) => { if (value && value > 0) props.outlineLevel ??= Math.min(OUTLINE_NONE, value - 1); },
    },
    write: ({ outlineLevel }) => (validOutlineLevel(outlineLevel) === undefined ? '' : `\\outlinelevel${outlineLevel}`) },
  oneOf<RawParagraph, 'verticalAlign'>('verticalAlign', { faauto: 'auto', fahang: 'top', facenter: 'center', faroman: 'baseline', favar: 'bottom', fafixed: 'bottom' }),
  pair('snapToGrid', undefined, 'nosnaplinegrid'),
  pair('adjustRightIndent', 'adjustright'),
  pair('autoSpaceLatin', 'aspalpha'), pair('autoSpaceNumbers', 'aspnum'),
  pair('eastAsianLineBreak', undefined, 'nocwrap'), pair('wordWrap', undefined, 'nowwrap'), pair('hangingPunctuation', undefined, 'nooverflow'),
  border<RawParagraph>('paragraph', 'borderTop', 'brdrt'), border<RawParagraph>('paragraph', 'borderStart', 'brdrl'), border<RawParagraph>('paragraph', 'borderBottom', 'brdrb'),
  border<RawParagraph>('paragraph', 'borderEnd', 'brdrr'), border<RawParagraph>('paragraph', 'borderBetween', 'brdrbtw'), border<RawParagraph>('paragraph', 'borderBar', 'brdrbar'),
  box,
  shades,
  tabs,
  frame,
  { words: { absnoovrlp: (props, value = 0) => { props.suppressOverlap = value !== 0; } },
    write: ({ suppressOverlap }) => (suppressOverlap === undefined ? '' : '\\absnoovrlp' + Number(suppressOverlap)) },
  oneOf<RawParagraph, 'frameDirection'>('frameDirection', {
    frmtxlrtb: 'horizontal', frmtxtbrl: 'down', frmtxbtlr: 'up', frmtxlrtbv: 'horizontalRotated', frmtxtbrlv: 'eastAsian',
  }),
  { words: { intbl: (props, value) => { props.inTable = value !== 0; } } },
  raw('depth', 'itap'), raw('listNumber', 'ls'), raw('listLevel', 'ilvl'), raw('changedBy', 'prauth'), raw('changedAt', 'prdate'),
];

export const PARAGRAPH_WORDS: ReadonlyMap<string, ReadWord<RawParagraph>> = wordsOf(CODECS);

// What the file said, in the model's words. In RTF left is left, whatever the direction of the text.
export function paragraphOf(raw: RawParagraph, context: ReadContext): ParagraphProps {
  const {
    left, right, before, after, line, lineMultiple, inTable: _1, depth: _2, listNumber: _3, listLevel: _4, nextTab: _5, dropCap: _6, frame, changedBy, changedAt, was, numbering: _7,
    align, tabs, shading: shade, style, ...rest
  } = raw;
  const { rtl } = rest;
  const start = before ?? (rtl ? right : left), end = after ?? (rtl ? left : right);
  const spacing = lineSpacingOf(line, lineMultiple), tidy = tidyShading(shade as Shading | undefined);
  const result: Mutable<ParagraphProps> = {
    ...rest,
    ...(style !== undefined && { style }),
    ...(align && { align: rtl ? OTHER_SIDE[align] ?? align : LOGICAL[align] ?? align }),
    ...(start !== undefined && { indentStart: start / 20 }),
    ...(end !== undefined && { indentEnd: end / 20 }),
    ...(spacing && { lineSpacing: spacing }),
    ...(tabs && { tabs: tabs.toSorted((a, b) => a.at - b.at) }),
    ...(tidy && { shading: tidy }),
    ...(frame && isFrame(frame) && { frame }),
    ...(changedBy !== undefined && { formatChange: { ...revisionOf(changedBy, changedAt, context), before: was ? paragraphOf(was, context) : {} } }),
  };
  for (const key of ['borderTop', 'borderBottom', 'borderStart', 'borderEnd', 'borderBetween', 'borderBar'] as const) if (result[key]) result[key] = tidyLine(result[key], true);
  if (rtl) [result.borderStart, result.borderEnd] = [result.borderEnd, result.borderStart];
  for (const key of ['borderStart', 'borderEnd'] as const) if (!result[key]) delete result[key];
  return result;
}
const LOGICAL: Readonly<Partial<Record<Alignment, Alignment>>> = { left: 'start', right: 'end' };
const OTHER_SIDE: Readonly<Partial<Record<Alignment, Alignment>>> = { left: 'end', right: 'start' };

function lineSpacingOf(line: number | undefined, multiple: boolean | undefined): LineSpacing | undefined {
  if (!line) return line === undefined ? undefined : { multiple: 1 };
  if (line < 0) return { exactly: -line / 20 };
  return multiple ? { multiple: line / LINE } : { atLeast: line / 20 };
}

export function writeParagraph(props: ParagraphProps, context: WriteContext): string {
  const { rtl, indentStart, indentEnd, borderStart, borderEnd, align, formatChange } = props;
  const number = props.style === undefined ? undefined : context.style(props.style);
  const physical: RawParagraph = {
    ...props,
    ...(align && { align: (Object.keys(LOGICAL) as Alignment[]).find((side) => (rtl ? OTHER_SIDE : LOGICAL)[side] === align) ?? align }),
    ...(rtl && { borderStart: borderEnd, borderEnd: borderStart }),
  } as RawParagraph;
  const say = (word: string, points: number | undefined): string => (points === undefined ? '' : `\\${word}${twipsOf(points)}`);
  const indents = say('li', rtl ? indentEnd : indentStart) + say('ri', rtl ? indentStart : indentEnd) + say('lin', indentStart) + say('rin', indentEnd);
  return `${number === undefined ? '' : `\\s${number}`}${writeProps(physical, CODECS, context)}${indents}`
    + `${formatChange ? `\\prauth${context.author(formatChange.author)}\\prdate${writeDate(formatChange.date) | 0}` : ''}`;
}
