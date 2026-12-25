// The text of PowerPoint 95 in the records of PowerPoint 97. Each piece says all of its formatting; the number behind
// a color or a paragraph's settings means the same in both versions.
import { bytes, concat, utf16, writeContainer, writeRecord } from '../../../core/ole/records.ts';
import { decodeBytes, SYMBOL } from '../../../core/image/charsets.ts';
import { T } from '../names.ts';
import { differing, writeCharacterFields, writeParagraphFields, type Fields } from '../write-style.ts';
import { writeRuler } from '../write-text.ts';
import { allInside, i16, i32, inside, O, u16, u8, type OldRecord } from './records.ts';

export interface OldFont { readonly name: string; readonly charset: number }

export interface OldTexts {
  readonly fonts: readonly OldFont[];
  readonly fields: readonly number[];                          // what a mark in the text stands for
  readonly rulers: readonly (readonly Fields[])[];             // by number: the levels
  readonly styles: readonly (Style | undefined)[];             // by kind of text
}

interface Level { readonly paragraph: Fields; readonly character: Fields }
interface Style { readonly ruler: number; readonly levels: readonly Level[] }

const LEVELS = 5, FACE = 32, NAME_AT = 28, CHARSET_AT = 23;

// ---- what the document has for all texts ----

export function readTexts(environment: OldRecord | undefined): OldTexts {
  const fonts = (inside(environment, O.FontCollection)?.children ?? []).flatMap((entry) => {
    const font = inside(entry, O.Font);
    if (!font) return [];
    const charset = u8(font, CHARSET_AT), face = font.data.subarray(NAME_AT, NAME_AT + FACE), end = face.indexOf(0);
    return [{ charset, name: decodeBytes(end < 0 ? face : face.subarray(0, end), charset === SYMBOL ? 0 : charset).text }];
  });
  const rulers = (inside(environment, O.Rulers)?.children ?? []).flatMap((entry) => {
    const ruler = inside(entry, O.RulerAtom), tabs = inside(entry, O.Tabs);
    if (!ruler) return [];
    const stops = Array.from({ length: tabs ? Math.floor(tabs.data.length / 8) : 0 }, (_, i) => [i32(tabs!, i * 8), Math.max(0, i32(tabs!, i * 8 + 4) - TAB_KINDS)]);
    return [Array.from({ length: LEVELS }, (_, level): Fields => ({
      leftMargin: i32(ruler, level * 8), indent: i32(ruler, level * 8 + 4), defaultTabSize: i32(ruler, 44) || 576, tabStops: [stops.length, ...stops.flat()],
    }))];
  });
  const fields = (inside(environment, O.Fields)?.children ?? []).filter(({ type }) => type === O.FieldAtom).map((field) => u16(field, 0));
  return { fonts, rulers, fields, styles: allInside(inside(environment, O.Styles), O.Style).map((style) => readStyle(style, fonts)) };
}
const TAB_KINDS = 3;                       // left, center, right and decimal are 3 to 6

export const writeFonts = ({ fonts }: OldTexts): Uint8Array => writeContainer(T.FontCollection, fonts.map(({ name, charset }, instance) => {
  const face = new Uint8Array(FACE * 2);
  face.set(utf16(name.slice(0, FACE - 1)));
  return writeRecord(T.FontEntity, concat([face, bytes('u1', charset, 0, 4, 0)]), { instance });
}));

// ---- formatting ----

const BULLET = 1, HAS = { bullet: 1, font: 4, color: 0x10, size: 0x40 } as const;
const STYLE = { bold: 1, italic: 2, underline: 4, shadow: 0x10, emboss: 0x200 } as const, NO_FONT = 0xffff;

// Per cent of a line, or points if it is negative. Later those are master units.
const spacing = (value: number): number => (value < 0 ? Math.max(-13824, value * 8) : Math.min(13824, value));

function paragraphFields(run: OldRecord, fonts: readonly OldFont[]): Fields {
  const flags = u8(run, 0), code = u16(run, 6), font = u16(run, 8), hasFont = (flags & HAS.font) !== 0 && font !== NO_FONT, charset = hasFont ? fonts[font]?.charset ?? 0 : 0;
  const bullet = decodeBytes(Uint8Array.of(code & 255), charset === SYMBOL ? SYMBOL : charset).text.charCodeAt(0);
  return {
    hasBullet: flags & HAS.bullet ? BULLET : 0, bulletHasFont: Number(hasFont), bulletHasColor: flags & HAS.color ? 1 : 0, bulletHasSize: flags & HAS.size ? 1 : 0,
    ...(code && { bulletChar: bullet }), ...(hasFont && { bulletFont: font }), ...(flags & HAS.size && { bulletSize: Math.min(400, Math.max(25, u16(run, 12))) }), ...(flags & HAS.color && { bulletColor: i32(run, 2) >>> 0 }),
    align: Math.min(3, u8(run, 28)), lineSpacing: spacing(i32(run, 32)), spaceBefore: spacing(i32(run, 36)), spaceAfter: spacing(i32(run, 40)),
  };
}

