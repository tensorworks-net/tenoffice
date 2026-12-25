// Run properties, w:rPr (§17.3.2.28), and Microsoft's additions to them (w14).
import type { Color } from '../../core/color.ts';
import { equal } from '../../core/equal.ts';
import type { CharacterProps, EastAsianLayout, FontNames, UnderlineStyle } from '../../core/text/properties.ts';
import { fromTwips } from '../../core/units.ts';
import { child, xml, type XmlElement } from '../../core/package/xml.ts';
import {
  flag, ignored, isOn, property, readProps, single, text, value, word, words, writeFlag, writeProps, type Codec, type Codecs, type Mutable,
} from './codec.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { NO_OUTLINE, TEXT_EFFECTS } from './text-effects.ts';
import {
  HIGHLIGHTS, halfPoints, integer, lineColor, measure, percent, readBorder, readChange, readColor, readLineColor, readRevision, readShading, revisionAttributes,
  toHalfPoints, writeBorder, writeColor, writeShading,
} from './values.ts';

// ---- fonts ----

const THEME_FONT = words({
  majorHAnsi: '+mj-lt', majorAscii: '+mj-lt', majorEastAsia: '+mj-ea', majorBidi: '+mj-cs',
  minorHAnsi: '+mn-lt', minorAscii: '+mn-lt', minorEastAsia: '+mn-ea', minorBidi: '+mn-cs',
});
const FONT_SLOTS = [
  ['latin', 'w:ascii', 'w:asciiTheme'], ['other', 'w:hAnsi', 'w:hAnsiTheme'], ['eastAsian', 'w:eastAsia', 'w:eastAsiaTheme'], ['complex', 'w:cs', 'w:cstheme'],
] as const;
const HINTS = words<NonNullable<FontNames['hint']>>({ eastAsia: 'eastAsian', cs: 'complex' });

const fonts: Codec<CharacterProps> = {
  read({ attributes }, props) {
    const font: Mutable<FontNames> = {};
    for (const [slot, name, theme] of FONT_SLOTS) {
      const family = THEME_FONT.read(attributes[theme]) ?? attributes[name];
      if (family) font[slot] = family;
    }
    const hint = HINTS.read(attributes['w:hint']);
    if (hint) font.hint = hint;
    if (Object.keys(font).length) props.font = font;
  },
  write({ font }, name) {
    if (!font) return undefined;
    const attributes: Record<string, string | undefined> = { 'w:hint': HINTS.write(font.hint) };
    for (const [slot, plain, theme] of FONT_SLOTS) {
      const family = font[slot], role = THEME_FONT.write(family as '+mj-lt');
      if (family) attributes[role ? theme : plain] = role ?? family;
    }
    const element = xml(name, attributes);
    return Object.keys(element.attributes).length ? element : undefined;
  },
};

// ---- properties that are two elements each ----

// Word passes over kinds of line it does not know, but takes the words for yes and no, all of them, for no line. That
// the color be automatic does not say anything either.
const underline: Codec<CharacterProps> = {
  read(element, props) {
    const style = element.attributes['w:val'], color = readLineColor(element);
    if (style !== undefined && UNDERLINES.has(style)) props.underline = style as UnderlineStyle;
    else if (style !== undefined && ON_OFF.has(style)) props.underline = 'none';
    if (color && !('auto' in color)) props.underlineColor = color;
  },
  write: ({ underline: style, underlineColor }, name, context) =>
    style || underlineColor ? xml(name, { 'w:val': style, ...lineColor(underlineColor, context) }) : undefined,
};
const UNDERLINES: ReadonlySet<string> = new Set<UnderlineStyle>([
  'none', 'single', 'words', 'double', 'thick', 'dotted', 'dottedHeavy', 'dash', 'dashedHeavy', 'dashLong', 'dashLongHeavy',
  'dotDash', 'dashDotHeavy', 'dotDotDash', 'dashDotDotHeavy', 'wave', 'wavyHeavy', 'wavyDouble',
]);
const ON_OFF: ReadonlySet<string> = new Set(['1', 'true', 'on', '0', 'false', 'off']);

