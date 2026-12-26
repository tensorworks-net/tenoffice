// Character properties ([MS-DOC] 2.6.1).
import { equal } from '../../core/equal.ts';
import { languageId, languageTag } from '../../core/text/languages.ts';
import type { CharacterProps, EastAsianLayout, FontNames, UnderlineStyle } from '../../core/text/properties.ts';
import type { Bytes } from './bytes.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { extra } from './extra.ts';
import {
  applyPrls, changesOf, choice, codecs, flag, measure, oneOf, property, reset, u16, u32, without, writePrl, writeProps, type Codec, type Codecs,
  type Mutable, type Prl,
} from './sprm.ts';
import {
  paletteColor, readBorder, readBorder80, readChange, readColor, readDate, readShading, readShading80, revision, toPalette, writeBorder, writeBorder80,
  writeChange, writeColor, writeDate, writeShading, writeShading80,
} from './values.ts';

// What the file says about characters: properties of the model, and what a character that is not one stands for.
export interface RawCharacter extends CharacterProps {
  readonly special?: boolean;              // it is not text: a picture, a note's number, a field's border
  readonly data?: number;                  // where in the Data stream its picture or its form field is, or the number of its object
  readonly isForm?: boolean;               // `data` is a form field's
  readonly isObject?: boolean;             // `data` is an OLE object's
  readonly symbol?: { readonly font: number; readonly text: string };
  readonly fontNumber?: number;            // of the Latin font: two may have the same name
  readonly clears?: number;                // which sides a line break goes past
  readonly bullet?: number;                // on the mark of a list level: which picture bullet
  readonly bulletFlags?: number;
  readonly insertedBy?: number;            // authors
  readonly deletedBy?: number;
  readonly insertedAt?: number;            // dates
  readonly deletedAt?: number;
  readonly isInserted?: boolean;
  readonly isDeleted?: boolean;
  readonly opposite?: readonly Toggle[];   // on if the style has it off, and off if it has it on
}

// ---- switches ----

// These can be on, off, as the style has it, or the other way around.
type Toggle = 'bold' | 'italic' | 'boldComplex' | 'italicComplex' | 'shadow' | 'emboss' | 'engrave' | 'hidden' | 'strike' | 'strong' | 'outline' | 'small' | 'all';
const AS_STYLE = 0x80, OPPOSITE = 0x81;

// How a switch is in the properties, where two may share one of them, of which `strong` wins if both are on.
const SWITCHES: Readonly<Record<Toggle, { readonly key: keyof CharacterProps; readonly on: unknown; readonly off: unknown; readonly strong?: unknown }>> = {
  ...(Object.fromEntries((['bold', 'italic', 'boldComplex', 'italicComplex', 'shadow', 'emboss', 'engrave', 'hidden'] as const)
    .map((key) => [key, { key, on: true, off: false }])) as Record<'bold' | 'italic' | 'boldComplex' | 'italicComplex' | 'shadow' | 'emboss' | 'engrave' | 'hidden', { key: keyof CharacterProps; on: true; off: false }>),
  strike: { key: 'strike', on: 'single', off: 'none', strong: 'double' },
  strong: { key: 'strike', on: 'double', off: 'none' },
  small: { key: 'caps', on: 'small', off: 'none', strong: 'all' },
  all: { key: 'caps', on: 'all', off: 'none' },
  outline: { key: 'outline', on: true, off: { fill: { type: 'none' } } },
};

// By the code of a switch the other one of its pair.
const PAIRED: readonly (readonly [code: number, other: Toggle])[] = [[0x0837, 'strong'], [0x083a, 'all'], [0x083b, 'small'], [0x2a53, 'strike']];

function turn(props: Mutable<CharacterProps>, toggle: Toggle, isOn: boolean): void {
  const { key, on, off, strong } = SWITCHES[toggle], now = props[key];
  // Off takes away only what is the same switch's.
  if (isOn ? now === undefined || now !== strong : now === undefined || now === on) (props as Record<string, unknown>)[key] = isOn ? on : off;
}

