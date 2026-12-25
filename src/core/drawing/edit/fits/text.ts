// Text and its formatting, as schemas (core/document/schema.ts). That it is a text at all core/edit sees to; what may stand
// in it is for each application to say.
import {
  anything, either, flag, hole, list, must, named, nothing, one, shape, text, yes, type AnySchema, type Props, type Schema,
} from '../../../document/schema.ts';
import type {
  Alignment, BorderLine, Bullet, CharacterProps, EastAsianLayout, FontLook, FontLooks, FontNames, Hyperlink, LineSpacing, ParagraphProps, Revision, Shading, Spacing, TabStop, UnderlineStyle,
} from '../../../text/properties.ts';
import type { RichText } from '../../../text/text.ts';
import { entryOf, isPlainObject } from '../../../entries.ts';
import type { ListStyle, TextBody, TextField, TextLevel, TextMath } from '../../model.ts';
import { adjust, color, effects, fill, line } from './look.ts';
import { count, level, markup, number } from './values.ts';

const NUMBER = must(number), TEXT = must(text);

const revised: Props<Revision> = { id: text, author: text, date: text, utc: text }, revision = shape(revised);
export const link = shape<Hyperlink>({ url: text, anchor: text, tooltip: text, action: text, target: text, color: one('text') });
const border = shape<BorderLine>({ style: TEXT, width: NUMBER, color, space: number, shadow: flag, frame: flag });
const shading = shape<Shading>({ fill: color, pattern: text, color });
const fontLook = shape<FontLook>({ name: TEXT, panose: text, pitchFamily: number, charset: number });
export const fontLooks = shape<FontLooks>({ latin: fontLook, eastAsian: fontLook, complex: fontLook, symbol: fontLook });
export const font = shape<FontNames>({ latin: text, eastAsian: text, complex: text, symbol: text, other: text, hint: one('eastAsian', 'complex'), looks: fontLooks });

// Of what was there before somebody changed it no more is asked than that it is something.
const before = must(shape<object>({}));

export const CHARACTER: Props<CharacterProps> = {
  style: text, font, size: number, sizeComplex: number, bold: flag, boldComplex: flag, italic: flag, italicComplex: flag, underlineColor: color, strike: one('none', 'single', 'double'), color, fill, outline: either(line, yes), effects,
  underline: one<UnderlineStyle>(
    'none', 'single', 'words', 'double', 'thick', 'dotted', 'dottedHeavy', 'dash', 'dashedHeavy', 'dashLong', 'dashLongHeavy', 'dotDash', 'dashDotHeavy', 'dotDotDash', 'dashDotDotHeavy', 'wave', 'wavyHeavy', 'wavyDouble',
  ),
  highlight: color, shading, border, caps: one('none', 'small', 'all'), script: one('normal', 'super', 'sub'), raise: number, baseline: number, spacing: number, scale: number, kerning: number, ligatures: text, numberForm: text,
  numberSpacing: text, stylisticSets: list(number), contextualAlternates: flag, hidden: flag, hiddenOnWeb: flag, runIn: flag, emboss: flag, engrave: flag, shadow: flag,
  fitText: shape<NonNullable<CharacterProps['fitText']>>({ width: NUMBER, id: text }), snapToGrid: flag, emphasis: text, rtl: flag, complex: flag, language: text, languageEastAsian: text, languageComplex: text, noProof: flag, link,
  eastAsianLayout: shape<EastAsianLayout>({ id: text, combine: one('none', 'round', 'square', 'angle', 'curly'), upright: flag, compress: flag }),
  inserted: revision, deleted: revision, movedFrom: revision, movedTo: revision, formatChange: shape<NonNullable<CharacterProps['formatChange']>>({ ...revised, before }), extra: markup,
};
export const character = shape(CHARACTER);

