// Character formatting. RTF gives a run its properties up to twice, for text from left to right and for complex scripts,
// and its font up to four times: \rtlch, \ltrch, \fcs, \loch, \hich and \dbch say which of them the words after it are
// about, and in what script the text itself is. `\dbch\f13` is followed by East Asian text; `\dbch\af13` only names a font
// for it, as Word does before all text.
import { entryOf } from '../../core/entries.ts';
import { languageId, languageTag } from '../../core/text/languages.ts';
import type { BorderLine, CharacterProps, EastAsianLayout, FontNames, Revision, UnderlineStyle } from '../../core/text/properties.ts';
import { readDate, revision, writeDate } from '../doc/values.ts';
import { flag, measure, oneOf, reading, twipsOf, wordsOf, writeProps, type Codec, type Mutable, type ReadWord } from './codec.ts';
import { scriptOfPage } from './charsets.ts';
import type { ReadContext, Slot, WriteContext } from './context.ts';
import { border, shading, tidyLine, tidyShading } from './values.ts';

// What the file has said since \plain. Slot 'ltr' is Latin letters of both kinds.
export interface RawCharacter extends CharacterProps {
  readonly slot?: 'complex' | 'ltr' | 'turned'; // what words are about: see `twice`
  readonly textScript?: Script;
  readonly fontScript?: Script;            // what the next font is for
  readonly fonts?: Readonly<Partial<Record<Slot, number>>>; // their numbers, for by them the text is decoded
  readonly charset?: number;               // \cchs: that of the text itself, whatever the font has
  readonly isInserted?: boolean;
  readonly insertedBy?: number;
  readonly insertedAt?: number;
  readonly isDeleted?: boolean;
  readonly deletedBy?: number;
  readonly deletedAt?: number;
  readonly moved?: 'movedFrom' | 'movedTo';
  readonly movedBy?: number;
  readonly movedAt?: number;
  readonly changedBy?: number;
  readonly changedAt?: number;
  readonly before?: RawCharacter;
}
type Raw = Mutable<RawCharacter>;
type Script = Exclude<Slot, 'complex' | 'symbol'>;

// ---- what comes twice ----

const NO_PROOFING = 0x400;

// Words are about complex scripts after \rtlch\fcs1 and about all others after \ltrch\fcs0, with an a before them or without.
// In text of complex scripts Word has these pairs the other way round, \ltrch\fcs1 or \rtlch\fcs0 ('turned'): there those with an
// a are about the others, and those without about what the text is in.
function twice(word: string, plain: ReadWord<RawCharacter>, complex: ReadWord<RawCharacter>): Codec<RawCharacter> {
  return reading<RawCharacter>({
    [word]: (props, value, context) => {
      if (!props.slot || props.slot === 'ltr') plain(props, value, context);
      if (props.slot !== 'ltr') complex(props, value, context);
    },
    [`a${word}`]: (props, value, context) => (!props.slot || props.slot === 'complex' ? complex : plain)(props, value, context),
  });
}

function setFont(props: Raw, value: number, slots: readonly Slot[], context: ReadContext): void {
  const font = context.font(value), names: Mutable<FontNames> = { ...props.font }, fonts = { ...props.fonts };
  for (const slot of slots) {
    fonts[slot] = value;
    if (font) names[slot] = font.role && slot !== 'latin' ? font.role : font.role ?? font.name;
  }
  props.fonts = fonts;
  delete props.charset;
  if (font) props.font = names;
}

// A font without more said is that of Latin letters, and of a script that it was made for.
function plainFont(props: Raw, value = 0, context: ReadContext): void {
  const font = context.font(value), script = font && scriptOfPage(font.codepage);
  setFont(props, value, script && !props.slot ? ['latin', 'other', script] : ['latin', 'other'], context);
}
const fontOf = (isText: boolean): ReadWord<RawCharacter> => (props, value = 0, context) => {
  const { slot, fontScript } = props;
  if (!fontScript && (slot === 'complex' || slot === (isText ? 'turned' : undefined))) { setFont(props, value, ['complex'], context); return; }
  delete props.fontScript;
  if (isText) props.textScript = fontScript;
  if (fontScript) setFont(props, value, [fontScript], context);
  else plainFont(props, value, context);
};