const toggle = (name: Toggle): Codec<RawCharacter> => ({
  read(value, props) {
    const bits = value.u8(), { key, on } = SWITCHES[name];
    props.opposite = props.opposite?.filter((other) => other !== name) ?? [];
    if (bits === OPPOSITE) props.opposite = [...props.opposite, name];
    else if (bits !== AS_STYLE) turn(props, name, bits !== 0);
    else if (props[key] === on) delete props[key];
  },
  write(props) {
    const { key, on, off } = SWITCHES[name], value = props[key];
    return value === on ? [1] : equal(value, off) ? [0] : undefined;
  },
});

// ---- the values of some ----

const UNDERLINES = choice<UnderlineStyle>({
  0: 'none', 1: 'single', 2: 'words', 3: 'double', 4: 'dotted', 6: 'thick', 7: 'dash', 9: 'dotDash', 10: 'dotDotDash', 11: 'wave', 20: 'dottedHeavy',
  23: 'dashedHeavy', 25: 'dashDotHeavy', 26: 'dashDotDotHeavy', 27: 'wavyHeavy', 39: 'dashLong', 43: 'wavyDouble', 55: 'dashLongHeavy',
});
const EFFECTS = choice<string>({ 0: 'none', 1: 'lights', 2: 'blinkBackground', 3: 'sparkle', 4: 'antsBlack', 5: 'antsRed', 6: 'shimmer' });

const font = (...slots: readonly Exclude<keyof FontNames, 'looks'>[]): Codec<RawCharacter> => ({
  read(value, props, context) {
    const number = value.u16(), name = context.fonts[number];
    if (name) props.font = { ...props.font, ...Object.fromEntries(slots.map((slot) => [slot, name])) };
    if (slots.includes('latin')) props.fontNumber = number;
  },
  write(props, context) {
    const name = props.font?.[slots[0]!];
    return name === undefined ? undefined : u16(context.font(name));
  },
});

type LanguageKey = 'language' | 'languageEastAsian' | 'languageComplex';
const NO_PROOFING = 0x400;
const language = (key: LanguageKey): Codec<RawCharacter> => property<RawCharacter, LanguageKey>(key, (value) => languageTag(value.u16()), (tag) => {
  const id = languageId(tag);
  return id === undefined ? undefined : u16(id);
});
// Before there was a property for text not to be checked, it had no language.
const oldLanguage = (key: LanguageKey): Codec<RawCharacter> => ({
  read(value, props) {
    const id = value.u16(), tag = languageTag(id);
    if (id === NO_PROOFING) props.noProof = true;
    else if (tag) props[key] = tag;
  },
  write: (props) => (props.noProof ? u16(NO_PROOFING) : props[key] === undefined ? undefined : u16(languageId(props[key]) ?? NO_PROOFING)),
});

const HINTS = ['eastAsian', 'complex'] as const;

const BRACKETS = ['none', 'round', 'square', 'angle', 'curly'] as const;
const eastAsianLayout: Codec<RawCharacter> = property('eastAsianLayout', (value): EastAsianLayout => {
  const bits = value.u16(), id = value.i32();
  return {
    id: String(id),
    ...((bits & 2) !== 0 && { combine: BRACKETS[(bits >> 8) & 7] ?? 'none' }),
    ...((bits & 1) !== 0 && { upright: true }),
    ...((bits & 0x1000) !== 0 && { compress: true }),
  };
}, ({ id, combine, upright, compress }) => [
  ...u16((upright ? 1 : 0) | (combine ? 2 | (BRACKETS.indexOf(combine) << 8) : 0) | (compress ? 0x1000 : 0)), ...u32(Number(id) || 0),
]);

const number = <K extends 'data' | 'clears' | 'bullet' | 'bulletFlags' | 'insertedBy' | 'deletedBy' | 'insertedAt' | 'deletedAt'>(key: K, size: 1 | 2 | 4): Codec<RawCharacter> =>
  property<RawCharacter, K>(key, (value) => (size === 1 ? value.u8() : size === 2 ? value.i16() : value.u32()) as RawCharacter[K],
    (value) => u32(value as number).slice(0, size));

// Another style, or none, takes away all formatting that came before it, but for these.
const LASTING: ReadonlySet<string> = new Set<keyof RawCharacter>([
  'special', 'data', 'isForm', 'isObject', 'symbol', 'isInserted', 'insertedBy', 'insertedAt', 'isDeleted', 'deletedBy', 'deletedAt', 'rtl', 'complex',
  'hiddenOnWeb', 'highlight',
]);
const PLAIN = 0x2a33;
const SIZES = [0, 3276] as const; // in halves of a point

