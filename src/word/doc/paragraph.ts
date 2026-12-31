// Paragraph properties ([MS-DOC] 2.6.2). Frames are spread over many of them, and so is where a paragraph is in a table.
import type { Reader } from '../../core/image/reader.ts';
import { NO_LIST, type Alignment, type BorderLine, type ParagraphProps, type Spacing, type TabStop } from '../../core/text/properties.ts';
import { validOutlineLevel, type AnchorPosition, type FrameProps } from '../model.ts';
import type { Bytes } from './bytes.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { extra, extraFlag } from './extra.ts';
import { TEXT_FLOWS } from './section.ts';
import {
  applyPrls, changesOf, choice, codecs, flag, i16, LONGEST, measure, oneOf, POSITIVE, property, reset, u16, without, writePrl, writeProps, type Codec, type Codecs, type Mutable,
  type Prl,
} from './sprm.ts';
import {
  readBorder, readBorder80, readChange, readShading, readShading80, writeBorder, writeBorder80, writeChange, writeShading, writeShading80,
} from './values.ts';

export interface RawParagraph extends ParagraphProps {
  readonly isInRtl?: boolean;              // written right to left where it does not say so itself: its style does
  readonly listId?: number;                // LFO, from 1. 0: none
  readonly listLevel?: number;
  readonly isOfLevel?: boolean;            // what a level of a list says: its tab is a list tab
  readonly linesBefore?: number;           // hundredths of a line
  readonly linesAfter?: number;
  readonly autoBefore?: boolean;
  readonly autoAfter?: boolean;
  // Frames. Below zero and zero x and y are words, others are one more than the distance.
  readonly frameX?: number;
  readonly frameY?: number;
  readonly frameWidth?: number;
  readonly frameHeight?: number;           // the highest bit: at least
  readonly frameAnchors?: number;
  readonly frameWrap?: FrameProps['wrap'];
  readonly frameMarginX?: number;
  readonly frameMarginY?: number;
  readonly frameLocked?: boolean;
  readonly dropCap?: number;
  // Tables.
  readonly inTable?: boolean;
  readonly isRowEnd?: boolean;
  readonly depth?: number;
  readonly isInnerCell?: boolean;
  readonly isInnerRowEnd?: boolean;
}

// ---- tabs ----

const TAB_ALIGNMENTS = choice<NonNullable<TabStop['align']>>({ 0: 'start', 1: 'center', 2: 'end', 3: 'decimal', 4: 'bar', 6: 'start' }), LIST_TAB = 6, CLOSE = 25;
const TAB_LEADERS = choice<NonNullable<TabStop['leader']>>({ 0: 'none', 1: 'dot', 2: 'hyphen', 3: 'underscore', 4: 'heavy', 5: 'middleDot', 7: 'none' });

// Stops taken away, then stops added. `close`: also how near to a stop one has to be to be taken away with it. So it is in
// the levels of lists, and nowhere else.
const tabs = (close: boolean): Codec<RawParagraph> => ({
  read(value, props) {
    const cleared = value.list(value.u8(), 2, (reader) => reader.i16());
    if (close) value.skip(cleared.length * 2);
    const added = value.list(value.u8(), 2, (reader) => reader.i16());
    const stops = new Map((props.tabs ?? []).map((stop) => [stop.at, stop]));
    for (const at of cleared) stops.set(at / 20, { at: at / 20, align: 'clear' });
    for (const at of added) {
      const bits = value.u8(), align = TAB_ALIGNMENTS.read(bits & 7) ?? 'start', leader = TAB_LEADERS.read((bits >> 3) & 7) ?? 'none';
      stops.set(at / 20, { at: at / 20, ...(align !== 'start' && { align }), ...(leader !== 'none' && { leader }) });
    }
    props.tabs = [...stops.values()].sort((a, b) => a.at - b.at);
  },
  write({ tabs: stops, isOfLevel = false }) {
    if (!stops?.length || isOfLevel !== close) return undefined;
    // Word requires strictly ascending, distinct positions, even when rounding to twips makes two stops coincide.
    const positions = new Map<number, TabStop>();
    for (const stop of stops) positions.set(Math.max(-LONGEST, Math.min(LONGEST, Math.round(stop.at * 20))), stop);
    const ordered = [...positions].sort(([a], [b]) => a - b);
    const cleared = ordered.filter(([, { align }]) => align === 'clear').slice(0, 64), added = ordered.filter(([, { align }]) => align !== 'clear').slice(0, 64);
    return [
      cleared.length, ...cleared.flatMap(([at]) => u16(at)), ...(close ? cleared.flatMap(() => i16(CLOSE)) : []), added.length, ...added.flatMap(([at]) => u16(at)),
      ...added.map(([, { align = 'start', leader }]) => (align === 'start' && isOfLevel ? LIST_TAB : TAB_ALIGNMENTS.write(align) ?? 0) | ((TAB_LEADERS.write(leader ?? 'none') ?? 0) << 3)),
    ];
  },
});