function characterFields(run: OldRecord): Fields {
  const style = u16(run, 8), font = u16(run, 0);
  return {
    ...Object.fromEntries(Object.entries(STYLE).map(([name, bit]) => [name, style & bit ? 1 : 0])),
    ...(font !== NO_FONT && { font }), size: Math.min(4000, Math.max(1, u16(run, 4))), color: i32(run, 10) >>> 0, position: Math.min(100, Math.max(-100, i16(run, 16))),
  };
}

// ---- styles ----

const CHARACTER = 24, PARAGRAPH = 52, HEAD = 16, IN_STYLE = 6;

const slice = (record: OldRecord, at: number, length: number): OldRecord => {
  const data = record.data.subarray(at, at + length);
  return { ...record, data, view: new DataView(data.buffer, data.byteOffset, data.length) };
};

function readStyle(style: OldRecord, fonts: readonly OldFont[]): Style | undefined {
  if (style.data.length < HEAD + IN_STYLE * (CHARACTER + PARAGRAPH) || i32(style, 0) < 0) return undefined;
  return { ruler: i32(style, 0), levels: Array.from({ length: LEVELS }, (_, level) => ({
    paragraph: paragraphFields(slice(style, HEAD + IN_STYLE * CHARACTER + level * PARAGRAPH, PARAGRAPH), fonts), character: characterFields(slice(style, HEAD + level * CHARACTER, CHARACTER)),
  })) };
}

// The styles of the levels for one kind of text (TextMasterStyleAtom), if the document has them.
export function writeStyle(kind: number, { styles, rulers }: OldTexts): Uint8Array | undefined {
  const style = styles[kind], ruler = style && rulers[style.ruler];
  return style && writeRecord(T.TextMasterStyle, [bytes('u2', LEVELS), ...style.levels.map(({ paragraph, character }, level) => concat([
    ...(kind >= FROM_HERE_NUMBERED ? [bytes('u2', level)] : []), writeParagraphFields({ ...paragraph, ...ruler?.[level] }), writeCharacterFields(character),
  ]))], { instance: kind });
}
const FROM_HERE_NUMBERED = 5;

// Each text says all of its looks. What its style says as well is left to that, so that it changes with it.
const besides = (fields: Fields, style: Fields | undefined): Fields => (style ? differing(fields, style) : fields);

// ---- texts ----

// What a mark means: the date in one of 13 formats, or what the master's place for it has.
const MARKS: Readonly<Record<number, number>> = { 0: T.GenericDateMark, 14: T.HeaderMark, 15: T.FooterMark, 16: T.SlideNumberMark }, NO_MARK = -1;
const RUN_CHARACTERS = 47, RUN_PARAGRAPHS = 48, RUN_FIELDS = 49, CHARACTERS = 53, RUN_HEAD = 20;

interface Run { readonly length: number; readonly record: OldRecord }

function readRuns(holder: OldRecord | undefined, instance: number, type: number): Run[] {
  const data = inside(holder?.children.find((one) => one.type === O.Runs && one.instance === instance), O.RunData), runs: Run[] = [];
  for (let at = 0; data && at + RUN_HEAD <= data.data.length;) {
    const size = i32(data, at + 12), record = slice(data, at + RUN_HEAD, Math.max(0, size));
    if (i32(data, at + 4) !== type || size < 0) break;
    runs.push({ length: Math.max(0, i32(data, at)), record });
    at += RUN_HEAD + size;
  }
  return runs;
}

export interface OldText {
  readonly records: readonly Uint8Array[];
  readonly isEmpty: boolean;
  readonly wraps: boolean;
  readonly grows: boolean;                 // the shape with its text
  readonly anchor: number;                 // top, middle or bottom
}

