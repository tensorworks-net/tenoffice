// Formatting of paragraphs, <style:paragraph-properties> (§17.6, §20) ↔ `ParagraphProps`. Tab stops are as the file has
// them: counted from the paragraph's indent, and all of them, not only those that are new. What a page break or a drop cap
// is in the model is up to the application.
import type { Color } from '../color.ts';
import { entryOf } from '../entries.ts';
import type { Alignment, ParagraphProps, Spacing, TabStop } from '../text/properties.ts';
import { child, elements, xml, type XmlElement } from '../package/xml.ts';
import { BORDER_NAMES, readBorders, readShadow, writeBorders, writeShadow } from './borders.ts';
import { either, flagOf, lengthOf, property, readProps, writeProps, type Codec, type Noise } from './codec.ts';
import { readShading, writeShading } from './shading.ts';
import { integer, length, percent, toLength, toPercent, words } from './values.ts';

export interface ParagraphWriter {
  rgb(color: Color): string;
}
type ParagraphCodec = Codec<ParagraphProps, unknown, ParagraphWriter>;

// ---- indents and spacing ----

const LINE = 12; // points, where spaces are counted in lines

// LibreOffice's lengths in characters: '2ic', '1em'.
const characters = (text: string | undefined): number | undefined => {
  const match = /^\s*(-?[\d.]+)(em|ic)\s*$/.exec(text ?? '');
  return match ? Number(match[1]) : undefined;
};

const indent = (name: string, key: 'indentStart' | 'indentEnd' | 'indentFirst', chars: 'indentStartChars' | 'indentEndChars' | 'indentFirstChars', shared?: string): ParagraphCodec => ({
  names: [`fo:${name}`, `loext:${name}`],
  read(attributes, props) {
    const points = length(attributes[`fo:${name}`] ?? (shared && entryOf(attributes, shared))), count = characters(attributes[`loext:${name}`]);
    if (points !== undefined) props[key] = points;
    if (count !== undefined) props[chars] = count;
  },
  write(props, out) {
    const points = props[key], count = props[chars];
    if (points !== undefined || count !== undefined) out[`fo:${name}`] = toLength(points ?? count! * LINE);
    if (count !== undefined) out[`loext:${name}`] = `${count}ic`;
  },
});

const space = (name: string, key: 'spaceBefore' | 'spaceAfter'): ParagraphCodec => ({
  names: [`fo:${name}`],
  read(attributes, props) {
    const points = length(attributes[`fo:${name}`] ?? attributes['fo:margin']);
    if (points !== undefined) props[key] = points;
  },
  write(props, out) {
    if (props[key] !== undefined) out[`fo:${name}`] = toLength(points(props[key]));
  },
});
// HTML's automatic space is what Word makes of it.
const points = (spacing: Spacing): number => (spacing === 'auto' ? 14 : typeof spacing === 'number' ? spacing : spacing.lines * LINE);

const lineSpacing: ParagraphCodec = {
  names: ['fo:line-height', 'style:line-height-at-least'],
  read(attributes, props) {
    const height = attributes['fo:line-height'], share = percent(height), exactly = length(height), atLeast = length(attributes['style:line-height-at-least']);
    if (share !== undefined) props.lineSpacing = { multiple: share };
    else if (height === 'normal') props.lineSpacing = { multiple: 1 };
    else if (exactly) props.lineSpacing = { exactly };
    else if (atLeast) props.lineSpacing = { atLeast };
  },
  write({ lineSpacing }, out) {
    if (!lineSpacing) return;
    if ('multiple' in lineSpacing) out['fo:line-height'] = toPercent(lineSpacing.multiple);
    else if ('exactly' in lineSpacing) out['fo:line-height'] = toLength(lineSpacing.exactly);
    else out['style:line-height-at-least'] = toLength(lineSpacing.atLeast);
  },
};

// ---- alignment ----

const ALIGN = words<Alignment>({ start: 'start', end: 'end', center: 'center', justify: 'justify', left: 'left', right: 'right' });
const JUSTIFIED: ReadonlySet<Alignment | undefined> = new Set(['justifyLow', 'justifyMedium', 'justifyHigh', 'thaiDistribute', 'distribute']);

const alignment: ParagraphCodec = {
  names: ['fo:text-align', 'fo:text-align-last', 'style:justify-single-word'],
  read(attributes, props) {
    const align = ALIGN.read(attributes['fo:text-align']);
    if (align) props.align = align === 'justify' && attributes['fo:text-align-last'] === 'justify' ? 'distribute' : align;
  },
  write({ align }, out) {
    if (align === undefined) return;
    out['fo:text-align'] = JUSTIFIED.has(align) ? 'justify' : ALIGN.write(align);
    if (align === 'distribute') {
      out['fo:text-align-last'] = 'justify';
      out['style:justify-single-word'] = 'true';
    }
  },
};

// ---- tab stops ----