// ---- the values of some ----

const ALIGNMENTS = choice<Alignment>({
  0: 'start', 1: 'center', 2: 'end', 3: 'justify', 4: 'distribute', 5: 'justifyMedium', 7: 'justifyHigh', 8: 'justifyLow', 9: 'thaiDistribute',
});
// The left and right of old versions are those of the page, in newer ones the side where the text starts and the other.
const turned = (align: Alignment | undefined, rtl: boolean | undefined): Alignment | undefined =>
  (!rtl ? align : align === 'start' ? 'end' : align === 'end' ? 'start' : align);
const alignment80: Codec<RawParagraph> = {
  read(value, props) {
    const align = turned(ALIGNMENTS.read(value.u8()), props.rtl);
    if (align) props.align = align;
  },
  write({ align, isInRtl, rtl = isInRtl }) {
    if (align === undefined) return undefined;
    if (align === 'left' || align === 'right') return [align === 'left' ? 0 : 2];
    const code = ALIGNMENTS.write(turned(align, rtl)) ?? 0;
    return [code > 5 ? 3 : code];
  },
};
// Left and right of the page by the direction of the text. Word 2021 does not look at the old property alone.
const alignment: Codec<RawParagraph> = {
  ...property<RawParagraph, 'align'>('align', (value) => ALIGNMENTS.read(value.u8())),
  write: ({ align, isInRtl, rtl = isInRtl }) => align && [ALIGNMENTS.write(align === 'left' || align === 'right' ? ((align === 'left') === !rtl ? 'start' : 'end') : align) ?? 0],
};

const indent80 = (side: 'left' | 'right'): Codec<RawParagraph> => {
  const key = (rtl: boolean | undefined) => ((side === 'left') === !rtl ? 'indentStart' : 'indentEnd');
  return {
    read(value, props) { props[key(props.rtl)] = value.i16() / 20; },
    write(props) {
      const indent = props[key(props.rtl ?? props.isInRtl)];
      return indent === undefined ? undefined : i16(indent * 20);
    },
  };
};

const lineSpacing: Codec<RawParagraph> = property('lineSpacing', (value) => {
  // Less than nothing is an exact height, whatever is said about multiples ([MS-DOC] 2.9.146).
  const line = value.i16(), multiple = value.u16() === 1;
  return line < 0 ? { exactly: -line / 20 } : multiple ? (line ? { multiple: line / 240 } : undefined) : { atLeast: line / 20 };
}, (spacing) => ('multiple' in spacing ? [...i16(spacing.multiple * 240), 1, 0]
  : [...i16('exactly' in spacing ? -spacing.exactly * 20 : spacing.atLeast * 20), 0, 0]));

const number = <K extends 'listId' | 'linesBefore' | 'linesAfter' | 'frameX' | 'frameY' | 'frameWidth' | 'frameHeight' | 'frameAnchors' | 'dropCap' | 'depth'>(
  key: K, size: 1 | 2 | 4, signed = true,
): Codec<RawParagraph> => property<RawParagraph, K>(key, (value) => (size === 1 ? value.u8() : size === 4 ? value.i32() : signed ? value.i16() : value.u16()) as RawParagraph[K],
  (value) => { const bits = value as number; return size === 1 ? [bits] : size === 2 ? (signed ? i16 : u16)(bits) : [...u16(bits), ...u16(bits >> 16)]; });

type BorderKey = 'borderTop' | 'borderStart' | 'borderBottom' | 'borderEnd' | 'borderBetween' | 'borderBar';
const border80 = (key: BorderKey): Codec<RawParagraph> => property<RawParagraph, BorderKey>(key, readBorder80, (line, context) => writeBorder80(line as BorderLine, context));
const border = (key: BorderKey): Codec<RawParagraph> => property<RawParagraph, BorderKey>(key, readBorder, (line, context) => writeBorder(line as BorderLine, context));