// w:strike and w:dstrike, w:smallCaps and w:caps: one property here, of which `strong` wins if both are on.
function pair<K extends 'strike' | 'caps'>(key: K, mine: NonNullable<CharacterProps[K]>, strong: NonNullable<CharacterProps[K]>): Codec<CharacterProps> {
  return {
    read(element, props) {
      const on = isOn(element.attributes['w:val']), now = props[key];
      if (on ? now !== strong : now === undefined) props[key] = on ? mine : ('none' as CharacterProps[K]);
    },
    write(props, name) {
      const now = props[key];
      return now === mine ? writeFlag(name, true) : now === 'none' ? writeFlag(name, false) : undefined;
    },
  };
}

const language: Codec<CharacterProps> = {
  read({ attributes }, props) {
    const { 'w:val': latin, 'w:eastAsia': eastAsian, 'w:bidi': complex } = attributes;
    if (latin) props.language = latin;
    if (eastAsian) props.languageEastAsian = eastAsian;
    if (complex) props.languageComplex = complex;
  },
  write: (props, name) => (props.language || props.languageEastAsian || props.languageComplex
    ? xml(name, { 'w:val': props.language, 'w:eastAsia': props.languageEastAsian, 'w:bidi': props.languageComplex })
    : undefined),
};

// ---- the rest ----

const BRACKETS = new Set(['none', 'round', 'square', 'angle', 'curly']);
const eastAsianLayout = property<CharacterProps, 'eastAsianLayout'>('eastAsianLayout', ({ attributes }) => {
  const { 'w:id': id, 'w:combine': combine, 'w:combineBrackets': brackets = 'none', 'w:vert': upright, 'w:vertCompress': compress } = attributes;
  return {
    ...(id !== undefined && { id }),
    ...(combine !== undefined && isOn(combine) && { combine: (BRACKETS.has(brackets) ? brackets : 'none') as NonNullable<EastAsianLayout['combine']> }),
    ...(upright !== undefined && isOn(upright) && { upright: true }),
    ...(compress !== undefined && isOn(compress) && { compress: true }),
  };
}, (layout, name) => xml(name, {
  'w:id': layout.id,
  'w:combine': layout.combine && true,
  'w:combineBrackets': layout.combine === 'none' ? undefined : layout.combine,
  'w:vert': layout.upright,
  'w:vertCompress': layout.compress,
}));

const REVISIONS = { 'w:ins': 'inserted', 'w:del': 'deleted', 'w:moveFrom': 'movedFrom', 'w:moveTo': 'movedTo' } as const;
export type RevisionKind = (typeof REVISIONS)[keyof typeof REVISIONS];
export const REVISION_KINDS = Object.entries(REVISIONS) as readonly (readonly [string, RevisionKind])[];
export const revisionKind = (name: string): RevisionKind | undefined => (Object.hasOwn(REVISIONS, name) ? REVISIONS[name as keyof typeof REVISIONS] : undefined);

const nothing = ignored as Codec<CharacterProps>;

const pen = (color: Color, context: WriteContext): string | undefined => ('auto' in color ? undefined : HIGHLIGHTS.write(context.rgb(color)));
const shading = property<CharacterProps, 'shading'>('shading', readShading, writeShading);

