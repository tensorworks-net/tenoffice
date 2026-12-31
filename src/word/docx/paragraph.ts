// Paragraph properties, w:pPr (§17.3.1.26).
import { entryOf } from '../../core/entries.ts';
import type { Alignment, CharacterProps, LineSpacing, ParagraphProps, Spacing, TabStop } from '../../core/text/properties.ts';
import { fromTwips, twips } from '../../core/units.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { frameOf, validOutlineLevel, type AnchorPosition, type FrameProps } from '../model.ts';
import { readMark, writeMark } from './character.ts';
import {
  flag, ignored, isOn, optionalOn, property, readProps, single, text, value, word, words, writeProps, type Codec, type Codecs, type Mutable, type Words,
} from './codec.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { NONE } from './flow.ts';
import { readSection, TEXT_DIRECTIONS, writeSection } from './section.ts';
import { readSpaces, type Side, writeSpace } from './spacing.ts';
import { formatChange, integer, measure, readBorder, readShading, toMeasure, writeBorder, writeShading } from './values.ts';

// Word means the side a paragraph starts from when it says "left", so in right-to-left paragraphs that is the right.
const ALIGNMENTS = words<Alignment>({
  left: 'start', start: 'start', center: 'center', right: 'end', end: 'end', both: 'justify', distribute: 'distribute', lowKashida: 'justifyLow',
  mediumKashida: 'justifyMedium', highKashida: 'justifyHigh', thaiDistribute: 'thaiDistribute',
});
const alignment: Codec<ParagraphProps> = {
  read: word<ParagraphProps, 'align'>('align', ALIGNMENTS).read,
  // Other formats do mean the left when they say so.
  write: (props, name, context) => props.align && xml(name, { 'w:val': ALIGNMENTS.write(props.align) ?? ((props.align === 'left') === context.isRtl(props) ? 'right' : 'left') }),
};

const listLevel = (level: number): number => Math.min(8, Math.max(0, level));
const list: Codec<ParagraphProps> = {
  read(element, props) {
    const id = child(element, 'w:numId')?.attributes['w:val'], level = integer(child(element, 'w:ilvl')?.attributes['w:val']);
    if (id === '0') props.list = null;
    else if (id !== undefined || level !== undefined) props.list = { id: id ?? '', level: listLevel(level ?? 0) };
  },
  write({ list }, name, context) {
    if (list === undefined) return undefined;
    if (!list) return xml(name, null, xml('w:numId', { 'w:val': 0 }));
    return xml(name, null, xml('w:ilvl', { 'w:val': listLevel(list.level) }), list.id && xml('w:numId', { 'w:val': context.listNumber(list.id) }));
  },
};

// ---- spacing and indents ----

const spacing: Codec<ParagraphProps> = {
  read({ attributes: a }, props) {     // the space before and after is read below, when the style is known
    const line = measure(a['w:line']), rule = a['w:lineRule'] ?? 'auto';
    if (line || (line === 0 && rule === 'atLeast')) props.lineSpacing = readLine(line, rule);
  },
  write({ spaceBefore, spaceAfter, lineSpacing, style }, name, { basedOn = style, spacesBelow, linePitch }) {
    if (spaceBefore === undefined && spaceAfter === undefined && !lineSpacing) return undefined;
    const space = (side: Side, value: Spacing | undefined): Record<string, number> => writeSpace(side, value, spacesBelow(side, basedOn), linePitch);
    return xml(name, { ...space('before', spaceBefore), ...space('after', spaceAfter), ...(lineSpacing && writeLine(lineSpacing)) });
  },
};

const readLine = (line: number, rule: string): LineSpacing =>
  line < 0 ? { exactly: -line } : rule === 'exact' ? { exactly: line } : rule === 'atLeast' ? { atLeast: line } : { multiple: Math.round(line * 20) / 240 };

function writeLine(spacing: LineSpacing): Record<string, string | number> {
  if ('multiple' in spacing) return { 'w:line': fromTwips(spacing.multiple * 12), 'w:lineRule': 'auto' };
  if ('exactly' in spacing) return { 'w:line': fromTwips(spacing.exactly), 'w:lineRule': 'exact' };
  return { 'w:line': fromTwips(spacing.atLeast), 'w:lineRule': 'atLeast' };
}

