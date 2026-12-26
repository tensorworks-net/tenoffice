// Formatting of characters, <style:text-properties> (§16.29.28, §20) ↔ `CharacterProps`. OpenDocument has most of it three
// times, for Western, East Asian and complex text; the model has the last apart, and what East Asian text has of its own is
// given to the text itself where there is some (scripts.ts).
import type { Color } from '../color.ts';
import type { ColorMap } from '../drawing/theme.ts';
import type { CharacterProps, EastAsianLayout, FontNames, UnderlineStyle } from '../text/properties.ts';
import { entryOf } from '../entries.ts';
import { xml, type XmlElement } from '../package/xml.ts';
import { readBorders, writeBorders } from './borders.ts';
import { either, property, readProps, wordOf, writeProps, type Codec, type Noise } from './codec.ts';
import { NO_SHADING, readShading, writeShading } from './shading.ts';
import { color, complexColor, length, percent, round, toBoolean, toLength, toPercent, words, writeComplexColor, type Mutable } from './values.ts';

export interface CharacterReader {
  font(name: string): string | undefined;  // the family of a font face
  readonly size?: number;                  // what sizes in percent, and distances above the line, are a part of
  readonly drawing?: boolean;              // text of shapes and cells, which is said in DrawingML's words where Word has others
}
export interface CharacterWriter {
  font(family: string): string;            // the name of the font face for a family, or a role in the theme
  rgb(color: Color): string;
  readonly map?: ColorMap | undefined;    // of the slide's master
  readonly size?: number;
}
type TextCodec = Codec<CharacterProps, CharacterReader, CharacterWriter>;

// ---- fonts ----

// "'Times New Roman'", and of a list the first.
export function familyOf(text: string | undefined): string | undefined {
  const match = /^\s*(?:'([^']*)'|"([^"]*)"|([^,;]+))/.exec(text ?? '');
  return (match?.[1] ?? match?.[2] ?? match?.[3])?.trim() || undefined;
}

const FONT_SLOTS = [['latin', 'style:font-name', 'fo:font-family'], ['eastAsian', 'style:font-name-asian', 'style:font-family-asian'], ['complex', 'style:font-name-complex', 'style:font-family-complex']] as const;

const fonts: TextCodec = {
  names: FONT_SLOTS.flatMap(([, name, family]) => [name, family]),
  read(attributes, props, context) {
    const font: Mutable<FontNames> = {};
    for (const [slot, name, family] of FONT_SLOTS) {
      const face = attributes[name];
      const found = (face ? context.font(face) : undefined) ?? familyOf(attributes[family]) ?? face;
      // LibreOffice writes names for the fonts of a theme, '+mn-lt', without saying which these are, and shows its own.
      if (found?.startsWith('+m')) { if (slot === 'latin') font[slot] = 'Liberation Sans'; } else if (found) font[slot] = found;
    }
    if (font.latin !== undefined && context.drawing === false) font.other = font.latin; // for Word é, – and Greek letters have one of their own, which is Times New Roman where nothing says it
    for (const _ in font) {
      props.font = font;
      break;
    }
  },
  write({ font }, out, context) {
    for (const [slot, name] of FONT_SLOTS) {
      const family = font?.[slot] ?? (slot === 'latin' ? font?.other ?? font?.symbol : undefined);
      const face = family && context.font(family);
      if (face) out[name] = face;
    }
  },
};

// ---- sizes and weights ----

const sizeIn = (text: string | undefined, below: number | undefined): number | undefined => {
  const share = percent(text);
  return share === undefined ? length(text) || undefined : round(share * (below ?? 12), 1);
};