// In the order Word writes them. What is tracked about a run is written around it, not in its properties.
const RUN: Codecs<CharacterProps> = {
  'w:ins': nothing, 'w:del': nothing, 'w:moveFrom': nothing, 'w:moveTo': nothing,
  'w:rStyle': text('style'),
  'w:rFonts': fonts,
  'w:b': flag('bold'),
  'w:bCs': flag('boldComplex'),
  'w:i': flag('italic'),
  'w:iCs': flag('italicComplex'),
  'w:caps': pair('caps', 'all', 'all'),
  'w:smallCaps': pair('caps', 'small', 'all'),
  'w:strike': pair('strike', 'single', 'double'),
  'w:dstrike': pair('strike', 'double', 'double'),
  'w:outline': property('outline', (element): CharacterProps['outline'] => isOn(element.attributes['w:val']) || NO_OUTLINE, (outline, name) =>
    (outline === true || equal(outline, NO_OUTLINE) ? writeFlag(name, outline === true) : undefined)),
  'w:shadow': flag('shadow'),
  'w:emboss': flag('emboss'),
  'w:imprint': flag('engrave'),
  'w:noProof': flag('noProof'),
  'w:snapToGrid': flag('snapToGrid'),
  'w:vanish': flag('hidden'),
  'w:webHidden': flag('hiddenOnWeb'),
  'w:color': property('color', readColor, writeColor),
  'w:spacing': value('spacing', measure, fromTwips),
  'w:w': value('scale', percent, (scale) => Math.min(600, Math.max(0, Math.round(scale * 100)))),
  'w:kern': value('kerning', halfPoints, toHalfPoints),
  'w:position': value('raise', halfPoints, toHalfPoints),
  'w:sz': value('size', halfPoints, toHalfPoints),
  'w:szCs': value('sizeComplex', halfPoints, toHalfPoints),
  'w:highlight': property('highlight', ({ attributes: { 'w:val': name } }): Color | undefined => {
    const rgb = HIGHLIGHTS.read(name);
    return rgb ? { rgb } : name === 'none' ? { auto: true } : undefined;
  }, (color, name, context) => xml(name, { 'w:val': pen(color, context) ?? 'none' })),
  'w:u': underline,
  'w:effect': null,
  'w:bdr': property('border', readBorder, writeBorder),
  'w:shd': {
    read: shading.read,
    // Colors that the highlighter does not have look the same as shading, which would be behind them.
    write: (props, name, context) => shading.write(props.highlight && !('auto' in props.highlight) && !pen(props.highlight, context) ? { shading: { fill: props.highlight } } : props, name, context),
  },
  'w:fitText': property('fitText', ({ attributes }) => {
    const width = measure(attributes['w:val']), id = attributes['w:id'];
    return width === undefined ? undefined : { width, ...(id !== undefined && { id }) };
  }, ({ width, id }, name) => xml(name, { 'w:val': fromTwips(width), 'w:id': id })),
  'w:vertAlign': word('script', words({ baseline: 'normal', superscript: 'super', subscript: 'sub' })),
  'w:rtl': flag('rtl'),
  'w:cs': flag('complex'),
  'w:em': word('emphasis', words(Object.fromEntries(['none', 'dot', 'comma', 'circle', 'underDot'].map((mark) => [mark, mark])))),
  'w:lang': language,
  'w:eastAsianLayout': eastAsianLayout,
  'w:specVanish': flag('runIn'),
  'w:oMath': null,
  ...TEXT_EFFECTS,
  '*': null,
  'w:rPrChange': property('formatChange', (element, context) => readChange(element, readCharacter, context), (change, name, context) =>
    xml(name, revisionAttributes(change, context), writeProps('w:rPr', change.before, RUN, context) ?? xml('w:rPr'))),
};

// Of a paragraph mark: here the properties say whether it was inserted or deleted.
const MARK: Codecs<CharacterProps> = {
  ...RUN,
  ...Object.fromEntries(REVISION_KINDS.map(([name, kind]) => [
    name, property<CharacterProps, RevisionKind>(kind, readRevision, (revision, name, context) => xml(name, revisionAttributes(revision, context)))])),
};

export const readCharacter = (element: XmlElement | undefined, context: ReadContext): CharacterProps => context.shared(readProps(element, RUN, context));
export const readMark = (element: XmlElement | undefined, context: ReadContext): CharacterProps => context.shared(readProps(element, MARK, context));
export const writeCharacter = (props: CharacterProps | undefined, context: WriteContext): XmlElement | undefined =>
  props && writeProps('w:rPr', props, RUN, context);
export const writeMark = (props: CharacterProps | undefined, context: WriteContext): XmlElement | undefined =>
  props && writeProps('w:rPr', props, MARK, context);

export const childProps = (element: XmlElement, context: ReadContext): CharacterProps => readCharacter(single(element, 'w:rPr'), context);