const indents: Codec<ParagraphProps> = {
  read({ attributes: a }, props) {
    const set = (key: 'indentStart' | 'indentEnd' | 'indentFirst' | 'indentStartChars' | 'indentEndChars' | 'indentFirstChars', number: number | undefined): void => {
      if (number !== undefined) props[key] = number;
    };
    const chars = (text: string | undefined): number | undefined => {
      const hundredths = integer(text);
      return hundredths === undefined ? undefined : hundredths / 100;
    };
    const negative = (number: number | undefined): number | undefined => (number === undefined ? undefined : number && -number);
    set('indentStart', measure(a['w:start'] ?? a['w:left']));
    set('indentEnd', measure(a['w:end'] ?? a['w:right']));
    set('indentFirst', negative(measure(a['w:hanging'])) ?? measure(a['w:firstLine']));
    set('indentStartChars', chars(a['w:startChars'] ?? a['w:leftChars']));
    set('indentEndChars', chars(a['w:endChars'] ?? a['w:rightChars']));
    // A 0 says something too: that those of the style do not count.
    const hanging = negative(chars(a['w:hangingChars'])), first = chars(a['w:firstLineChars']);
    set('indentFirstChars', hanging || first || (hanging ?? first));
  },
  write(props, name) {
    const chars = (number: number | undefined): number | undefined => (number === undefined ? undefined : Math.round(number * 100));
    const { indentFirst: first, indentFirstChars: firstChars } = props;
    const element = xml(name, {
      'w:leftChars': chars(props.indentStartChars),
      'w:left': toMeasure(props.indentStart),
      'w:rightChars': chars(props.indentEndChars),
      'w:right': toMeasure(props.indentEnd),
      ...(firstChars !== undefined && (firstChars < 0 ? { 'w:hangingChars': chars(-firstChars) } : { 'w:firstLineChars': chars(firstChars) })),
      ...(first !== undefined && (first < 0 ? { 'w:hanging': fromTwips(-first) } : { 'w:firstLine': fromTwips(first) })),
    });
    return Object.keys(element.attributes).length ? element : undefined;
  },
};

// ---- tabs, borders ----

export const LEADERS = words<NonNullable<TabStop['leader']>>({ none: 'none', dot: 'dot', hyphen: 'hyphen', underscore: 'underscore', heavy: 'heavy', middleDot: 'middleDot' });
const TAB_ALIGNMENTS = words<NonNullable<TabStop['align']>>({
  left: 'start', start: 'start', num: 'start', center: 'center', right: 'end', end: 'end', decimal: 'decimal', bar: 'bar', clear: 'clear',
});
const tabs = property<ParagraphProps, 'tabs'>('tabs', (element) => {
  const stops = [...elements(element, 'w:tab')].flatMap(({ attributes: a }): TabStop[] => {
    const at = measure(a['w:pos']), align = TAB_ALIGNMENTS.read(a['w:val']) ?? 'start', leader = LEADERS.read(a['w:leader']);
    return at === undefined ? [] : [{ at, ...(align !== 'start' && { align }), ...(leader && leader !== 'none' && { leader }) }];
  });
  return stops.length ? stops.sort((a, b) => a.at - b.at) : undefined;
}, (stops, name) => (stops.length
  ? xml(name, null, stops.map(({ at, align, leader }) => xml('w:tab', { 'w:val': TAB_ALIGNMENTS.write(align ?? 'start'), 'w:leader': LEADERS.write(leader), 'w:pos': fromTwips(at) })))
  : undefined));

const BORDERS = [
  ['w:top', 'borderTop'], ['w:left', 'borderStart'], ['w:bottom', 'borderBottom'], ['w:right', 'borderEnd'], ['w:between', 'borderBetween'], ['w:bar', 'borderBar'],
] as const;
const borders: Codec<ParagraphProps> = {
  read(element, props) {
    for (const [name, key] of BORDERS) {
      const line = child(element, name) ?? child(element, name === 'w:left' ? 'w:start' : name === 'w:right' ? 'w:end' : name);
      if (line) props[key] = readBorder(line);
    }
  },
  write(props, name, context) {
    const lines = BORDERS.flatMap(([side, key]) => writeBorder(props[key], side, context) ?? []);
    return lines.length ? xml(name, null, lines) : undefined;
  },
};

// ---- frames ----

type Relative = AnchorPosition['relativeTo'];
type Aligned = NonNullable<AnchorPosition['align']>;
const same = <T extends string>(...all: T[]): Words<T> => words(Object.fromEntries(all.map((name) => [name, name])) as Record<string, T>);
export const FRAME_ANCHORS_X = words<Relative>({ margin: 'margin', page: 'page', text: 'column' });
export const FRAME_ANCHORS_Y = words<Relative>({ margin: 'margin', page: 'page', text: 'paragraph' });
export const FRAME_ALIGN_X = same<Aligned>('left', 'center', 'right', 'inside', 'outside');
export const FRAME_ALIGN_Y = same<Aligned>('top', 'center', 'bottom', 'inside', 'outside');
const WRAPS = same<NonNullable<FrameProps['wrap']>>('auto', 'notBeside', 'around', 'tight', 'through', 'none');
export const HEIGHT_RULES = words<'atLeast' | 'exactly'>({ atLeast: 'atLeast', exact: 'exactly' });