// What a paragraph style does not take away: where the paragraph is in tables.
const LASTING: ReadonlySet<string> = new Set<keyof RawParagraph>(['inTable', 'isRowEnd', 'depth', 'isInnerCell', 'isInnerRowEnd', 'rtl']);

export const PARAGRAPH: Codecs<RawParagraph> = codecs<RawParagraph>(
  [0x4600, {
    read(value, props, context) {
      const id = context.styles[value.u16()];
      reset(props, LASTING);
      if (id !== undefined) props.style = id;
    },
  }],
  [0x2416, flag('inTable')],
  [0x2417, flag('isRowEnd')],
  [0x6649, number('depth', 4)],
  [0x664a, { read(value, props) { props.depth = Math.max(0, (props.depth ?? (props.inTable ? 1 : 0)) + value.i32()); } }],
  [0x244b, flag('isInnerCell')],
  [0x244c, flag('isInnerRowEnd')],
  [0x2441, flag('rtl')],
  [0x2405, flag('keepLines')],
  [0x2406, flag('keepWithNext')],
  [0x2407, flag('pageBreakBefore')],
  [0x260a, property('listLevel', (value) => value.u8(), (level) => [Math.max(0, Math.min(8, level))])],
  [0x460b, number('listId', 2)],
  [0x240c, flag('suppressLineNumbers')],
  [0xc60d, tabs(false)],
  [0xc615, tabs(true)],
  [0x2403, alignment80],
  [0x2461, alignment],
  [0x840e, indent80('right')],
  [0x840f, indent80('left')],
  [0x4610, { read(value, props) { props.indentStart = Math.max(0, (props.indentStart ?? 0) + value.i16() / 20); } }],
  [0x8411, measure('indentFirst')],
  [0x845d, measure('indentEnd')],
  [0x845e, measure('indentStart')],
  [0x465f, { read(value, props) { props.indentStart = Math.max(0, (props.indentStart ?? 0) + value.i16() / 20); } }],
  [0x8460, measure('indentFirst')],
  [0x4455, measure('indentEndChars', 100)],
  [0x4456, measure('indentStartChars', 100)],
  [0x4457, measure('indentFirstChars', 100)],
  [0x6412, lineSpacing],
  [0xa413, property('spaceBefore', (value) => value.u16() / 20, (space) => (typeof space === 'number' ? i16(Math.max(0, space) * 20) : undefined))],
  [0xa414, property('spaceAfter', (value) => value.u16() / 20, (space) => (typeof space === 'number' ? i16(Math.max(0, space) * 20) : undefined))],
  [0x4458, number('linesBefore', 2)],
  [0x4459, number('linesAfter', 2)],
  [0x245b, flag('autoBefore')],
  [0x245c, flag('autoAfter')],
  [0x8418, number('frameX', 2)],
  [0x8419, number('frameY', 2)],
  [0x841a, number('frameWidth', 2, false)],
  [0x261b, number('frameAnchors', 1)],
  [0x2423, oneOf('frameWrap', choice({ 0: 'auto', 1: 'notBeside', 2: 'around', 3: 'none', 4: 'tight', 5: 'through' }))],
  [0x442b, number('frameHeight', 2, false)],
  [0x442c, number('dropCap', 2, false)],
  [0x842e, measure('frameMarginY', 20, POSITIVE)],
  [0x842f, measure('frameMarginX', 20, POSITIVE)],
  [0x2430, flag('frameLocked')],
  [0x6424, border80('borderTop')],
  [0x6425, border80('borderStart')],
  [0x6426, border80('borderBottom')],
  [0x6427, border80('borderEnd')],
  [0x6428, border80('borderBetween')],
  [0x6629, border80('borderBar')],
  [0xc64e, border('borderTop')],
  [0xc64f, border('borderStart')],
  [0xc650, border('borderBottom')],
  [0xc651, border('borderEnd')],
  [0xc652, border('borderBetween')],
  [0xc653, border('borderBar')],
  [0x442d, property('shading', readShading80, writeShading80)],
  [0xc64d, property('shading', readShading, writeShading)],
  [0x242a, flag('suppressHyphens')],
  [0x2431, flag('widowControl')],
  [0x2433, flag('eastAsianLineBreak')],
  [0x2434, flag('wordWrap')],
  [0x2435, flag('hangingPunctuation')],
  [0x2436, extraFlag('w:topLinePunct')],
  [0x2437, flag('autoSpaceLatin')],
  [0x2438, flag('autoSpaceNumbers')],
  [0x4439, oneOf('verticalAlign', choice({ 0: 'top', 1: 'center', 2: 'baseline', 3: 'bottom', 4: 'auto' }), 2)],
  [0x443a, oneOf('frameDirection', TEXT_FLOWS, 2)],
  [0x2640, property('outlineLevel', (value) => validOutlineLevel(value.u8()), (level) => (validOutlineLevel(level) === undefined ? undefined : [level]))],
  [0x2447, flag('snapToGrid')],
  [0x2448, flag('adjustRightIndent')],
  [0x2462, flag('suppressOverlap')],
  [0x246d, flag('contextualSpacing')],
  [0x2470, flag('mirrorIndents')],
  [0x2471, extra('w:textboxTightWrap', (value) => TIGHT_WRAPS[value.u8()], (word) => [Math.max(0, TIGHT_WRAPS.indexOf(word))])],
);
const TIGHT_WRAPS = ['none', 'allLines', 'firstAndLastLine', 'firstLineOnly', 'lastLineOnly'];