const space: Schema<Spacing> = either(number, shape<{ readonly lines: number }>({ lines: NUMBER }), one('auto'));
const lineSpacing: Schema<LineSpacing> = either(shape<{ readonly multiple: number }>({ multiple: NUMBER }), shape<{ readonly atLeast: number }>({ atLeast: NUMBER }), shape<{ readonly exactly: number }>({ exactly: NUMBER }));
const bullet = shape<Bullet>({
  type: one('none', 'character', 'number', 'picture'), text, scheme: text, start: count, picture: text, font: text, fontLook, color: either(color, one('text')),
  size: either(shape<{ readonly relative: number }>({ relative: NUMBER }), shape<{ readonly points: number }>({ points: NUMBER })),
});
export const PARAGRAPH: Props<ParagraphProps> = {
  style: text, indentStart: number, indentEnd: number, indentFirst: number, indentStartChars: number, indentEndChars: number, indentFirstChars: number, mirrorIndents: flag, spaceBefore: space, spaceAfter: space, lineSpacing,
  align: one<Alignment>('start', 'center', 'end', 'left', 'right', 'justify', 'distribute', 'justifyLow', 'justifyMedium', 'justifyHigh', 'thaiDistribute'), lineHeight: one('fonts', 'size'), contextualSpacing: flag,
  tabs: list(shape<TabStop>({ at: NUMBER, align: one('start', 'center', 'end', 'decimal', 'bar', 'clear'), leader: one('none', 'dot', 'hyphen', 'underscore', 'heavy', 'middleDot') })),
  keepWithNext: flag, keepLines: flag, pageBreakBefore: flag, widowControl: flag, suppressLineNumbers: flag, suppressHyphens: flag, borderTop: border, borderBottom: border, borderStart: border, borderEnd: border, borderBetween: border,
  borderBar: border, shading, list: either(shape<{ readonly id: string; readonly level: number }>({ id: TEXT, level: must(level) }), nothing), bullet, level, outlineLevel: level, rtl: flag,
  verticalAlign: one('auto', 'top', 'center', 'baseline', 'bottom'), snapToGrid: flag, adjustRightIndent: flag, wordWrap: flag, eastAsianLineBreak: flag, hangingPunctuation: flag, autoSpaceLatin: flag, autoSpaceNumbers: flag,
  defaultTabSize: number, frame: anything, section: anything, conditional: text, formatChange: shape<NonNullable<ParagraphProps['formatChange']>>({ ...revised, before }), extra: markup,
};
export const paragraph = shape(PARAGRAPH);

export const textLevel = shape<TextLevel>({ paragraph, character });
export const listStyle = shape<ListStyle>({ base: textLevel, levels: must(list(either(textLevel, hole))), extra: markup });

export const body = shape<TextBody>({
  insetLeft: number, insetTop: number, insetRight: number, insetBottom: number, anchor: one('top', 'center', 'bottom', 'justify', 'distribute'), anchorCenter: flag, wrap: flag,
  direction: one('horizontal', 'rotated90', 'rotated270', 'eastAsian', 'mongolian', 'stacked', 'stackedRtl'), rotation: number, upright: flag, columns: level, columnGap: number, columnsRtl: flag,
  fit: either(
    shape<{ readonly type: 'none' }>({ type: must(one('none')) }), shape<{ readonly type: 'shape' }>({ type: must(one('shape')) }),
    shape<Extract<NonNullable<TextBody['fit']>, { type: 'text' }>>({ type: must(one('text')), scale: number, spacing: number }),
  ),
  spaceFirstLast: flag, horizontalOverflow: one('overflow', 'clip'), verticalOverflow: one('overflow', 'clip', 'ellipsis'), warp: shape<NonNullable<TextBody['warp']>>({ preset: TEXT, adjust }), fromWordArt: flag, fullLines: flag,
  scene3d: markup, flat: flag, extra: markup,
});

// ---- texts ----

// What may stand in a text, by its type. Others are let through: nobody knows them.
export type Embeds = Readonly<Record<string, AnySchema>>;

interface Part { readonly type?: unknown; readonly props?: unknown; readonly paragraph?: unknown; readonly mark?: unknown; readonly content?: readonly Part[]; readonly text?: unknown; readonly embed?: unknown }

// At '*' is what stands in it, and at 'props' and 'paragraph' what its letters and paragraphs look like.
export function richText(embeds: () => Embeds): Schema<RichText> {
  const embed: AnySchema = {
    fits: (value) => isPlainObject(value) && typeof (value as Part).type === 'string' && (entryOf(embeds(), (value as { readonly type: string }).type)?.fits(value) ?? true),
    at: (key) => either(...Object.values(embeds())).at?.(key),
  };
  const isInline = (value: Part): boolean => isPlainObject(value) && character.fits(value.props) && (value.text === undefined ? embed.fits(value.embed) : text.fits(value.text));
  const isBlock = (value: Part): boolean => isPlainObject(value) && (value.type !== 'paragraph' ? embed.fits(value)
    : paragraph.fits(value.props) && (value.mark === undefined || character.fits(value.mark)) && Array.isArray(value.content) && value.content.every(isInline));
  return {
    fits: (value) => { const blocks = isPlainObject(value) ? (value as { readonly blocks?: unknown }).blocks : undefined; return Array.isArray(blocks) && blocks.every(isBlock); },
    at: (key) => (key === '*' ? embed : key === 'props' ? character : key === 'paragraph' ? paragraph : undefined),
  };
}

// In shapes and in tables of slides.
export const field = shape<TextField>({ type: must(one('field')), id: text, field: TEXT, text: TEXT, block: yes });
export const math = shape<TextMath>({ type: must(one('math')), omml: must(markup), display: flag, block: yes });
export const plain = richText(() => ({ field, math }));
export const names = named(text);