// Where a frame or a floating table is along one axis: from w:x, w:xAlign and w:hAnchor and their like.
export function readFramePosition(anchor: string | undefined, align: string | undefined, offset: string | undefined, anchors: Words<Relative>, aligns: Words<Aligned>, none: Relative): AnchorPosition | undefined {
  if (anchor === undefined && align === undefined && offset === undefined) return undefined;
  const aligned = aligns.read(align), at = measure(offset);
  return { relativeTo: anchors.read(anchor) ?? none, ...(aligned ? { align: aligned } : at !== undefined && { offset: at }) };
}

// What Word writes where a style has a frame and the paragraph none. As in .doc, a frame whose numbers are all 0 is none;
// Pages writes one like that into the defaults of every document.
const NO_FRAME = {
  'w:w': 0, 'w:hSpace': 0, 'w:wrap': 'auto', 'w:vAnchor': 'margin', 'w:hAnchor': 'text', 'w:xAlign': 'left', 'w:yAlign': 'inline',
};

// Word 2021 writes one more twip for a frame position, even a negative one. Zero means left across or
// inline down, even with a page anchor.
function framePosition(position: AnchorPosition | undefined, axis: 'x' | 'y'): AnchorPosition | undefined {
  if (!position || position.align) return position;
  const { relativeTo, offset } = position;
  if (offset) return frameOffset(position);
  if (axis === 'x') return relativeTo === 'page' ? { relativeTo, align: 'left' } : { relativeTo };
  return relativeTo === 'paragraph' ? { relativeTo } : undefined;
}
// The same one-twip adjustment applies to floating tables.
export const frameOffset = (position: AnchorPosition): AnchorPosition =>
  position.offset ? { ...position, offset: twips(fromTwips(position.offset) - 1) } : position;
// Minus one twip cannot be expressed exactly. Keep it negative so it does not turn into an alignment.
export const frameDistance = (offset: number | undefined): number | undefined =>
  offset === undefined ? undefined : fromTwips(offset + twips(1)) || -1;

// Without an anchor Word 2021 goes by the column across and the margin down (despite [MS-OI29500] 2.1.43).
const frame = property<ParagraphProps, 'frame'>('frame', ({ attributes: a }): FrameProps => {
  const dropCap = a['w:dropCap'] === 'drop' || a['w:dropCap'] === 'margin' ? a['w:dropCap'] : undefined;
  const width = measure(a['w:w']), height = measure(a['w:h']), lines = integer(a['w:lines']);
  const marginX = measure(a['w:hSpace']), marginY = measure(a['w:vSpace']), wrap = WRAPS.read(a['w:wrap']);
  const across = readFramePosition(a['w:hAnchor'], a['w:xAlign'], a['w:x'], FRAME_ANCHORS_X, FRAME_ALIGN_X, 'column');
  const down = readFramePosition(a['w:vAnchor'], a['w:yAlign'], a['w:y'], FRAME_ANCHORS_Y, FRAME_ALIGN_Y, 'margin');
  const x = framePosition(across, 'x'), y = framePosition(down, 'y');
  const atStart = !x || (x.relativeTo === 'column' && x.offset === undefined && (x.align ?? 'left') === 'left');
  if (!y && atStart && !dropCap && !width && !height && (wrap ?? 'auto') === 'auto') return { wrap: 'auto' };
  return {
    ...(dropCap && { dropCap }),
    ...(lines !== undefined && { lines }),
    ...(width && { width }),
    ...(height && a['w:hRule'] !== 'auto' && { height: { points: height, rule: HEIGHT_RULES.read(a['w:hRule']) ?? 'atLeast' } }),
    ...(x && { x }),
    ...(y && { y }),
    ...(marginX !== undefined && { marginX }),
    ...(marginY !== undefined && { marginY }),
    ...(wrap && { wrap }),
    ...(optionalOn(a['w:anchorLock']) && { locked: true }),
  };
}, (props, name) => {
  const { dropCap, lines, width, height, x, y, marginX, marginY, wrap, locked } = props as FrameProps;
  if (!frameOf({ frame: props })) return xml(name, NO_FRAME);
  return xml(name, {
    'w:dropCap': dropCap,
    'w:lines': lines === undefined ? undefined : Math.max(1, Math.min(10, Math.round(lines))), // [MS-OI29500] 2.1.43
    'w:w': toMeasure(width),
    'w:h': toMeasure(height?.points),
    'w:vSpace': toMeasure(marginY),
    'w:hSpace': toMeasure(marginX),
    'w:wrap': WRAPS.write(wrap),
    'w:hAnchor': x && (FRAME_ANCHORS_X.write(x.relativeTo) ?? 'page'),
    'w:vAnchor': y && (FRAME_ANCHORS_Y.write(y.relativeTo) ?? 'page'),
    'w:x': frameDistance(x?.offset),
    'w:xAlign': FRAME_ALIGN_X.write(x?.align),
    'w:y': frameDistance(y?.offset),
    'w:yAlign': FRAME_ALIGN_Y.write(y?.align),
    'w:hRule': height && HEIGHT_RULES.write(height.rule),
    'w:anchorLock': locked,
  });
});