const nextIs = (script: Script): ReadWord<RawCharacter> => (props) => {
  props.fontScript = script;
  if (props.slot === 'complex') props.slot = 'ltr';
};

const language = (key: 'language' | 'languageEastAsian' | 'languageComplex'): ReadWord<RawCharacter> => (props, value = 0) => {
  if (value === NO_PROOFING) {
    if (key === 'language') props.noProof = true;
    return;
  }
  const tag = languageTag(value);
  if (tag) props[key] = tag;
};

const COMPLEX_LANGUAGES = /^(ar|bn|bo|dv|dz|fa|gu|he|hi|km|kn|ks|ku|lo|ml|mr|my|ne|or|pa|ps|sa|sd|si|sy[cr]|ta|te|th|ug|ur|yi)\b/;

const TWICE: readonly Codec<RawCharacter>[] = [
  reading<RawCharacter>({
    f: fontOf(true),
    af: fontOf(false),
    rtlch: (props) => { props.slot = 'complex'; props.rtl = true; },
    ltrch: (props) => { props.slot = 'ltr'; props.rtl = false; },
    fcs: (props, value) => { props.slot = props.rtl === !value ? 'turned' : value ? 'complex' : 'ltr'; props.complex = !!value; },
    cchs: (props, value) => { props.charset = value; },
    loch: nextIs('latin'), hich: nextIs('other'), dbch: nextIs('eastAsian'),
    langfe: language('languageEastAsian'),
    langnp: language('language'),
    langfenp: language('languageEastAsian'),
  }),
  twice('b', (props, value) => { props.bold = value !== 0; }, (props, value) => { props.boldComplex = value !== 0; }),
  twice('i', (props, value) => { props.italic = value !== 0; }, (props, value) => { props.italicComplex = value !== 0; }),
  twice('fs', (props, value = 24) => { if (value > 0) props.size = value / 2; }, (props, value = 24) => { if (value > 0) props.sizeComplex = value / 2; }),
  twice('lang', language('language'), (props, value, context) => { if (props.slot || COMPLEX_LANGUAGES.test(languageTag(value ?? 0) ?? '')) language('languageComplex')(props, value, context); }),
];

// Of one direction, with `a` before each word where it is not that of the text.
function writeSide(a: '' | 'a', bold: boolean | undefined, italic: boolean | undefined, size: number | undefined, language: string | undefined): string {
  return `${onOff(`${a}b`, bold)}${onOff(`${a}i`, italic)}${size === undefined ? '' : `\\${a}fs${Math.round(size * 2)}`}${languageWord(`${a}lang`, language)}`;
}
function languageWord(word: string, language: string | undefined): string {
  const id = language === undefined ? undefined : languageId(language);
  return id === undefined ? '' : `\\${word}${id}`;
}
const onOff = (word: string, value: boolean | undefined): string => (value === undefined ? '' : `\\${word}${value ? '' : '0'}`);

// The words that say which font which characters are in. The last of them is the one for the text that follows.
export function fontWords(font: FontNames | undefined, context: WriteContext, text: 'latin' | 'eastAsian' | 'complex' = 'latin'): string {
  const { latin, other = latin, eastAsian, symbol } = font ?? {};
  if (symbol !== undefined) return `\\f${context.font(symbol, 'symbol')}`;
  const own = text === 'complex' ? 'af' : 'f';
  if (eastAsian === undefined && other === latin) return latin === undefined ? '' : `\\${own}${context.font(latin, 'latin')}`;
  const words: Partial<Record<'loch' | 'hich' | 'dbch', number>> = {
    ...(latin !== undefined && { loch: context.font(latin, 'latin') }), ...(other !== undefined && { hich: context.font(other, 'other') }),
    ...(eastAsian !== undefined && { dbch: context.font(eastAsian, 'eastAsian') }),
  };
  const last = text === 'eastAsian' ? 'dbch' : 'loch';
  const say = (word: keyof typeof words): string => (words[word] === undefined ? '' : `\\${word}\\${word === last ? own : 'af'}${words[word]}`);
  return (['loch', 'hich', 'dbch'] as const).filter((word) => word !== last).map(say).join('') + say(last);
}

// ---- what comes once ----