export function convertText(text: OldRecord, texts: OldTexts): OldText | undefined {
  const master = text.children.find((one) => inside(one, O.TextAtom)), atom = inside(master, O.TextAtom), holder = master?.children.find((one) => one.children.some(({ type }) => type === O.Runs));
  if (!atom || !holder) return undefined;
  const raw = holder.children.find(({ type, instance }) => type === O.RunData && instance === CHARACTERS)?.data ?? new Uint8Array();
  const characterRuns = readRuns(holder, RUN_CHARACTERS, O.CharacterRun), paragraphRuns = readRuns(holder, RUN_PARAGRAPHS, O.ParagraphRun), fieldRuns = readRuns(holder, RUN_FIELDS, O.FieldRun);

  // Characters of two bytes become one, so all lengths are counted anew.
  let characters = '';
  const lengths = new Array<number>(raw.length + 1).fill(0);   // of the text up to a byte
  let at = 0;
  for (const { length, record } of [...characterRuns, { length: raw.length, record: characterRuns.at(-1)?.record }]) { // the last for what none is of
    const charset = record ? texts.fonts[u16(record, 0)]?.charset ?? 0 : 0, piece = raw.subarray(at, at + length), { text: decoded, from } = decodeBytes(piece, charset);
    for (let i = 0, unit = 0; i < piece.length; i++) {
      while (unit < decoded.length && from[unit]! < i) unit++;
      lengths[at + i] = characters.length + unit;
    }
    characters += decoded;
    at = Math.min(raw.length, at + length);
  }
  lengths[raw.length] = characters.length;
  const spans = <R>(runs: readonly Run[], make: (record: OldRecord) => R): { readonly length: number; readonly at: number; readonly made: R }[] => {
    let byte = 0;
    return runs.map(({ length, record }) => {
      const from = lengths[Math.min(byte, raw.length)]!, to = lengths[Math.min(byte + length, raw.length)]!;
      byte += length;
      return { length: to - from, at: from, made: make(record) };
    });
  };
  const written = (parts: readonly { readonly length: number; readonly made: Uint8Array }[]): Uint8Array => {
    const kept = parts.filter(({ length }) => length > 0), rest = characters.length - kept.reduce((sum, { length }) => sum + length, 0);
    return concat(kept.flatMap(({ length, made }, i) => [bytes('u4', length + (i === kept.length - 1 ? rest + 1 : 0)), made]));
  };

  const kind = i32(atom, 0), style = texts.styles[kind], alone = inside(holder, O.CharacterRun), aloneParagraph = inside(holder, O.ParagraphRun), rulerNumber = i32(inside(master, O.RulerNumber) ?? atom, 0);
  const levelOf = (record: OldRecord | undefined): number => (record ? Math.min(LEVELS - 1, u8(record, 24)) : 0);
  const paragraph = (record: OldRecord): Uint8Array => concat([bytes('u2', levelOf(record)), writeParagraphFields(besides(paragraphFields(record, texts.fonts), style?.levels[levelOf(record)]?.paragraph))]);
  const character = (record: OldRecord, level: number): Uint8Array => writeCharacterFields(besides(characterFields(record), style?.levels[level]?.character));
  const paragraphSpans = spans(paragraphRuns, (record) => record), ends = paragraphSpans.map(({ at: from, length }) => from + length);
  // One look may go through paragraphs of several levels, whose styles differ.
  const characterSpans = spans(characterRuns, (record) => record).flatMap(({ at: from, length, made }) => {
    const cuts = [from, ...ends.filter((end) => end > from && end < from + length), from + length];
    return cuts.slice(1).map((to, i) => ({ length: to - cuts[i]!, made: character(made, levelOf(paragraphSpans[ends.findIndex((end) => end > cuts[i]!)]?.made)) }));
  });
  const paragraphs = characters ? written(paragraphSpans.map(({ length, made }) => ({ length, made: paragraph(made) }))) : aloneParagraph && concat([bytes('u4', 1), paragraph(aloneParagraph)]);
  const runs = characters ? written(characterSpans) : alone && concat([bytes('u4', 1), character(alone, levelOf(aloneParagraph))]);
  const marks = spans(fieldRuns, (record) => (i32(record, 0) === NO_MARK ? undefined : texts.fields[i32(record, 0)])).flatMap(({ at: place, made }) => {
    if (made === undefined) return [];
    const type = MARKS[made];
    return type ? [writeRecord(type, bytes('u4', place))] : made <= 13 ? [writeRecord(T.DateTimeMark, bytes('u4 u1 u1 u2', place, made - 1, 0, 0))] : [];
  });
  const ruler = style?.ruler === rulerNumber ? undefined : texts.rulers[rulerNumber], indents = ruler && writeRuler(ruler), flags = i32(atom, 4);
  return {
    records: [
      writeRecord(T.TextHeader, bytes('u4', kind)), ...(characters ? [writeRecord(T.TextChars, utf16(characters))] : []),
      ...(paragraphs?.length && runs?.length ? [writeRecord(T.StyleTextProp, [paragraphs, runs])] : []), ...marks, ...(indents ? [indents] : []),
    ],
    isEmpty: !characters, wraps: (flags & 4) !== 0, grows: (flags & 1) !== 0, anchor: Math.min(2, (u8(atom, 8) >> 4) & 3),
  };
}
