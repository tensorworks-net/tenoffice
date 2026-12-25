// Formatting of characters and paragraphs (MS-PPT 2.9.13–2.9.40): each kind is a mask that says which of its fields
// follow, and then those. PowerPoint 2000 and 2002 added theirs in records of their own, the extensions 9 and 10.
import { resolveColor, type Color, type ColorContext } from '../../core/color.ts';
import type { FontInfo, Media } from '../../core/document/document.ts';
import type { Effects, TextLevel } from '../../core/drawing/model.ts';
import { noteFont, readLook } from '../../core/fonts/look.ts';
import { Reader } from '../../core/image/reader.ts';
import { readUtf16, type OleRecord } from '../../core/ole/records.ts';
import type { Alignment, Bullet, CharacterProps, FontNames, LineSpacing, ParagraphProps, Spacing, TabStop } from '../../core/text/properties.ts';
import { languageTag } from '../../core/text/languages.ts';
import { points, SCHEME, T, UNITS } from './names.ts';

// What the numbers in formatting refer to.
export interface StyleContext {
  readonly fonts: readonly (string | undefined)[];
  readonly newerFonts: readonly (string | undefined)[];        // of the extension 10
  bullet(index: number): string | undefined;                   // the id of a picture bullet
}

// Fonts that are in the file, as .pptx files have them too: Embedded OpenType.
export const FONT_FILE = 'application/x-fontdata', FACES = ['regular', 'bold', 'italic', 'boldItalic'] as const;

// The name takes 64 bytes; then come the charset, two of flags, and the pitch with the family. The faces of a font that are
// in the file follow it.
export function readFontInfos(collection: readonly OleRecord[], keep: (font: Media) => string): Record<string, FontInfo> {
  const fonts: Record<string, FontInfo> = {};
  let name = '';
  for (const { type, instance, data } of collection) {
    if (type === T.FontEntity && data.length >= 68) noteFont(fonts, name = readUtf16(data.subarray(0, 64)), readLook(data[67], data[64]));
    else if (type === T.FontData && Object.hasOwn(fonts, name) && FACES[instance]) {
      fonts[name] = { ...fonts[name], embedded: { ...fonts[name]?.embedded, [FACES[instance]]: keep({ type: FONT_FILE, data: data.slice() }) } };
    }
  }
  return fonts;
}

export function readFontNames(collection: readonly OleRecord[]): (string | undefined)[] {
  const names: (string | undefined)[] = [];
  for (const { type, instance, data } of collection) if (type === T.FontEntity) names[instance] = readUtf16(data.subarray(0, 64)) || undefined;
  return names;
}

export const ALIGNMENTS: readonly Alignment[] = ['left', 'center', 'right', 'justify', 'distribute', 'thaiDistribute', 'justifyLow'];
export const TAB_ALIGNS: readonly NonNullable<TabStop['align']>[] = ['start', 'center', 'end', 'decimal'];
export const FONT_ALIGNS: readonly NonNullable<ParagraphProps['verticalAlign']>[] = ['baseline', 'top', 'center', 'bottom'];
export const NUMBERINGS = [
  'alphaLcPeriod', 'alphaUcPeriod', 'arabicParenR', 'arabicPeriod', 'romanLcParenBoth', 'romanLcParenR', 'romanLcPeriod', 'romanUcPeriod', 'alphaLcParenBoth',
  'alphaLcParenR', 'alphaUcParenBoth', 'alphaUcParenR', 'arabicParenBoth', 'arabicPlain', 'romanUcParenBoth', 'romanUcParenR', 'ea1ChsPlain', 'ea1ChsPeriod',
  'circleNumDbPlain', 'circleNumWdWhitePlain', 'circleNumWdBlackPlain', 'ea1ChtPlain', 'ea1ChtPeriod', 'arabic1Minus', 'arabic2Minus', 'hebrew2Minus',
  'ea1JpnKorPlain', 'ea1JpnKorPeriod', 'arabicDbPlain', 'arabicDbPeriod', 'thaiAlphaPeriod', 'thaiAlphaParenR', 'thaiAlphaParenBoth', 'thaiNumPeriod',
  'thaiNumParenR', 'thaiNumParenBoth', 'hindiAlphaPeriod', 'hindiNumPeriod', 'ea1JpnChsDbPeriod', 'hindiNumParenR', 'hindiAlpha1Period',
] as const;