const TAB_TYPES = words<NonNullable<TabStop['align']>>({ left: 'start', center: 'center', right: 'end', char: 'decimal' });
const LEADERS: Readonly<Record<NonNullable<TabStop['leader']>, readonly [style: string, text: string]>> = {
  none: ['none', ' '], dot: ['dotted', '.'], hyphen: ['dash', '-'], underscore: ['solid', '_'], heavy: ['solid', '_'], middleDot: ['dotted', '·'],
};

export function readTabs(element: XmlElement | undefined): readonly TabStop[] | undefined {
  const list = child(element, 'style:tab-stops');
  return list && [...elements(list, 'style:tab-stop')].flatMap(({ attributes }) => {
    const at = length(attributes['style:position']), align = TAB_TYPES.read(attributes['style:type']);
    const line = attributes['style:leader-style'], text = attributes['style:leader-text'];
    const leader = (Object.entries(LEADERS).find(([, look]) => look[1] === text)?.[0]
      ?? (line && line !== 'none' ? (line === 'solid' ? 'underscore' : line.includes('dash') ? 'hyphen' : 'dot') : 'none')) as NonNullable<TabStop['leader']>;
    return at === undefined ? [] : [{ at, ...(align && align !== 'start' && { align }), ...(leader !== 'none' && { leader }) }];
  });
}

export const writeTabs = (tabs: readonly TabStop[]): XmlElement =>
  xml('style:tab-stops', null, tabs.filter(({ align }) => align !== 'clear' && align !== 'bar').map(({ at, align, leader }) => [at, align, leader && leader !== 'none' ? entryOf(LEADERS, leader) : undefined] as const).map(([at, align, leader]) => xml('style:tab-stop', {
    'style:position': toLength(at),
    'style:type': align && align !== 'start' ? TAB_TYPES.write(align) : undefined,
    'style:char': align === 'decimal' ? '.' : undefined,
    'style:leader-style': leader?.[0],
    'style:leader-text': leader?.[1],
  })));

const tabs: ParagraphCodec = {
  names: ['style:tab-stops'],
  read(_, props, __, element) {
    const found = readTabs(element);
    if (found) props.tabs = found;
  },
  write({ tabs }, _, __, children) {
    if (tabs) children.push(writeTabs(tabs));
  },
};

// ---- lines and color around it ----

const borders: ParagraphCodec = {
  names: BORDER_NAMES,
  read(attributes, props, _, element) {
    const { top, right, bottom, left } = readBorders(attributes, element, true);
    if (top) props.borderTop = top;
    if (bottom) props.borderBottom = bottom;
    if (left) props.borderStart = left;
    if (right) props.borderEnd = right;
  },
  write({ borderTop: top, borderBottom: bottom, borderStart: left, borderEnd: right }, out, context, children) {
    writeBorders({ ...(top && { top }), ...(right && { right }), ...(bottom && { bottom }), ...(left && { left }) }, out, (color) => context.rgb(color), (element) => children.push(element));
  },
};

const background: ParagraphCodec = {
  names: ['fo:background-color', 'loext:background-complex-color'],
  read(attributes, props, _, element) {
    const shading = readShading(attributes['fo:background-color'], element, 'loext:background-complex-color');
    if (shading) props.shading = shading;
  },
  write({ shading }, out, context, children) {
    out['fo:background-color'] = writeShading(shading, (color) => context.rgb(color), 'loext:background-complex-color', children);
  },
};

// ---- the rest ----

const widows: ParagraphCodec = {
  names: ['fo:widows', 'fo:orphans'],
  read(attributes, props) {
    const after = integer(attributes['fo:widows']) ?? -1, before = integer(attributes['fo:orphans']) ?? -1;
    if (after < 0 && before < 0) return;
    props.widowControl = Math.max(after, before) > 1; // Word has one switch for both
    if (after === before && (after === 0 || after === 2)) return;
    if (after >= 0) props.widows = after;
    if (before >= 0) props.orphans = before;
  },
  write({ widowControl, widows, orphans }, out) {
    if (widows !== undefined) out['fo:widows'] = String(widows);
    if (orphans !== undefined) out['fo:orphans'] = String(orphans);
    if (widows === undefined && orphans === undefined && widowControl !== undefined) out['fo:widows'] = out['fo:orphans'] = widowControl ? '2' : '0';
  },
};

const direction: ParagraphCodec = {
  names: ['style:writing-mode'],
  read(attributes, props) {
    const mode = attributes['style:writing-mode'];
    if (mode === 'rl-tb' || mode === 'rl') props.rtl = true;
    else if (mode === 'lr-tb' || mode === 'lr') props.rtl = false;
  },
  write({ rtl }, out) {
    if (rtl !== undefined) out['style:writing-mode'] = rtl ? 'rl-tb' : 'lr-tb';
  },
};