// Old ones are written as well where Word does so, for applications that know nothing newer.
export const CHARACTER: Codecs<RawCharacter> = codecs<RawCharacter>(
  [PLAIN, { read: (_, props) => reset(props, LASTING) }],
  [0x4a30, {
    read(value, props, context) {
      const id = context.styles[value.u16()];
      reset(props, LASTING);
      if (id !== undefined) props.style = id;
    },
    write({ style }, context) {
      const istd = style === undefined ? undefined : context.style(style, 'character');
      return istd === undefined ? undefined : u16(istd);
    },
  }],
  [0x0800, flag('isDeleted')],
  [0x0801, flag('isInserted')],
  [0x4804, number('insertedBy', 2)],
  [0x6805, number('insertedAt', 4)],
  [0x4863, number('deletedBy', 2)],
  [0x6864, number('deletedAt', 4)],
  [0x0802, { read: () => {}, write: ({ isForm }) => (isForm ? [0x81] : undefined) }], // hidden with the code of its field: Word 2021 finds no name and no value otherwise
  [0x6a03, number('data', 4)],
  [0x0806, flag('isForm')],
  [0x080a, flag('isObject')],
  [0x0856, { read: () => {}, write: ({ isObject }) => (isObject ? [1] : undefined) }], // always beside the one before
  [0x6a09, property('symbol', (value) => ({ font: value.u16(), text: String.fromCharCode(value.u16()) }), ({ font, text }) => [...u16(font), ...u16(text.charCodeAt(0))])],
  [0x2a0c, property('highlight', (value) => paletteColor(value.u8()), (color, context) => [toPalette(color, context)])],
  [0x0811, flag('hiddenOnWeb')],
  [0x0818, flag('runIn')],
  [0x2a34, oneOf('emphasis', choice<string>({ 0: 'none', 1: 'dot', 2: 'comma', 3: 'circle', 4: 'underDot' }))],
  [0x0835, toggle('bold')],
  [0x0836, toggle('italic')],
  [0x0837, toggle('strike')],
  [0x0838, toggle('outline')],
  [0x0839, toggle('shadow')],
  [0x083a, toggle('small')],
  [0x083b, toggle('all')],
  [0x083c, toggle('hidden')],
  [0x2a3e, oneOf('underline', UNDERLINES)],
  [0x8840, measure('spacing')],
  [0x2a42, property('color', (value) => paletteColor(value.u8()), (color, context) => [toPalette(color, context)])],
  [0x6870, property('color', readColor, writeColor)],
  [0x4a43, measure('size', 2, SIZES)],
  [0x4845, measure('raise', 2, [-3168, 3168])],
  [0x2a48, oneOf('script', choice({ 0: 'normal', 1: 'super', 2: 'sub' }))],
  [0x484b, measure('kerning', 2, SIZES)],
  [0x4a4f, font('latin')],
  [0x4a50, font('eastAsian')],
  [0x4a51, font('other')],
  [0x4a5e, font('complex')],
  [0x286f, {
    read(value, props) {
      const hint = HINTS[value.u8() - 1];
      if (hint) props.font = { ...props.font, hint };
    },
    write: ({ font }) => (font?.hint ? [HINTS.indexOf(font.hint) + 1] : undefined),
  }],
  [0x4852, property('scale', (value) => value.u16() / 100, (scale) => (scale > 0 ? u16(Math.max(1, Math.min(600, Math.round(scale * 100)))) : undefined))],
  [0x2a53, toggle('strong')],
  [0x0854, toggle('engrave')],
  [0x0858, toggle('emboss')],
  [0x0855, flag('special')],
  [0x2859, extra('w:effect', (value) => EFFECTS.read(value.u8()), (word) => [EFFECTS.write(word) ?? 0])],
  [0x085a, flag('rtl')],
  [0x085c, toggle('boldComplex')],
  [0x085d, toggle('italicComplex')],
  [0x4a61, measure('sizeComplex', 2, SIZES)],
  [0x6865, property('border', readBorder80, writeBorder80)],
  [0xca72, property('border', readBorder, writeBorder)],
  [0x4866, property('shading', readShading80, writeShading80)],
  [0xca71, property('shading', readShading, writeShading)],
  [0x0868, flag('snapToGrid')],
  [0x486d, oldLanguage('language')],
  [0x486e, oldLanguage('languageEastAsian')],
  [0x4873, language('language')],
  [0x4874, language('languageEastAsian')],
  [0x485f, language('languageComplex')],
  [0x0875, flag('noProof')],
  [0xca76, property('fitText', (value) => ({ width: value.i32() / 20, id: String(value.i32()) }), ({ width, id }) => [...u32(Math.round(width * 20)), ...u32(Number(id) || 0)])],
  [0x6877, property('underlineColor', readColor, writeColor)],
  [0xca78, eastAsianLayout],
  [0x2879, number('clears', 1)],
  [0x0882, flag('complex')],
  [0x6887, number('bullet', 4)],
  [0x4888, number('bulletFlags', 2)],
);