const size: TextCodec = {
  names: ['fo:font-size', 'style:font-size-asian', 'style:font-size-complex', 'style:font-size-rel', 'style:font-size-rel-asian', 'style:font-size-rel-complex'],
  read(attributes, props, context) {
    const more = length(attributes['style:font-size-rel']);
    const western = more === undefined ? sizeIn(attributes['fo:font-size'], context.size) : (context.size ?? 12) + more;
    const complex = sizeIn(attributes['style:font-size-complex'], context.size);
    if (western !== undefined) props.size = western;
    if (complex !== undefined) props.sizeComplex = complex;
  },
  // Files of Word say 0 where they mean nothing at all.
  write(props, out) {
    if (props.size) out['fo:font-size'] = out['style:font-size-asian'] = toLength(props.size);
    if (props.sizeComplex) out['style:font-size-complex'] = toLength(props.sizeComplex);
  },
};

export const isBold = (text: string | undefined): boolean | undefined => (text === undefined ? undefined : text === 'bold' || Number(text) >= 600);
export const isItalic = (text: string | undefined): boolean | undefined => (text === undefined ? undefined : text === 'italic' || text === 'oblique');

const style = (attribute: 'font-weight' | 'font-style', key: 'bold' | 'italic', complexKey: 'boldComplex' | 'italicComplex', is: (text: string | undefined) => boolean | undefined, yes: string): TextCodec => ({
  names: [`fo:${attribute}`, `style:${attribute}-asian`, `style:${attribute}-complex`],
  read(attributes, props) {
    const western = is(attributes[`fo:${attribute}`]), complex = is(attributes[`style:${attribute}-complex`]);
    if (western !== undefined) props[key] = western;
    if (complex !== undefined) props[complexKey] = complex;
  },
  write(props, out) {
    const say = (value: boolean): string => (value ? yes : 'normal');
    if (props[key] !== undefined) out[`fo:${attribute}`] = out[`style:${attribute}-asian`] = say(props[key]);
    if (props[complexKey] !== undefined) out[`style:${attribute}-complex`] = say(props[complexKey]);
  },
});

// ---- lines ----

type LineLook = readonly [style: string, type?: string, width?: string];
const UNDERLINES: Readonly<Record<UnderlineStyle, LineLook>> = {
  none: ['none'], single: ['solid'], words: ['solid'], double: ['solid', 'double'], thick: ['solid', undefined, 'bold'], dotted: ['dotted'], dottedHeavy: ['dotted', undefined, 'bold'],
  dash: ['dash'], dashedHeavy: ['dash', undefined, 'bold'], dashLong: ['long-dash'], dashLongHeavy: ['long-dash', undefined, 'bold'], dotDash: ['dot-dash'],
  dashDotHeavy: ['dot-dash', undefined, 'bold'], dotDotDash: ['dot-dot-dash'], dashDotDotHeavy: ['dot-dot-dash', undefined, 'bold'], wave: ['wave'], wavyHeavy: ['wave', undefined, 'bold'],
  wavyDouble: ['wave', 'double'],
};
// Undefined where the file has a line that there is not, which goes for no line said.
const underlineOf = (line: string | undefined, type: string | undefined, width: string | undefined): UnderlineStyle | undefined => {
  if (line === 'none' || type === 'none') return 'none';
  if (line === undefined) return type === 'double' ? 'double' : undefined;
  const wanted = line === 'small-wave' ? 'wave' : line, heavy = width === 'bold' || width === 'thick' ? 'bold' : undefined, double = type === 'double' ? 'double' : undefined;
  const entries = Object.entries(UNDERLINES) as [UnderlineStyle, LineLook][];
  return (entries.find(([, look]) => look[0] === wanted && look[1] === double && (double || look[2] === heavy)) ?? entries.find(([, look]) => look[0] === wanted))?.[0];
};