const autospace: ParagraphCodec = {
  names: ['style:text-autospace'],
  read(attributes, props) {
    const mode = attributes['style:text-autospace'];
    if (mode !== undefined) props.autoSpaceLatin = props.autoSpaceNumbers = mode === 'ideograph-alpha';
  },
  write({ autoSpaceLatin, autoSpaceNumbers }, out) {
    const on = autoSpaceLatin ?? autoSpaceNumbers;
    if (on !== undefined) out['style:text-autospace'] = on ? 'ideograph-alpha' : 'none';
  },
};

// LibreOffice has a name of its own for it. The one of the standard counts there only as what holds for the whole document.
const tabSize: ParagraphCodec = {
  names: ['style:tab-stop-distance', 'loext:tab-stop-distance'],
  read({ 'style:tab-stop-distance': standard, 'loext:tab-stop-distance': own = standard }, props) {
    const size = length(own);
    if (size) props.defaultTabSize = size;
  },
  write({ defaultTabSize }, out) {
    if (defaultTabSize !== undefined) out['style:tab-stop-distance'] = out['loext:tab-stop-distance'] = toLength(defaultTabSize);
  },
};

const CODECS: readonly ParagraphCodec[] = [
  indent('margin-left', 'indentStart', 'indentStartChars', 'fo:margin'), indent('margin-right', 'indentEnd', 'indentEndChars', 'fo:margin'), space('margin-top', 'spaceBefore'), space('margin-bottom', 'spaceAfter'),
  either('style:contextual-spacing', 'contextualSpacing', 'true', 'false'), lineSpacing, alignment,
  either('fo:keep-together', 'keepLines', 'always', 'auto'), widows, indent('text-indent', 'indentFirst', 'indentFirstChars'),
  either('fo:break-before', 'pageBreakBefore', 'page', 'auto'), background, borders, property('style:shadow', 'boxShadow', (text) => (text === 'none' ? text : readShadow(text)), (cast, context) => (cast === 'none' ? cast : writeShadow(cast, (color) => context.rgb(color)))), either('fo:keep-with-next', 'keepWithNext', 'always', 'auto'),
  either('text:number-lines', 'suppressLineNumbers', 'false', 'true'), tabSize, autospace,
  either('style:punctuation-wrap', 'hangingPunctuation', 'hanging', 'simple'), either('style:line-break', 'eastAsianLineBreak', 'strict', 'normal'),
  property('style:vertical-align', 'verticalAlign', (text) => VERTICAL.read(text), (value) => VERTICAL.write(value)), direction, flagOf('style:snap-to-layout-grid', 'snapToGrid'), tabs,
  property('style:font-independent-line-spacing', 'lineHeight', (text) => (text === 'true' ? 'size' : 'fonts'), (value) => (value === 'size' ? 'true' : 'false')),
];
const VERTICAL = words<NonNullable<ParagraphProps['verticalAlign']>>({ auto: 'auto', top: 'top', middle: 'center', bottom: 'bottom', baseline: 'baseline' });

const NOISE: Noise = {
  names: new Set([
    'fo:margin', 'style:page-number', 'fo:break-after', 'style:drop-cap', 'style:list-level', 'text:enable-numbering', 'loext:contextual-spacing', 'style:default-outline-level',
    'fo:hyphenation-ladder-count', 'fo:hyphenation-keep', 'loext:hyphenation-keep-type', 'loext:hyphenation-keep-line', 'text:relative-tab-stop-position', 'loext:text-indent',
  ]),
  hollow: new Set(['style:background-image']),
  usual: {
    'style:join-border': ['true'], 'style:auto-text-indent': ['false'], 'text:line-number': ['0'], 'style:register-true': ['false'],
    'fo:background-transparency': ['0%'], 'style:writing-mode-automatic': ['false', 'true'], 'loext:paragraph-composer': ['false'], 'fo:break-before': ['column'],
  },
};

// Whether words are divided holds for whole paragraphs, though it is said among the properties of their text. This is for
// shapes: what it means in a text document, where our settings are for all of it, is in word/odt.
export function hyphensIn(text: XmlElement | undefined): Pick<ParagraphProps, 'suppressHyphens'> {
  const said = text?.attributes['fo:hyphenate'];
  return said === undefined ? {} : { suppressHyphens: said !== 'true' };
}
export const withHyphens = (text: XmlElement | undefined, { suppressHyphens }: ParagraphProps): XmlElement | undefined =>
  (suppressHyphens === undefined ? text : { ...(text ?? xml('style:text-properties')), attributes: { ...text?.attributes, 'fo:hyphenate': suppressHyphens ? 'false' : 'true' } });

export const readParagraph = (element: XmlElement | undefined): ParagraphProps => readProps(element, CODECS, undefined, NOISE);
export const writeParagraph = (props: ParagraphProps | undefined, context: ParagraphWriter): XmlElement | undefined => writeProps('style:paragraph-properties', props, CODECS, context);