// Which bits of the masks announce what. The order of the fields is another one, see below.
export const PF = {
  hasBullet: 1, bulletHasFont: 2, bulletHasColor: 4, bulletHasSize: 8, bulletFlags: 15, bulletFont: 0x10, bulletColor: 0x20, bulletSize: 0x40, bulletChar: 0x80,
  leftMargin: 0x100, indent: 0x400, align: 0x800, lineSpacing: 0x1000, spaceBefore: 0x2000, spaceAfter: 0x4000, defaultTabSize: 0x8000,
  fontAlign: 0x10000, charWrap: 0x20000, wordWrap: 0x40000, overflow: 0x80000, wrapFlags: 0xe0000, tabStops: 0x100000, direction: 0x200000,
  bulletPicture: 0x800000, bulletScheme: 0x1000000, bulletHasScheme: 0x2000000,
} as const;
export const CF = {
  bold: 1, italic: 2, underline: 4, shadow: 0x10, emboss: 0x200, run9: 0x3c00, style: 0xffff,
  font: 0x10000, size: 0x20000, color: 0x40000, position: 0x80000, run10: 0x100000, eastAsianFont: 0x200000, ansiFont: 0x400000, symbolFont: 0x800000,
  newEastAsianFont: 0x1000000, complexFont: 0x2000000, more: 0x4000000,
} as const;

// ---- colors ----

const RGB = 0xfe;
const hex = (value: number): string => value.toString(16).toUpperCase().padStart(2, '0');

export const schemeColor = (index: number): Color | undefined => (SCHEME[index] ? { theme: SCHEME[index] } : undefined);

// A color as text, comments and animations have it: RGB, or its number in the scheme (ColorIndexStruct, 2.12.2).
export function readIndexedColor(value: number): Color | undefined {
  const index = value >>> 24;
  return index === RGB ? { rgb: hex(value & 255) + hex((value >> 8) & 255) + hex((value >> 16) & 255) } : schemeColor(index);
}

// A color with changes, and one that the scheme has not got, is written as what it comes out as.
export function writeIndexedColor(color: Color | undefined, colors: ColorContext): Uint8Array {
  if (!color) return new Uint8Array([0, 0, 0, 1]);
  const index = 'theme' in color && !color.changes?.length ? SCHEME.findIndex((name) => name === color.theme) : -1;
  if (index >= 0) return new Uint8Array([0, 0, 0, index]);
  const [red, green, blue] = resolveColor(color, colors);
  return new Uint8Array([red, green, blue, RGB]);
}

// ---- characters ----

export interface CharacterStyle {
  readonly props: CharacterProps;
  readonly run9: number;                   // which of the extension's runs this one belongs to
}

// The shadow and the relief that text could have before it had effects.
export const TEXT_SHADOW: Effects = { outerShadow: { color: { rgb: '000000', changes: [['alpha', 0.43]] }, blur: 3, distance: 3, direction: 45, align: 'tl' } };

export function readCharacter(reader: Reader, { fonts }: StyleContext): CharacterStyle {
  const mask = reader.u32(), style = mask & CF.style ? reader.u16() : 0;
  const has = (bit: number): boolean => (mask & bit) !== 0;
  const font = (bit: number): string | undefined => (has(bit) ? fonts[reader.u16()] : undefined);
  const latin = font(CF.font), eastAsian = font(CF.eastAsianFont), ansi = font(CF.ansiFont), symbol = font(CF.symbolFont);
  const size = has(CF.size) ? reader.i16() : undefined, color = has(CF.color) ? readIndexedColor(reader.u32()) : undefined;
  const position = has(CF.position) ? reader.i16() : undefined;
  const names: FontNames = { ...((ansi ?? latin) && { latin: ansi ?? latin! }), ...(eastAsian && { eastAsian }), ...(symbol && { symbol }) };
  return {
    run9: (style >> 10) & 15,
    props: {
      ...(Object.keys(names).length > 0 && { font: names }), ...(size !== undefined && size > 0 && { size }),
      ...(has(CF.bold) && { bold: (style & CF.bold) !== 0 }), ...(has(CF.italic) && { italic: (style & CF.italic) !== 0 }),
      ...(has(CF.underline) && { underline: style & CF.underline ? 'single' : 'none' }), ...(color && { color }),
      ...(has(CF.shadow) && { effects: style & CF.shadow ? TEXT_SHADOW : {} }), ...(has(CF.emboss) && { emboss: (style & CF.emboss) !== 0 }),
      ...(position !== undefined && { baseline: Math.abs(position) <= 100 ? position / 100 : 0 }),
    },
  };
}

// Which of the runs of extension 10 this one belongs to.
export function readCharacter9(reader: Reader): number {
  const mask = reader.u32();
  return mask & CF.run10 ? reader.u32() & 15 : 0;
}

export function readCharacter10(reader: Reader, { fonts, newerFonts }: StyleContext): CharacterProps {
  const mask = reader.u32(), names = newerFonts.length ? newerFonts : fonts;
  const eastAsian = mask & CF.newEastAsianFont ? names[reader.u16()] : undefined, complex = mask & CF.complexFont ? names[reader.u16()] : undefined;
  if (mask & CF.more) reader.skip(4);
  return eastAsian || complex ? { font: { ...(eastAsian && { eastAsian }), ...(complex && { complex }) } } : {};
}

