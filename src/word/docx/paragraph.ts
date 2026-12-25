// Paragraph properties, w:pPr (§17.3.1.26).
import type { Alignment, CharacterProps, LineSpacing, ParagraphProps, Spacing, TabStop } from '../../core/text/properties.ts';
import { fromTwips } from '../../core/units.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import type { AnchorPosition, FrameProps } from '../model.ts';
import { readMark, writeMark } from './character.ts';
import {
  flag, ignored, isOn, optionalOn, property, readProps, single, text, value, word, words, writeProps, type Codec, type Codecs, type Mutable, type Words,
} from './codec.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { readSection, writeSection } from './section.ts';
import { integer, measure, readBorder, readChange, readShading, revisionAttributes, writeBorder, writeShading } from './values.ts';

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

const list: Codec<ParagraphProps> = {
  read(element, props) {
    const id = child(element, 'w:numId')?.attributes['w:val'], level = integer(child(element, 'w:ilvl')?.attributes['w:val']);
    if (id === '0') props.list = null;
    else if (id !== undefined || level !== undefined) props.list = { id: id ?? '', level: Math.min(8, Math.max(0, level ?? 0)) };
  },
  write({ list }, name, context) {
    if (list === undefined) return undefined;
    if (!list) return xml(name, null, xml('w:numId', { 'w:val': 0 }));
    return xml(name, null, xml('w:ilvl', { 'w:val': list.level }), list.id && xml('w:numId', { 'w:val': context.listNumber(list.id) }));
  },
};

// ---- spacing and indents ----

const readSpace = (points: string | undefined, lines: string | undefined, automatic: string | undefined): Spacing | undefined => {
  if (automatic !== undefined && isOn(automatic)) return 'auto';
  const hundredths = integer(lines);
  return hundredths ? { lines: hundredths / 100 } : measure(points) ?? (hundredths === undefined ? undefined : 0);
};

const spacing: Codec<ParagraphProps> = {
  read({ attributes: a }, props) {
    const before = readSpace(a['w:before'], a['w:beforeLines'], a['w:beforeAutospacing']);
    const after = readSpace(a['w:after'], a['w:afterLines'], a['w:afterAutospacing']);
    if (before !== undefined) props.spaceBefore = before;
    if (after !== undefined) props.spaceAfter = after;
    const line = measure(a['w:line']), rule = a['w:lineRule'] ?? 'auto';
    if (line) props.lineSpacing = readLine(line, rule);
  },
  write({ spaceBefore, spaceAfter, lineSpacing }, name, context) {
    if (spaceBefore === undefined && spaceAfter === undefined && !lineSpacing) return undefined;
    return xml(name, { ...writeSpace('before', spaceBefore, context), ...writeSpace('after', spaceAfter, context), ...(lineSpacing && writeLine(lineSpacing)) });
  },
};

const readLine = (line: number, rule: string): LineSpacing =>
  line < 0 ? { exactly: -line } : rule === 'exact' ? { exactly: line } : rule === 'atLeast' ? { atLeast: line } : { multiple: Math.round(line * 20) / 240 };

function writeLine(spacing: LineSpacing): Record<string, string | number> {
  if ('multiple' in spacing) return { 'w:line': fromTwips(spacing.multiple * 12), 'w:lineRule': 'auto' };
  if ('exactly' in spacing) return { 'w:line': fromTwips(spacing.exactly), 'w:lineRule': 'exact' };
  return { 'w:line': fromTwips(spacing.atLeast), 'w:lineRule': 'atLeast' };
}