const UNDERLINES: Readonly<Record<string, UnderlineStyle>> = {
  ul: 'single', ulw: 'words', uldb: 'double', ulth: 'thick', uld: 'dotted', ulthd: 'dottedHeavy', uldash: 'dash', ulthdash: 'dashedHeavy',
  ulldash: 'dashLong', ulthldash: 'dashLongHeavy', uldashd: 'dotDash', ulthdashd: 'dashDotHeavy', uldashdd: 'dotDotDash', ulthdashdd: 'dashDotDotHeavy',
  ulwave: 'wave', ulhwave: 'wavyHeavy', ululdbwave: 'wavyDouble', ulhair: 'single',
};
const underline: Codec<RawCharacter> = {
  words: {
    ...Object.fromEntries(Object.entries(UNDERLINES).flatMap(([word, style]): [string, ReadWord<RawCharacter>][] => {
      const read: ReadWord<RawCharacter> = (props, value) => { props.underline = value === 0 ? 'none' : style; };
      return [[word, read], [`a${word}`, (props, value, context) => { if (props.slot === 'ltr') read(props, value, context); }]];
    })),
    ulnone: (props) => { props.underline = 'none'; },
  },
  write: ({ underline: style }) => (style === undefined ? '' : `\\${Object.keys(UNDERLINES).find((word) => entryOf(UNDERLINES, word) === style) ?? 'ulnone'}`),
};

const choice = <K extends 'strike' | 'caps'>(key: K, words: Readonly<Record<string, NonNullable<CharacterProps[K]>>>): Codec<RawCharacter> => ({
  words: Object.fromEntries(Object.entries(words).map(([word, on]): [string, ReadWord<RawCharacter>] => [word, (props, value) => {
    if (value !== 0) props[key] = on as Raw[K];
    else if (props[key] === undefined || props[key] === on) props[key] = 'none' as Raw[K];
  }])),
  write: (props) => {
    const now = props[key], word = Object.keys(words).find((name) => entryOf(words, name) === now);
    return now === undefined ? '' : word ? `\\${word}${word === 'striked' ? '1' : ''}` : Object.keys(words).map((name) => `\\${name}0`).join('');
  },
});

const color = (key: 'color' | 'underlineColor' | 'highlight', word: string): Codec<RawCharacter> => ({
  words: { [word]: (props, value = 0, context) => { props[key] = context.color(value); } },
  write: (props, context) => (props[key] ? `\\${word}${context.color(props[key])}` : ''),
});

const HALF_POINTS = 2, SMALL_STEP = 6;
const raise: Codec<RawCharacter> = {
  words: {
    up: (props, value = SMALL_STEP) => { props.raise = value / HALF_POINTS; },
    dn: (props, value = SMALL_STEP) => { props.raise = value ? -value / HALF_POINTS : 0; },
  },
  write: ({ raise: points }) => (points === undefined ? '' : `\\${points < 0 ? 'dn' : 'up'}${Math.round(Math.abs(points) * HALF_POINTS)}`),
};

const script: Codec<RawCharacter> = {
  words: {
    super: (props, value) => { props.script = value === 0 ? 'normal' : 'super'; },
    sub: (props, value) => { props.script = value === 0 ? 'normal' : 'sub'; },
    nosupersub: (props) => { props.script = 'normal'; },
  },
  write: ({ script: now }) => (now === undefined ? '' : now === 'normal' ? '\\nosupersub' : `\\${now}`),
};

const NO_OUTLINE: CharacterProps['outline'] = { fill: { type: 'none' } };
const outline: Codec<RawCharacter> = {
  words: { outl: (props, value) => { props.outline = value === 0 ? NO_OUTLINE : true; } },
  write: ({ outline: now }) => (now === true ? '\\outl' : now?.fill?.type === 'none' ? '\\outl0' : ''),
};