// ---- all of them together ----

const WALL = 0x2a83, CHANGE_90 = 0xca57, CHANGE = 0xca89;

// Whether something is on in the styles of the text, of which the character style is among its own formatting.
export type StyleSwitch = (character: string | undefined, key: keyof CharacterProps, on: unknown) => boolean;

export function readCharacter(prls: readonly Prl[], context: ReadContext, style: StyleSwitch): RawCharacter {
  const { before, change } = changesOf(prls, WALL, [CHANGE_90, CHANGE]);
  const { opposite, isInserted, insertedBy, insertedAt, isDeleted, deletedBy, deletedAt, ...props } = apply(prls, context, style);
  const formatChange = change && readChange(change, context);
  return {
    ...props,
    ...(isInserted && { inserted: revision(context.authors[insertedBy ?? 0], readDate(insertedAt ?? 0)) }),
    ...(isDeleted && { deleted: revision(context.authors[deletedBy ?? insertedBy ?? 0], readDate(deletedAt ?? 0)) }),
    ...(formatChange && { formatChange: { ...formatChange, before: characterProps(apply(before, context, style)) } }),
  };
}

function apply(prls: readonly Prl[], context: ReadContext, style: StyleSwitch): Mutable<RawCharacter> {
  const props: Mutable<RawCharacter> = {};
  applyPrls(prls, CHARACTER, props, context);
  for (const toggle of props.opposite ?? []) {
    const { key, on } = SWITCHES[toggle];
    turn(props, toggle, !style(props.style, key, on));
  }
  return props;
}

// Only what belongs to the model.
export function characterProps(raw: RawCharacter): CharacterProps {
  return without(raw, RAW_ONLY);
}
const RAW_ONLY = [
  'special', 'data', 'isForm', 'isObject', 'symbol', 'clears', 'bullet', 'bulletFlags', 'insertedBy', 'deletedBy', 'insertedAt', 'deletedAt', 'isInserted',
  'isDeleted', 'opposite', 'fontNumber',
] as const;

export function writeCharacter(to: Bytes, props: RawCharacter, context: WriteContext): void {
  // The format knows nothing of text that was moved: Word too writes it as deleted there and inserted here.
  const { formatChange, movedFrom, movedTo, inserted = movedTo, deleted = movedFrom, ...now } = props;
  if (formatChange) {
    // What it was, a wall, and what it is.
    writeProps(to, formatChange.before, CHARACTER, context);
    writePrl(to, WALL, [1]);
    if (Object.keys(formatChange.before).some((key) => !(Object.hasOwn(now, key)))) writePrl(to, PLAIN, [0]);
  }
  // Of two that share a property, the one that is not meant is switched off, for the style may have it, and this first: to
  // some programs they are one thing with one value.
  for (const [code, other] of PAIRED) if (props[SWITCHES[other].key] === SWITCHES[other].on) writePrl(to, code, [0]);
  writeProps(to, {
    ...now,
    ...(inserted && { isInserted: true, insertedBy: context.author(inserted.author), insertedAt: writeDate(inserted.date) }),
    ...(deleted && { isDeleted: true, deletedBy: context.author(deleted.author), deletedAt: writeDate(deleted.date) }),
  }, CHARACTER, context);
  if (formatChange) writePrl(to, CHANGE, writeChange(formatChange, context));
}