// ---- frames ----

const ACROSS = choice<AnchorPosition['relativeTo']>({ 0: 'column', 1: 'margin', 2: 'page' });
const DOWN = choice<AnchorPosition['relativeTo']>({ 0: 'margin', 1: 'page', 2: 'paragraph' });
type Place = NonNullable<AnchorPosition['align']>;
const PLACES_X = choice<Place>({ 0: 'left', [-4]: 'center', [-8]: 'right', [-12]: 'inside', [-16]: 'outside' });
const PLACES_Y = choice<Place>({ [-4]: 'top', [-8]: 'center', [-12]: 'bottom', [-16]: 'inside', [-20]: 'outside' });

// Where frames and tables are: a word, or a distance that is one twip more than it should be, for 0 is a word.
const positionOf = (relativeTo: AnchorPosition['relativeTo'], place: Place | undefined, twips: number): AnchorPosition =>
  ({ relativeTo, ...(place ? { align: place } : twips && { offset: (twips - (twips > 0 ? 1 : 0)) / 20 }) });
export function framePosition(anchors: number, x: number, y: number): readonly [x: AnchorPosition, y: AnchorPosition] {
  return [
    positionOf(ACROSS.read((anchors >> 6) & 3) ?? 'column', PLACES_X.read(x), x),
    positionOf(DOWN.read((anchors >> 4) & 3) ?? 'margin', PLACES_Y.read(y), y),
  ];
}
export function frameNumbers(x: AnchorPosition | undefined, y: AnchorPosition | undefined): { readonly anchors: number; readonly x: number; readonly y: number } {
  // A distance that would be a word is one twip further.
  const distance = (offset: number, places: typeof PLACES_X): number => { const twips = Math.round(offset * 20); return twips >= 0 ? twips + 1 : places.read(twips) ? twips - 1 : twips; };
  return {
    anchors: ((ACROSS.write(x?.relativeTo) ?? 0) << 6) | ((DOWN.write(y?.relativeTo) ?? 0) << 4),
    x: PLACES_X.write(x?.align) ?? (x?.offset === undefined ? 0 : distance(x.offset, PLACES_X)),
    y: PLACES_Y.write(y?.align) ?? (y?.offset === undefined ? 0 : distance(y.offset, PLACES_Y)),
  };
}

const FRAME_KEYS = [
  'frameX', 'frameY', 'frameWidth', 'frameHeight', 'frameAnchors', 'frameWrap', 'frameMarginX', 'frameMarginY', 'frameLocked', 'dropCap',
] as const satisfies readonly (keyof RawParagraph)[];