const underline: TextCodec = {
  names: ['style', 'type', 'width', 'color', 'mode'].map((part) => `style:text-underline-${part}`),
  read(attributes, props) {
    const { 'style:text-underline-style': line, 'style:text-underline-type': type, 'style:text-underline-width': width, 'style:text-underline-mode': mode } = attributes;
    const color = attributes['style:text-underline-color'];
    const found = underlineOf(line, type, width);
    if (!found) return;
    props.underline = found === 'single' && mode === 'skip-white-space' ? 'words' : found;
    const own = readColor(color);
    if (own && found !== 'none') props.underlineColor = own;
  },
  write({ underline, underlineColor }, out, context) {
    if (underline === undefined) return;
    const [line, type, width] = entryOf(UNDERLINES, underline) ?? UNDERLINES.single;
    out['style:text-underline-style'] = line;
    if (line === 'none') return;
    if (type) out['style:text-underline-type'] = type;
    out['style:text-underline-width'] = width ?? 'auto';
    out['style:text-underline-color'] = underlineColor && !('auto' in underlineColor) ? `#${context.rgb(underlineColor)}` : 'font-color';
    if (underline === 'words') out['style:text-underline-mode'] = 'skip-white-space';
  },
};
const readColor = (text: string | undefined): Color | undefined => (text === 'font-color' ? undefined : color(text));

const LINES: ReadonlySet<string> = new Set(['solid', 'dotted', 'dash', 'long-dash', 'dot-dash', 'dot-dot-dash', 'wave']);

const strike: TextCodec = {
  names: ['style:text-line-through-style', 'style:text-line-through-type', 'style:text-line-through-width', 'style:text-line-through-color'],
  read(attributes, props) {
    const line = attributes['style:text-line-through-style'], type = attributes['style:text-line-through-type'];
    if (line === 'none' || type === 'none') props.strike = 'none';
    else if (type === 'double' || LINES.has(line ?? '')) props.strike = type === 'double' ? 'double' : 'single';
  },
  write({ strike }, out) {
    if (strike === undefined) return;
    out['style:text-line-through-style'] = strike === 'none' ? 'none' : 'solid';
    out['style:text-line-through-type'] = strike;
  },
};

// ---- colors ----

const colorOf = ({ color, fill }: CharacterProps): Color | undefined => color ?? (fill?.type === 'solid' ? fill.color : undefined);

// Letters with a line around them are hollow in OpenDocument, and the line has the color of the text. So that is written only of
// those that look like it: without a fill, or white, which LibreOffice too makes of PowerPoint's. The line of others is left out.
function contourOf(props: CharacterProps, { rgb }: Pick<CharacterWriter, 'rgb'>): Color | undefined {
  const { outline, fill } = props, line = typeof outline === 'object' && outline.fill?.type === 'solid' ? outline.fill.color : undefined, color = colorOf(props);
  return fill?.type === 'none' || (color && !('auto' in color) && rgb(color) === 'FFFFFF') ? line : undefined;
}

const textColor: TextCodec = {
  names: ['fo:color', 'style:use-window-font-color', 'loext:opacity', 'loext:char-complex-color', 'loext:theme-color', 'loext:color-lum-mod', 'loext:color-lum-off'],
  read(attributes, props, _, element) {
    const own = complexColor(element, 'loext:char-complex-color') ?? color(attributes['fo:color']), opacity = percent(attributes['loext:opacity']);
    if (attributes['style:use-window-font-color'] === 'true') props.color = { auto: true };
    else if (own) props.color = opacity === undefined || opacity === 1 ? own : { ...own, changes: [...(own.changes ?? []), ['alpha', opacity]] };
  },
  write(props, out, context, children) {
    const value = contourOf(props, context) ?? colorOf(props);
    if (!value) return;
    if ('auto' in value) {
      out['style:use-window-font-color'] = 'true';
      return;
    }
    out['fo:color'] = `#${context.rgb(value)}`;
    const alpha = value.changes?.findLast(([name]) => name === 'alpha')?.[1];
    if (alpha !== undefined && alpha < 1) out['loext:opacity'] = toPercent(alpha);
    const themed = writeComplexColor(value, 'loext:char-complex-color', context.map);
    if (themed) children.push(themed);
  },
};