// ---- the table ----

const PARAGRAPH: Codecs<ParagraphProps> = {
  'w:pStyle': text('style'),
  'w:keepNext': flag('keepWithNext'),
  'w:keepLines': flag('keepLines'),
  'w:pageBreakBefore': flag('pageBreakBefore'),
  'w:framePr': frame,
  'w:widowControl': flag('widowControl'),
  'w:numPr': list,
  'w:suppressLineNumbers': flag('suppressLineNumbers'),
  'w:pBdr': borders,
  'w:shd': property('shading', readShading, writeShading),
  'w:tabs': tabs,
  'w:suppressAutoHyphens': flag('suppressHyphens'),
  'w:kinsoku': flag('eastAsianLineBreak'),
  'w:wordWrap': flag('wordWrap'),
  'w:overflowPunct': flag('hangingPunctuation'),
  'w:topLinePunct': null,
  'w:autoSpaceDE': flag('autoSpaceLatin'),
  'w:autoSpaceDN': flag('autoSpaceNumbers'),
  'w:bidi': flag('rtl'),
  'w:adjustRightInd': flag('adjustRightIndent'),
  'w:snapToGrid': flag('snapToGrid'),
  'w:spacing': spacing,
  'w:ind': indents,
  'w:contextualSpacing': flag('contextualSpacing'),
  'w:mirrorIndents': flag('mirrorIndents'),
  'w:suppressOverlap': flag('suppressOverlap'),
  'w:jc': alignment,
  'w:textDirection': word('frameDirection', TEXT_DIRECTIONS),
  'w:textAlignment': word('verticalAlign', words({ auto: 'auto', top: 'top', center: 'center', baseline: 'baseline', bottom: 'bottom' })),
  'w:textboxTightWrap': null,
  'w:outlineLvl': value('outlineLevel', (text) => validOutlineLevel(integer(text)), validOutlineLevel),
  'w:divId': null,
  'w:cnfStyle': property('conditional', readConditional, writeConditional),
  'w:rPr': ignored as Codec<ParagraphProps>, // the mark's: below
  'w:sectPr': property('section', readSection, (section, name, context) => writeSection(section as Parameters<typeof writeSection>[0], name, context)),
  '*': null,
  'w:pPrChange': formatChange((element, context) => readParagraphProps(element, context), (before, context) => writeParagraphProps(before, undefined, context), 'w:pPr'),
};

const CONDITIONS = [
  'w:firstRow', 'w:lastRow', 'w:firstColumn', 'w:lastColumn', 'w:oddVBand', 'w:evenVBand', 'w:oddHBand', 'w:evenHBand',
  'w:firstRowLastColumn', 'w:firstRowFirstColumn', 'w:lastRowLastColumn', 'w:lastRowFirstColumn',
];
// Which conditions of the table style hold, a digit to each: '100000000000' is the first row.
export function readConditional({ attributes }: XmlElement): string {
  return attributes['w:val'] ?? CONDITIONS.map((name) => (entryOf(attributes, name) !== undefined && isOn(entryOf(attributes, name)) ? '1' : '0')).join('');
}
export function writeConditional(conditional: string, name: string): XmlElement {
  return xml(name, { 'w:val': conditional, ...Object.fromEntries(CONDITIONS.map((condition, i) => [condition, conditional[i] === '1' ? 1 : 0])) });
}

export function readParagraphProps(element: XmlElement | undefined, context: ReadContext): ParagraphProps {
  if (!element) return NONE;
  const { below, spaces } = context, read = (): ParagraphProps => {
    const props = readProps(element, PARAGRAPH, context);
    return { ...props, ...readSpaces(element, below ?? spaces.ofParagraph(props.style)) };
  };
  return below ? context.shared(read()) : context.known(element, `paragraph ${context.source}`, read);
}

export function readMarkOf(element: XmlElement | undefined, context: ReadContext): CharacterProps | undefined {
  const mark = readMark(single(element, 'w:rPr'), context);
  return Object.keys(mark).length ? mark : undefined;
}

export const writeParagraphProps = (props: ParagraphProps, mark: CharacterProps | undefined, context: WriteContext): XmlElement | undefined =>
  writeProps('w:pPr', props, PARAGRAPH, context, [writeMark(mark, context)]);