function frameOf(raw: RawParagraph): FrameProps | undefined {
  const { frameX = 0, frameY = 0, frameWidth = 0, frameHeight = 0, frameAnchors = 0, frameWrap = 'auto', dropCap = 0 } = raw;
  if (!frameX && !frameY && !frameWidth && !frameHeight && !(frameAnchors >> 4) && frameWrap === 'auto' && !(dropCap & 7)) return undefined;
  const [x, y] = framePosition(frameAnchors, frameX, frameY), kind = (['drop', 'margin'] as const)[(dropCap & 7) - 1];
  return {
    ...(kind && { dropCap: kind, lines: (dropCap >> 3) & 31 }),
    ...(frameWidth && { width: frameWidth / 20 }),
    ...((frameHeight & 0x7fff) > 0 && { height: { points: (frameHeight & 0x7fff) / 20, rule: frameHeight & 0x8000 ? 'atLeast' : 'exactly' } as const }),
    x, y,
    ...(raw.frameMarginX && { marginX: raw.frameMarginX }),
    ...(raw.frameMarginY && { marginY: raw.frameMarginY }),
    ...(frameWrap !== 'auto' && { wrap: frameWrap }),
    ...(raw.frameLocked && { locked: true }),
  };
}

// All of it, for what is not said would be as the style has it.
function rawFrame({ dropCap, lines = 3, width = 0, height, x, y, marginX = 0, marginY = 0, wrap = 'auto', locked = false }: FrameProps): Partial<RawParagraph> {
  const at = frameNumbers(x, y);
  return {
    frameX: at.x, frameY: at.y, frameAnchors: at.anchors, frameWidth: Math.min(LONGEST, Math.round(Math.max(0, width) * 20)), frameMarginX: marginX, frameMarginY: marginY, frameWrap: wrap, frameLocked: locked,
    frameHeight: height?.points ? Math.min(LONGEST, Math.round(height.points * 20)) | (height.rule === 'atLeast' ? 0x8000 : 0) : 0,
    ...(dropCap && { dropCap: (dropCap === 'margin' ? 2 : 1) | (lines << 3) }), // which no style may have
  };
}

// ---- all of them together ----

const RTL = 0x2441, WALL = 0x2664, CHANGE = 0xc66f, STYLE = 0x4600;
const NOT_IN_LIST = 0xf801 - 0x10000;

const TOGETHER = [...FRAME_KEYS, 'spaceBefore', 'linesBefore', 'autoBefore', 'spaceAfter', 'linesAfter', 'autoAfter'] as const;
const RAW_ONLY = [...TOGETHER, 'listId', 'listLevel', 'inTable', 'isRowEnd', 'depth', 'isInnerCell', 'isInnerRowEnd'] as const;

// What the styles say that the meaning of a paragraph's own formatting depends on.
export interface Below {
  readonly rtl?: boolean;
  readonly raw?: Partial<RawParagraph>;    // the numbers that only together say what they mean
}

export interface ReadParagraph {
  readonly props: ParagraphProps;
  readonly raw: RawParagraph;              // where it is in tables, and its frame as the file has it
}

export function readParagraph(prls: readonly Prl[], context: ReadContext, below: Below = {}, style?: string): ReadParagraph {
  const { before, change } = changesOf(prls, WALL, [CHANGE]);
  const raw = apply(prls, context, below, style), formatChange = change && readChange(change, context);
  const props = paragraphProps(raw, context, below);
  return { raw, props: formatChange ? { ...props, formatChange: { ...formatChange, before: paragraphProps(apply(before, context, below, style), context, below) } } : props };
}

function apply(prls: readonly Prl[], context: ReadContext, below: Below, style: string | undefined): RawParagraph {
  // The direction comes first, for it says what left and right mean.
  const own = prls.findLast(({ code }) => code === RTL), rtl = own ? own.value[0] !== 0 : below.rtl;
  const props: Mutable<RawParagraph> = { ...(style !== undefined && { style }), ...(rtl !== undefined && { rtl }) };
  applyPrls(prls, PARAGRAPH, props, context);
  if (!own) delete props.rtl;
  return props;
}