const background: TextCodec = {
  names: ['fo:background-color', 'loext:char-background-complex-color'],
  read(attributes, props, context, element) {
    const shading = readShading(attributes['fo:background-color'], element, 'loext:char-background-complex-color');
    if (!shading) return;
    // No color behind letters is what they have anyway: no style there gives them one.
    if (!context.drawing) props.shading = shading;
    else if (!('auto' in shading.fill!)) props.highlight = shading.fill!;
  },
  write({ highlight, shading }, out, context, children) {
    out['fo:background-color'] = writeShading(highlight && !('auto' in highlight) ? { fill: highlight } : shading ?? (highlight && NO_SHADING), (value) => context.rgb(value), 'loext:char-background-complex-color', children);
  },
};

// ---- above and below the line ----

// It is said in parts of the size, which may be that of what is around the text.
export function readPosition(text: string, size: number | undefined, sizeComplex?: number): Pick<CharacterProps, 'script' | 'raise' | 'size' | 'sizeComplex'> {
  const [first, second] = text.trim().split(/\s+/), height = percent(second) ?? 1, raise = percent(first);
  if (first === 'super' || first === 'sub') return { script: first };
  if (!raise) return first ? { script: 'normal' } : {};
  if (height > 0.9) return { raise: round(raise * (size ?? 12), 1) };
  if (Math.abs(height - 0.6) < 0.08 || !size) return { script: raise > 0 ? 'super' : 'sub' };
  // Not as small as such letters are here, which have one size: the same in words that say it.
  return { raise: round(raise * size, 1), size: round(size * height, 1), ...(sizeComplex && { sizeComplex: round(sizeComplex * height, 1) }) };
}

const position: TextCodec = {
  names: ['style:text-position'],
  read(attributes, props, context) {
    const text = attributes['style:text-position'] ?? '', raise = context.drawing && percent(text.trim().split(/\s+/)[0]);
    if (raise) props.baseline = raise;
    else Object.assign(props, readPosition(text, props.size ?? context.size, props.sizeComplex));
  },
  write({ script, raise, baseline }, out, { size }) {
    if (script === 'super' || script === 'sub') out['style:text-position'] = `${script} 58%`;
    else if (raise) out['style:text-position'] = `${toPercent(round(raise / (size ?? 12), 4))} 100%`;
    else if (baseline) out['style:text-position'] = `${toPercent(Math.max(-1, Math.min(1, baseline)))} 58%`;
    else if (script === 'normal' || raise === 0 || baseline === 0) out['style:text-position'] = '0% 100%';
  },
};

// ---- language ----

const LANGUAGES = [['language', 'fo:language', 'fo:country', 'fo:script', 'style:rfc-language-tag'],
  ['languageEastAsian', 'style:language-asian', 'style:country-asian', 'style:script-asian', 'style:rfc-language-tag-asian'],
  ['languageComplex', 'style:language-complex', 'style:country-complex', 'style:script-complex', 'style:rfc-language-tag-complex']] as const;
const NO_LANGUAGE = 'zxx';

const language: TextCodec = {
  names: LANGUAGES.flatMap(([, ...names]) => names),
  read(attributes, props) {
    for (const [key, name, country, script, tag] of LANGUAGES) {
      const said = attributes[name];
      if (attributes[tag]) props[key] = attributes[tag];
      else if (said) props[key] = said === 'none' || said === NO_LANGUAGE ? NO_LANGUAGE : [said, attributes[script], attributes[country]].filter((part) => part && part !== 'none').join('-');
    }
  },
  write(props, out) {
    for (const [key, name, country, script, tag] of LANGUAGES) {
      const [first, ...rest] = props[key]?.split('-') ?? [];
      if (!first) continue;
      out[name] = first;
      const region = rest.find((part) => /^([a-z]{2}|\d{3})$/i.test(part)), written = rest.find((part) => /^[a-z]{4}$/i.test(part));
      out[country] = region ?? 'none';
      if (written) out[script] = written;
      if (rest.length > (region ? 1 : 0) + (written ? 1 : 0)) out[tag] = props[key];
    }
  },
};