function writeSpace(side: 'before' | 'after', space: Spacing | undefined, context: WriteContext): Record<string, number> {
  if (space === undefined) return {};
  if (space === 'auto') return { [`w:${side}`]: 100, [`w:${side}Autospacing`]: 1 };
  if (typeof space === 'number') return { [`w:${side}`]: fromTwips(space) };
  // Along with the lines go the points they come to, for applications that do not count in lines.
  return { [`w:${side}Lines`]: Math.round(space.lines * 100), [`w:${side}`]: fromTwips(space.lines * context.linePitch) };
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
    const points = (number: number | undefined): number | undefined => (number === undefined ? undefined : fromTwips(number));
    const { indentFirst: first, indentFirstChars: firstChars } = props;
    const element = xml(name, {
      'w:leftChars': chars(props.indentStartChars),
      'w:left': points(props.indentStart),
      'w:rightChars': chars(props.indentEndChars),
      'w:right': points(props.indentEnd),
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
const tabs = property<ParagraphProps, 'tabs'>('tabs', (element) => [...elements(element, 'w:tab')].flatMap(({ attributes: a }): TabStop[] => {
  const at = measure(a['w:pos']), align = TAB_ALIGNMENTS.read(a['w:val']) ?? 'start', leader = LEADERS.read(a['w:leader']);
  return at === undefined ? [] : [{ at, ...(align !== 'start' && { align }), ...(leader && leader !== 'none' && { leader }) }];
}).sort((a, b) => a.at - b.at), (stops, name) => (stops.length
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

// Without an anchor Word goes by the text, not by the page as the standard has it ([MS-OI29500] 2.1.48).
const frame = property<ParagraphProps, 'frame'>('frame', ({ attributes: a }): FrameProps => {
  const dropCap = a['w:dropCap'] === 'drop' || a['w:dropCap'] === 'margin' ? a['w:dropCap'] : undefined;
  const width = measure(a['w:w']), height = measure(a['w:h']), lines = integer(a['w:lines']);
  const marginX = measure(a['w:hSpace']), marginY = measure(a['w:vSpace']), wrap = WRAPS.read(a['w:wrap']);
  const x = readFramePosition(a['w:hAnchor'], a['w:xAlign'], a['w:x'], FRAME_ANCHORS_X, FRAME_ALIGN_X, 'column');
  const y = readFramePosition(a['w:vAnchor'], a['w:yAlign'], a['w:y'], FRAME_ANCHORS_Y, FRAME_ALIGN_Y, 'paragraph');
  return {
    ...(dropCap && { dropCap }),
    ...(lines !== undefined && { lines }),
    ...(width !== undefined && { width }),
    ...(height !== undefined && a['w:hRule'] !== 'auto' && { height: { points: height, rule: HEIGHT_RULES.read(a['w:hRule']) ?? 'atLeast' } }),
    ...(x && { x }),
    ...(y && { y }),
    ...(marginX !== undefined && { marginX }),
    ...(marginY !== undefined && { marginY }),
    ...(wrap && { wrap }),
    ...(optionalOn(a['w:anchorLock']) && { locked: true }),
  };
}, (props, name) => {
  const { dropCap, lines, width, height, x, y, marginX, marginY, wrap, locked } = props as FrameProps;
  const points = (number: number | undefined): number | undefined => (number === undefined ? undefined : fromTwips(number));
  return xml(name, {
    'w:dropCap': dropCap,
    'w:lines': lines,
    'w:w': points(width),
    'w:h': points(height?.points),
    'w:vSpace': points(marginY),
    'w:hSpace': points(marginX),
    'w:wrap': WRAPS.write(wrap),
    'w:hAnchor': x && (FRAME_ANCHORS_X.write(x.relativeTo) ?? 'page'),
    'w:vAnchor': y && (FRAME_ANCHORS_Y.write(y.relativeTo) ?? 'page'),
    'w:x': points(x?.offset),
    'w:xAlign': FRAME_ALIGN_X.write(x?.align),
    'w:y': points(y?.offset),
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
  'w:suppressOverlap': null,
  'w:jc': alignment,
  'w:textDirection': null,
  'w:textAlignment': word('verticalAlign', words({ auto: 'auto', top: 'top', center: 'center', baseline: 'baseline', bottom: 'bottom' })),
  'w:textboxTightWrap': null,
  'w:outlineLvl': value('outlineLevel', integer, Number),
  'w:divId': null,
  'w:cnfStyle': property('conditional', readConditional, writeConditional),
  'w:rPr': ignored as Codec<ParagraphProps>, // the mark's: below
  'w:sectPr': property('section', readSection, (section, name, context) => writeSection(section as Parameters<typeof writeSection>[0], name, context)),
  '*': null,
  'w:pPrChange': property('formatChange', (element, context) => readChange(element, readParagraphProps, context), (change, name, context) =>
    xml(name, revisionAttributes(change, context), writeParagraphProps(change.before, undefined, context) ?? xml('w:pPr'))),
};

const CONDITIONS = [
  'w:firstRow', 'w:lastRow', 'w:firstColumn', 'w:lastColumn', 'w:oddVBand', 'w:evenVBand', 'w:oddHBand', 'w:evenHBand',
  'w:firstRowLastColumn', 'w:firstRowFirstColumn', 'w:lastRowLastColumn', 'w:lastRowFirstColumn',
];
// Which conditions of the table style hold, a digit to each: '100000000000' is the first row.
export function readConditional({ attributes }: XmlElement): string {
  return attributes['w:val'] ?? CONDITIONS.map((name) => (attributes[name] !== undefined && isOn(attributes[name]) ? '1' : '0')).join('');
}
export function writeConditional(conditional: string, name: string): XmlElement {
  return xml(name, { 'w:val': conditional, ...Object.fromEntries(CONDITIONS.map((condition, i) => [condition, conditional[i] === '1' ? 1 : 0])) });
}

export const readParagraphProps = (element: XmlElement | undefined, context: ReadContext): ParagraphProps =>
  context.shared(readProps(element, PARAGRAPH, context));

export function readMarkOf(element: XmlElement | undefined, context: ReadContext): CharacterProps | undefined {
  const mark = readMark(single(element, 'w:rPr'), context);
  return Object.keys(mark).length ? mark : undefined;
}

export const writeParagraphProps = (props: ParagraphProps, mark: CharacterProps | undefined, context: WriteContext): XmlElement | undefined =>
  writeProps('w:pPr', props, PARAGRAPH, context, [writeMark(mark, context)]);