// Two lines in one, and text upright in vertical lines.
const BRACKETS = ['none', 'round', 'square', 'angle', 'curly'] as const;
const layout = (change: (value: number) => EastAsianLayout): ReadWord<RawCharacter> => (props, value = 0) => { props.eastAsianLayout = { ...props.eastAsianLayout, ...change(value) }; };
const eastAsianLayout: Codec<RawCharacter> = {
  words: {
    twoinone: layout((value) => ({ combine: BRACKETS[value] ?? 'none' })),
    horzvert: layout((value) => ({ upright: true, ...(value && { compress: true }) })),
  },
  write: ({ eastAsianLayout: now }) => `${now?.combine ? `\\twoinone${BRACKETS.indexOf(now.combine)}` : ''}${now?.upright ? `\\horzvert${now.compress ? 1 : 0}` : ''}`,
};

const fitText: Codec<RawCharacter> = {
  words: { fittext: (props, value = 0) => { if (value) props.fitText = { width: value / 20 }; } }, // less than 0: as the run before, which settle.ts knows
  write: ({ fitText: now }) => (now ? `\\fittext${twipsOf(now.width)}` : ''),
};

const scale: Codec<RawCharacter> = {
  words: { charscalex: (props, value = 100) => { if (value > 0) props.scale = value / 100; } },
  write: ({ scale: now }) => (now === undefined ? '' : `\\charscalex${Math.round(now * 100)}`),
};

const shades = shading<RawCharacter>('shading', { prefix: 'ch', shade: 'chshdng', fill: 'chcbpat', color: 'chcfpat' }, 'bgdkhoriz');

const tracked = (words: Readonly<Record<string, (props: Raw, value: number | undefined) => void>>): Codec<RawCharacter> => reading<RawCharacter>(words);

const ONCE: readonly Codec<RawCharacter>[] = [
  { words: { cs: (props, value = 0, context) => { props.style = context.style(value, 'character'); } } },
  outline,
  flag('shadow', 'shad'),
  flag('emboss', 'embo'),
  flag('engrave', 'impr'),
  flag('hidden', 'v'),
  flag('hiddenOnWeb', 'webhidden'),
  flag('runIn', 'spv'),
  flag('noProof', 'noproof'),
  choice('strike', { strike: 'single', striked: 'double' }),
  choice('caps', { caps: 'all', scaps: 'small' }),
  underline,
  color('underlineColor', 'ulc'),
  color('color', 'cf'),
  color('highlight', 'highlight'),
  script,
  raise,
  reading<RawCharacter>({ expnd: (props, value = 0) => { props.spacing = value / 4; } }),
  measure('spacing', 'expndtw'),
  measure('kerning', 'kerning', HALF_POINTS),
  scale,
  shades,
  reading<RawCharacter>({ cb: (props, value = 0, context) => { if (!props.shading) props.shading = { fill: context.color(value) }; } }),
  border<RawCharacter>('character', 'border', 'chbrdr'),
  oneOf('emphasis', { accnone: 'none', accdot: 'dot', acccomma: 'comma', acccircle: 'circle', accunderdot: 'underDot' }),
  { ...flag<RawCharacter>('snapToGrid', 'cgrid') },
  eastAsianLayout,
  fitText,
  tracked({
    revised: (props, value) => { props.isInserted = value !== 0; }, revauth: (props, value) => { props.insertedBy = value; }, revdttm: (props, value) => { props.insertedAt = value; },
    deleted: (props, value) => { props.isDeleted = value !== 0; }, revauthdel: (props, value) => { props.deletedBy = value; }, revdttmdel: (props, value) => { props.deletedAt = value; },
    mvf: (props) => { props.moved = 'movedFrom'; }, mvt: (props) => { props.moved = 'movedTo'; }, mvauth: (props, value) => { props.movedBy = value; }, mvdate: (props, value) => { props.movedAt = value; },
    crauth: (props, value) => { props.changedBy = value; }, crdate: (props, value) => { props.changedAt = value; },
  }),
];

export const CHARACTER_WORDS: ReadonlyMap<string, ReadWord<RawCharacter>> = wordsOf([...TWICE, ...ONCE]);

// ---- what comes of it ----

export const revisionOf = (by: number | undefined, at: number | undefined, context: ReadContext): Revision =>
  revision(by === undefined ? undefined : context.author(by), at === undefined ? undefined : readDate(at >>> 0));