// ---- paragraphs ----

// What a record says about paragraphs, as it says it: where the first line begins and where the others do are both
// counted from the edge of the text, and that there is a bullet, that it is a picture and that it is a number are three
// things, each of which can come from another style. `settle` makes our properties of it.
export interface PptParagraph {
  readonly props: ParagraphProps;
  readonly margin?: number;
  readonly first?: number;
  readonly marked?: boolean;               // has a bullet
  readonly picture?: string;               // '' for none
  readonly numbered?: boolean;
  readonly scheme?: string;
  readonly start?: number;
}
export interface PptLevel { readonly paragraph: PptParagraph; readonly character: CharacterProps }

export const NO_LEVEL: PptLevel = { paragraph: { props: {} }, character: {} };

export function settle(own: PptParagraph, under: PptParagraph = NO_LEVEL.paragraph): ParagraphProps {
  const { props, margin, first, marked, picture, numbered, scheme, start } = own, all = { ...under, ...own };
  const type = !all.marked ? 'none' : all.numbered ? 'number' : all.picture ? 'picture' : 'character';
  const { text, ...look } = props.bullet ?? {}, says = [marked, picture, numbered, scheme, start].some((value) => value !== undefined) || (text !== undefined && all.marked === true);
  const typed = says && (all.marked !== undefined || picture !== undefined || numbered !== undefined), character = typed && type === 'character' ? text ?? under.props.bullet?.text : undefined;
  const bullet: Bullet = {
    ...look, ...(character !== undefined && { text: character }), ...(typed && { type }), ...(typed && type === 'picture' && { picture: all.picture! }),
    ...(typed && type === 'number' && { scheme: all.scheme ?? 'arabicPeriod', ...((all.start ?? 1) !== 1 && { start: all.start! }) }),
  };
  return {
    ...props, ...(margin !== undefined && { indentStart: points(margin) }),
    ...((margin !== undefined || first !== undefined) && { indentFirst: points((all.first ?? 0) - (all.margin ?? 0)) }),
    ...(Object.keys(bullet).length > 0 && { bullet }),
  };
}

export function readParagraph(reader: Reader, { fonts }: StyleContext): PptParagraph {
  const mask = reader.u32(), has = (bit: number): boolean => (mask & bit) !== 0;
  const flags = has(PF.bulletFlags) ? reader.u16() : 0;
  const character = has(PF.bulletChar) ? reader.u16() : undefined, font = has(PF.bulletFont) ? fonts[reader.u16()] : undefined;
  const size = has(PF.bulletSize) ? reader.i16() : undefined, color = has(PF.bulletColor) ? readIndexedColor(reader.u32()) : undefined;
  const align = has(PF.align) ? ALIGNMENTS[reader.u16()] : undefined;
  const line = has(PF.lineSpacing) ? reader.i16() : undefined, before = has(PF.spaceBefore) ? reader.i16() : undefined, after = has(PF.spaceAfter) ? reader.i16() : undefined;
  const margin = has(PF.leftMargin) ? reader.i16() : undefined, first = has(PF.indent) ? reader.i16() : undefined;
  const defaultTabSize = has(PF.defaultTabSize) ? reader.i16() : undefined, tabs = has(PF.tabStops) ? readTabs(reader) : undefined;
  const fontAlign = has(PF.fontAlign) ? FONT_ALIGNS[reader.u16()] : undefined, wrap = has(PF.wrapFlags) ? reader.u16() : 0;
  const direction = has(PF.direction) ? reader.u16() : undefined;
  const bullet: Bullet = {
    ...(character !== undefined && character > 0 && { text: String.fromCharCode(character) }),
    ...part('font', has(PF.bulletHasFont) ? (flags & PF.bulletHasFont) !== 0 : undefined, font, ''),
    ...part('color', has(PF.bulletHasColor) ? (flags & PF.bulletHasColor) !== 0 : undefined, color, 'text'),
    ...part('size', has(PF.bulletHasSize) ? (flags & PF.bulletHasSize) !== 0 : undefined, size === undefined ? undefined : bulletSize(size), { relative: 1 }),
  };
  return {
    ...(margin !== undefined && { margin }), ...(first !== undefined && { first }), ...(has(PF.hasBullet) && { marked: (flags & PF.hasBullet) !== 0 }),
    props: {
      ...(align && { align }), ...(line !== undefined && { lineSpacing: lineSpacing(line) }),
      ...(before !== undefined && { spaceBefore: spacing(before) }), ...(after !== undefined && { spaceAfter: spacing(after) }),
      ...(defaultTabSize !== undefined && defaultTabSize > 0 && { defaultTabSize: points(defaultTabSize) }), ...(tabs && { tabs }),
      ...(fontAlign && { verticalAlign: fontAlign }), ...(has(PF.charWrap) && { eastAsianLineBreak: (wrap & 1) !== 0 }), ...(has(PF.wordWrap) && { wordWrap: (wrap & 2) !== 0 }),
      ...(has(PF.overflow) && { hangingPunctuation: (wrap & 4) !== 0 }), ...(direction !== undefined && { rtl: direction === 1 }),
      ...(Object.keys(bullet).length > 0 && { bullet }),
    },
  };
}