// ---- the rest ----

const caps: TextCodec = {
  names: ['fo:font-variant'],              // and fo:text-transform, which has two values more that are kept
  read(attributes, props) {
    const { 'fo:font-variant': variant, 'fo:text-transform': transform } = attributes;
    if (transform === 'uppercase') props.caps = 'all';
    else if (variant === 'small-caps') props.caps = 'small';
    else if (transform === undefined ? variant !== undefined : transform === 'none') props.caps = 'none';
  },
  write({ caps }, out) {
    if (caps === undefined) return;
    // For LibreOffice they are one property. If both are said and differ, any of them may hold, depending on how much else is.
    if (caps !== 'small') out['fo:text-transform'] = caps === 'all' ? 'uppercase' : 'none';
    if (caps !== 'all') out['fo:font-variant'] = caps === 'small' ? 'small-caps' : 'normal';
  },
};

// There is one kind of shadow, which that of letters on slides becomes as well.
const shadow: TextCodec = {
  names: ['fo:text-shadow'],
  read(attributes, props) {
    if (attributes['fo:text-shadow'] !== undefined) props.shadow = attributes['fo:text-shadow'] !== 'none';
  },
  write({ shadow: own, effects }, out) {
    const casts = own ?? (effects && effects.outerShadow !== undefined);
    if (casts !== undefined) out['fo:text-shadow'] = casts ? '1pt 1pt' : 'none';
  },
};

const relief: TextCodec = {
  names: ['style:font-relief'],
  read(attributes, props) {
    const value = attributes['style:font-relief'];
    if (value === 'embossed') props.emboss = true;
    else if (value === 'engraved') props.engrave = true;
    else if (value === 'none') props.emboss = props.engrave = false;
  },
  write({ emboss, engrave }, out) {
    if (emboss !== undefined || engrave !== undefined) out['style:font-relief'] = emboss ? 'embossed' : engrave ? 'engraved' : 'none';
  },
};

const BRACKETS: Readonly<Record<NonNullable<EastAsianLayout['combine']>, readonly [string, string]>> = { none: ['', ''], round: ['(', ')'], square: ['[', ']'], angle: ['<', '>'], curly: ['{', '}'] };
const combine: TextCodec = {
  names: ['style:text-combine', 'style:text-combine-start-char', 'style:text-combine-end-char'],
  read(attributes, props) {
    const how = attributes['style:text-combine'], start = attributes['style:text-combine-start-char'] ?? '';
    if (how === 'letters') props.eastAsianLayout = { upright: true, compress: true };
    else if (how === 'lines') props.eastAsianLayout = { combine: (Object.entries(BRACKETS).find(([, pair]) => pair[0] === start)?.[0] ?? 'none') as NonNullable<EastAsianLayout['combine']> };
  },
  write({ eastAsianLayout: layout }, out) {
    if (!layout) return;
    out['style:text-combine'] = layout.combine ? 'lines' : layout.upright ? 'letters' : 'none';
    const [start, end] = entryOf(BRACKETS, layout.combine ?? 'none') ?? BRACKETS.none;
    if (start) [out['style:text-combine-start-char'], out['style:text-combine-end-char']] = [start, end];
  },
};

const LOEXT = 'loext';
const border: TextCodec = {
  names: ['', '-top', '-right', '-bottom', '-left'].flatMap((side) => ['fo', LOEXT].flatMap((prefix) => [`${prefix}:border${side}`, `${prefix}:padding${side}`])),
  read(attributes, props) {
    const { top, bottom, left, right } = readBorders(attributes), line = top ?? bottom ?? left ?? right;
    if (line) props.border = line;
  },
  write({ border }, out, context) {
    if (border) writeBorders({ top: border, right: border, bottom: border, left: border }, out, (value) => context.rgb(value), undefined, LOEXT);
    delete out['style:border-line-width'];
  },
};