function paragraphProps(raw: RawParagraph, context: ReadContext, below: Below): ParagraphProps {
  const { listId, listLevel } = raw, whole = { ...below.raw, ...raw }, props = without(raw, RAW_ONLY);
  // Automatic space wins over lines, and these over points, also those of the style over what the paragraph says. Not so in
  // .docx (docx/spacing.ts): here points under such a style come with the switch turned off, in all files of the corpus but one.
  const space = (side: 'Before' | 'After'): Spacing | undefined => {
    const points = `space${side}` as const, lines = `lines${side}` as const, automatic = `auto${side}` as const;
    if (raw[points] === undefined && raw[lines] === undefined && raw[automatic] === undefined) return undefined;
    return whole[automatic] ? 'auto' : whole[lines] ? { lines: whole[lines] / 100 } : whole[points] ?? 0;
  };
  const before = space('Before'), after = space('After');
  // An empty frame undoes that of the style.
  const frame = FRAME_KEYS.some((key) => raw[key] !== undefined) ? frameOf(whole) ?? (below.raw && frameOf(below.raw) && {}) : undefined;
  // 0xC skips the paragraph in its list, including a list inherited from its style (sprmPIlvl).
  const level = Math.min(8, listLevel ?? 0);
  const list = listLevel === 0xc ? null : listId === undefined ? (listLevel === undefined ? undefined : { id: '', level })
    : listId === 0 || listId === NOT_IN_LIST ? null : context.lists[Math.abs(listId)] ?? null;
  return {
    ...props,
    ...(before !== undefined && { spaceBefore: before }),
    ...(after !== undefined && { spaceAfter: after }),
    ...(list !== undefined && { list: typeof list === 'string' ? { id: list, level } : list }),
    // One with a negative number keeps the indents that it has without the list.
    ...(listId !== undefined && listId < 0 && listId !== NOT_IN_LIST && { indentStart: props.indentStart ?? 0, indentFirst: props.indentFirst ?? 0 }),
    ...(frame && { frame }),
  };
}

export const numbersOf = (raw: RawParagraph): Partial<RawParagraph> =>
  Object.fromEntries(TOGETHER.flatMap((key) => (raw[key] === undefined ? [] : [[key, raw[key]]])));

function rawParagraph(props: ParagraphProps, context: WriteContext): RawParagraph {
  const { list, spaceBefore, spaceAfter, frame } = props;
  // What wins over it is switched off, for the style may have it.
  const space = (side: 'Before' | 'After', spacing: Spacing | undefined): Partial<RawParagraph> => (spacing === undefined ? {}
    : spacing === 'auto' ? { [`auto${side}`]: true, [`space${side}`]: 5 }
      : typeof spacing === 'object' ? { [`auto${side}`]: false, [`lines${side}`]: Math.round(spacing.lines * 100), [`space${side}`]: spacing.lines * 12 }
        : context.hasOtherSpace ? { [`auto${side}`]: false, [`lines${side}`]: 0 } : {});
  const listId = list === null || list?.id === NO_LIST.id ? 0 : list?.id ? context.list(list.id) ?? 0 : undefined;
  return {
    ...props, ...space('Before', spaceBefore), ...space('After', spaceAfter),
    ...(list && { listLevel: list.level }), ...(listId !== undefined && { listId }),
    ...(frame !== undefined && rawFrame(frame as FrameProps)),
  };
}

// What a plain number for the space loses to is switched off before it: to some programs the last word about it counts.
const OVER_SPACE = [[0x4458, 'linesBefore', [0, 0]], [0x4459, 'linesAfter', [0, 0]], [0x245b, 'autoBefore', [0]], [0x245c, 'autoAfter', [0]]] as const;
function writeRaw(to: Bytes, raw: RawParagraph, context: WriteContext): void {
  const off = OVER_SPACE.filter(([, key]) => raw[key] === 0 || raw[key] === false);
  for (const [code, , nothing] of off) writePrl(to, code, nothing);
  writeProps(to, without(raw, off.map(([, key]) => key)), PARAGRAPH, context);
}

// All but the style, which stands before the others in a paragraph and is not repeated in a style. `more` is where it is
// in tables. In a style, and the like, it has to say `isInRtl`.
export function writeParagraph(to: Bytes, props: ParagraphProps, context: WriteContext, more: Partial<RawParagraph> = {}): void {
  const { formatChange, ...now } = props;
  if (formatChange) {
    writeRaw(to, { isInRtl: context.isRtl(formatChange.before.style), ...rawParagraph(formatChange.before, context) }, context);
    writePrl(to, WALL, [1]);
    writePrl(to, STYLE, u16(context.styleOf(now)));
  }
  writeRaw(to, { isInRtl: context.isRtl(now.style), ...rawParagraph(now, context), ...more }, context);
  if (formatChange) writePrl(to, CHANGE, writeChange(formatChange, context));
}
// What a paragraph is said to be where it begins: what it was before a tracked change.
export const firstProps = (props: ParagraphProps): ParagraphProps => props.formatChange?.before ?? props;