// A bullet's font, color and size count if a flag says so. If it says no, they are the text's; without the flag, they
// are only what would count.
function part<K extends 'font' | 'color' | 'size'>(name: K, on: boolean | undefined, value: Bullet[K], text: Bullet[K]): Bullet {
  if (on === false) return { [name]: text };
  return value === undefined ? {} : { [name]: value };
}

const bulletSize = (size: number): Bullet['size'] => (size < 0 ? { points: -size } : { relative: size / 100 });
const lineSpacing = (value: number): LineSpacing => (value < 0 ? { exactly: points(-value) } : { multiple: value / 100 });
const spacing = (value: number): Spacing => (value <= 0 ? points(-value) || 0 : { lines: value / 100 });

export const readTabs = (reader: Reader): TabStop[] =>
  reader.list(reader.u16(), 4, () => ({ at: reader.i16() / UNITS, align: TAB_ALIGNS[reader.u16()] ?? 'start' })).filter(({ at }) => at > 0);

const NO_PICTURE = 0xffff;

export function readParagraph9(reader: Reader, context: StyleContext): PptParagraph {
  const mask = reader.u32();
  const picture = mask & PF.bulletPicture ? reader.u16() : undefined, numbered = mask & PF.bulletHasScheme ? reader.u16() !== 0 : undefined;
  const scheme = mask & PF.bulletScheme ? NUMBERINGS[reader.u16()] ?? 'arabicPeriod' : undefined, start = mask & PF.bulletScheme ? reader.i16() : undefined;
  return {
    props: {}, ...(picture !== undefined && { picture: picture === NO_PICTURE ? '' : context.bullet(picture) ?? '' }), ...(numbered !== undefined && { numbered }),
    ...(scheme && { scheme }), ...(start !== undefined && { start }),
  };
}

// ---- language ----

export function readSpecialInfo(reader: Reader): CharacterProps {
  const mask = reader.u32();
  if (mask & 1) reader.skip(2);
  const language = mask & 2 ? languageOf(reader.u16()) : undefined, other = mask & 4 ? languageOf(reader.u16()) : undefined;
  if (mask & 0x40) reader.skip(2);
  if (mask & 0x20) reader.skip(4);
  if (mask & 0x200) reader.skip(Math.min(reader.u32(), 0xffff) * 4);
  return { ...(language && { language }), ...(other && { languageEastAsian: other }) };
}

const NO_PROOFING = 0x400;
const languageOf = (id: number): string | undefined => (id === 0 || id === NO_PROOFING ? undefined : languageTag(id));

// ---- combining ----

// The formatting that comes about when some is laid over other: the parts of fonts and bullets count one by one.
export function overCharacter(under: CharacterProps, over: CharacterProps): CharacterProps {
  return { ...under, ...over, ...(under.font && over.font && { font: { ...under.font, ...over.font } }) };
}
export function overParagraph(under: ParagraphProps, over: ParagraphProps): ParagraphProps {
  // Another kind of bullet has nothing of what the old one showed.
  const { text: _, picture: __, scheme: ___, start: ____, ...look } = under.bullet ?? {}, below = over.bullet?.type !== undefined && over.bullet.type !== under.bullet?.type ? look : under.bullet;
  return { ...under, ...over, ...(below && over.bullet && { bullet: { ...below, ...over.bullet } }) };
}
export function overLevel(under: TextLevel | undefined, over: TextLevel | undefined): TextLevel {
  const paragraph = overParagraph(under?.paragraph ?? {}, over?.paragraph ?? {}), character = overCharacter(under?.character ?? {}, over?.character ?? {});
  return { ...(Object.keys(paragraph).length > 0 && { paragraph }), ...(Object.keys(character).length > 0 && { character }) };
}

export const overPpt = (under: PptParagraph, over: PptParagraph): PptParagraph => ({ ...under, ...over, props: overParagraph(under.props, over.props) });
export const overPptLevel = (under: PptLevel, over: PptLevel | undefined): PptLevel =>
  (over ? { paragraph: overPpt(under.paragraph, over.paragraph), character: overCharacter(under.character, over.character) } : under);