// What the file said, in the model's words and with nothing left that says nothing.
export function characterOf(raw: RawCharacter, context: ReadContext): CharacterProps {
  const {
    slot: _slot, textScript: _text, fontScript: _font, fonts: _fonts, charset: _charset, complex, isInserted, insertedBy, insertedAt, isDeleted, deletedBy, deletedAt, moved, movedBy, movedAt, changedBy, changedAt, before,
    font, shading: shade, border: line, eastAsianLayout: layout, style, ...rest
  } = raw;
  const { other, ...fonts } = font ?? {};
  const tidy = tidyShading(shade);
  return {
    ...rest,
    ...(complex !== undefined && { complex: complex && !rest.rtl }), // text from right to left is that anyway
    ...(style !== undefined && { style }),
    ...(font && { font: { ...fonts, ...(other !== undefined && other !== font.latin && { other }) } }),
    ...(tidy && { shading: tidy }),
    ...(line && { border: tidyLine(line) }),
    ...(layout && { eastAsianLayout: layout }),
    ...(isInserted && !moved && { inserted: revisionOf(insertedBy, insertedAt, context) }),
    ...(isDeleted && !moved && { deleted: revisionOf(deletedBy ?? insertedBy, deletedAt ?? insertedAt, context) }),
    ...(moved && { [moved]: revisionOf(movedBy, movedAt, context) }),
    ...(changedBy !== undefined && { formatChange: { ...revisionOf(changedBy, changedAt, context), before: before ? characterOf(before, context) : {} } }),
  };
}

// Words for these are about both directions, unless one was named, or about the letters last named.
const BY_DIRECTION = ['font', 'bold', 'italic', 'size', 'language'] as const satisfies readonly (keyof CharacterProps)[];

// All of it but the fonts of the characters themselves, which depend on what they are: `fontWords`.
export function writeCharacter(props: CharacterProps, context: WriteContext, text?: 'latin' | 'eastAsian'): string {
  const { style, rtl, complex, font, bold, italic, size, language, boldComplex, italicComplex, sizeComplex, languageComplex } = props, isComplex = rtl || complex;
  const number = style === undefined ? undefined : context.style(style), start = number === undefined ? '' : `\\cs${number}`;
  const latin = writeSide(isComplex ? 'a' : '', bold, italic, size, language), family = font?.complex && `\\${isComplex ? '' : 'a'}f${context.font(font.complex, 'complex')}`;
  const other = `${family ?? ''}${writeSide(isComplex ? '' : 'a', boldComplex, italicComplex, sizeComplex, languageComplex)}`;
  const rest = languageWord('langfe', props.languageEastAsian) + writeProps(props as RawCharacter, ONCE, context) + writeTracked(props, context);
  if (isComplex) {
    // Word 2021 takes it for bold, small capitals and more if the words of the direction it is in have an a. Those come last, without.
    const [before, own] = rtl ? ['\\ltrch\\fcs1', '\\rtlch\\fcs0'] : ['\\rtlch\\fcs0', '\\ltrch\\fcs1'], isSymbol = font?.symbol !== undefined;
    return `${start}${before}${latin}${isSymbol ? '' : fontWords(font, context, 'complex')}${own}${other}${rest}${isSymbol ? fontWords(font, context) : ''}`;
  }
  const isBoth = BY_DIRECTION.some((key) => props[key] !== undefined) && font?.symbol === undefined;
  return `${start}${other && `\\rtlch\\fcs1${other}`}${isBoth || other || rtl === false ? '\\ltrch\\fcs0' : ''}${latin}${rest}${fontWords(font, context, text)}`;
}

function writeTracked({ inserted, deleted, movedFrom, movedTo, formatChange }: CharacterProps, context: WriteContext): string {
  const by = (revision: Revision, author: string, date: string): string => `\\${author}${context.author(revision.author)}\\${date}${writeDate(revision.date) | 0}`;
  return `${inserted ? `\\revised${by(inserted, 'revauth', 'revdttm')}` : ''}${deleted ? `\\deleted${by(deleted, 'revauthdel', 'revdttmdel')}` : ''}`
    + `${movedFrom ? `\\mvf${by(movedFrom, 'mvauth', 'mvdate')}` : ''}${movedTo ? `\\mvt${by(movedTo, 'mvauth', 'mvdate')}` : ''}`
    + `${formatChange ? `${by(formatChange, 'crauth', 'crdate')}` : ''}`;
}

export type { BorderLine };