const outline: TextCodec = {
  names: ['style:text-outline'],
  read({ 'style:text-outline': text }, props) {
    if (text !== undefined) props.outline = text === 'true' || { fill: { type: 'none' } };
  },
  write(props, out, context) {
    if (props.outline) out['style:text-outline'] = toBoolean(props.outline === true || contourOf(props, context) !== undefined);
  },
};

const CODECS: readonly TextCodec[] = [
  caps, textColor, background, outline, strike, fonts, size, position, language,
  style('font-style', 'italic', 'italicComplex', isItalic, 'italic'),
  style('font-weight', 'bold', 'boldComplex', isBold, 'bold'),
  property('fo:letter-spacing', 'spacing', (text) => (text === 'normal' ? 0 : length(text)), (value) => (value ? toLength(value) : 'normal')),
  relief,
  shadow,
  underline,
  property('style:letter-kerning', 'kerning', (text) => (text === 'true' ? 1 : 0), (value) => (value ? 'true' : 'false')),
  property('style:text-scale', 'scale', percent, (scale) => (scale > 0 ? toPercent(scale) : undefined)),
  combine,
  wordOf('style:text-emphasize', 'emphasis', words<string>({
    none: 'none', 'dot above': 'dot', 'disc above': 'dot', 'accent above': 'comma', 'circle above': 'circle', 'dot below': 'underDot', 'disc below': 'underDot', 'accent below': 'underDot', 'circle below': 'underDot',
  })),
  border,
  either('text:display', 'hidden', 'none', 'true'),
];

const NOISE: Noise = {
  names: new Set([
    'officeooo:rsid', 'officeooo:paragraph-rsid', 'text:rsid', 'text:paragraph-rsid', 'style:script-type', 'loext:char-shading-value', 'style:font-charset', 'style:font-charset-asian', 'style:font-charset-complex',
    ...['generic', 'generic-asian', 'generic-complex'].map((part) => `style:font-family-${part}`), ...['', '-asian', '-complex'].flatMap((part) => [`style:font-pitch${part}`, `style:font-style-name${part}`]),
    'fo:hyphenate', 'fo:hyphenation-remain-char-count', 'fo:hyphenation-push-char-count', 'loext:hyphenation-no-caps', 'loext:hyphenation-no-last-word', 'loext:hyphenation-word-char-count', 'loext:hyphenation-zone',
    'loext:hyphenation-compound-remain-char-count', 'loext:hyphenation-compound-push-char-count', 'loext:hyphenation-level', 'loext:font-optical-sizing', 'xlink:href', 'fo:text-align', 'style:writing-mode', 'text:condition',
  ]),
  usual: {
    'fo:text-transform': ['none', 'uppercase'], 'style:text-overline-style': ['none'], 'style:text-overline-color': ['font-color'], 'style:text-overline-mode': ['continuous'],
    'style:text-line-through-mode': ['continuous'], 'style:text-underline-mode': ['continuous'], 'style:text-blinking': ['false'], 'style:text-rotation-angle': ['0'],
    'style:text-rotation-scale': ['line-height'], 'loext:shadow': ['none'], 'style:shadow': ['none'],
  },
};

export const readCharacter = (element: XmlElement | undefined, context: CharacterReader): CharacterProps => readProps(element, CODECS, context, NOISE);

export const writeCharacter = (props: CharacterProps | undefined, context: CharacterWriter): XmlElement | undefined =>
  writeProps('style:text-properties', props, CODECS, props?.size === undefined ? context : { ...context, font: (family) => context.font(family), rgb: (value) => context.rgb(value), map: context.map, size: props.size });

// A font face for a family, as office:font-face-decls lists them.
export const writeFontFace = (name: string, family: string, more: Readonly<Record<string, string>> = {}, children: readonly XmlElement[] = []): XmlElement =>
  xml('style:font-face', { 'style:name': name, 'svg:font-family': /[^\w-]/.test(family) ? `'${family.replaceAll("'", '')}'` : family, ...more }, children);
