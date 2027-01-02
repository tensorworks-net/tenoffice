// The text of a shape (MS-PPT 2.9.41–2.9.79): its characters, what formatting so many of them have, marks for fields,
// and links. The records for these follow each other, in the shape itself or, for the outline of a slide, in a list
// of the document that the shape refers to.
import type { TextField } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { Reader } from '../../core/image/reader.ts';
import { append } from '../../core/lists.ts';
import { readUtf16, type OleRecord } from '../../core/ole/records.ts';
import type { CharacterProps, Hyperlink, ParagraphProps } from '../../core/text/properties.ts';
import { embedded, paragraph, richText, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import { decodeText } from '../../core/package/codepage.ts';
import { add } from './merge.ts';
import { points, T } from './names.ts';
import { DEFAULT_SCHEME, type Scheme } from './scheme.ts';
import { guarded, LEVELS } from './styles.ts';
import { shadowed } from './text-shadow.ts';
import {
  overCharacter, overPpt, readCharacter, readCharacter10, readCharacter9, readParagraph, readParagraph9, readSpecialInfo, readTabs, settle,
  type CharacterStyle, type PptLevel, type PptParagraph, type StyleContext,
} from './text-style.ts';

// What a mark in the text stands for. Those of the header and footer are said by the slide.
export type Mark =
  | { readonly type: 'slideNumber' | 'header' | 'footer' | 'date' }
  | { readonly type: 'dateTime'; readonly format: number }
  | { readonly type: 'dateFormat'; readonly format: string };

export interface TextContext extends StyleContext {
  level(kind: number, level: number): PptLevel;                // what the text looks like that says nothing itself
  link(interactive: OleRecord): Hyperlink | undefined;
  mark(mark: Mark): string | TextField;    // what is there instead: text, or a field
  readonly scheme?: Scheme;                // absent: black on white
  damaged?(): void;                        // some of the formatting could not be read
  // Which formatting comes from the extensions of PowerPoint 2000 and 2002 (StyleTextProp9Atom, StyleTextProp10Atom).
  readonly nine?: OleRecord | undefined;
  readonly ten?: OleRecord | undefined;
}

export interface Body {
  readonly kind: number;                   // TEXT: title, body…
  readonly text: RichText;
  readonly ruler?: Ruler;                  // indents and tabs, which are per level for all of a shape's text
  readonly empty: boolean;
  readonly ends: readonly number[];        // where in the characters the marks of its paragraphs are
}

const BREAKS: Readonly<Record<string, string>> = { '\x0b': '\v', '\t': '\t' };
// Single bytes are the lower halves of UTF-16, but some writers mean Windows' characters by those from 0x80 to 0x9F.
const readBytes = (data: Uint8Array): string => (data.some((byte) => byte >= 0x80 && byte < 0xa0) ? decodeText(data, 1252) : String.fromCharCode(...data.length < 5000 ? data : [])
  || Array.from(data, (byte) => String.fromCharCode(byte)).join(''));

// Whether a text has anything beside marks for what the page says.
export function saysMore(list: readonly OleRecord[]): boolean {
  const characters = charactersOf(list), marks = readMarks(list);
  return characters.split('').some((character, i) => character.trim() !== '' && !marks.has(i));
}

function charactersOf(list: readonly OleRecord[]): string {
  let characters = '';
  for (const { type, data } of list) {
    if (type === T.TextChars) characters = utf16(data);
    else if (type === T.TextBytes) characters = readBytes(data);
  }
  return characters;
}

// What the runs of a style say from a character on.
interface Span<P> { readonly end: number; readonly value: P }

export function readBody(list: readonly OleRecord[], context: TextContext): Body | undefined {
  const header = list.find(({ type }) => type === T.TextHeader);
  if (!header) return undefined;
  const kind = header.data[0] ?? 0;
  let characters = charactersOf(list);
  const { paragraphs, runs } = readRuns(list, characters.length + 1, context);
  const languages = readLanguages(list, characters.length + 1), marks = readMarks(list), links = readLinks(list, context);
  const nine = spread(runs, ({ run9 }) => run9, context.nine, (reader) => {
    const style = { paragraph: readParagraph9(reader, context), run10: readCharacter9(reader) };
    readSpecialInfo(reader);
    return style;
  });
  const ten = spread(nine, (style) => style?.run10 ?? 0, context.ten, (reader) => readCharacter10(reader, context));

  // Every place where something changes ends a run
  const cuts = new Set<number>([0, characters.length, characters.length + 1]);
  for (const spans of [runs, languages, ten]) for (const { end } of spans) cuts.add(end);
  for (const at of marks.keys()) cuts.add(at).add(at + 1);
  for (const { start, end } of links) cuts.add(start).add(end);
  for (let i = 0; i < characters.length; i++) if (characters[i] === '\r') {
    if (context.room?.take() === false) { characters = characters.slice(0, i); break; }
    cuts.add(i).add(i + 1);
  }
  const places = [...cuts].filter((at) => at >= 0 && at <= characters.length + 1).sort((a, b) => a - b);

  const [styleAt, languageAt, moreAt, paragraphAt, nineAt] = [follow(runs), follow(languages), follow(ten), follow(paragraphs), follow(nine)];
  const under = (): CharacterProps => context.level(kind, paragraphAt(from)?.level ?? 0).character;
  const propsAt = (at: number): CharacterProps => shadowed(overCharacter(overCharacter(styleAt(at)?.props ?? {}, moreAt(at) ?? {}), languageAt(at) ?? {}), under(), context.scheme ?? DEFAULT_SCHEME);
  const blocks: Paragraph[] = [], ends: number[] = [];
  let content: Inline[] = [], from = 0;
  const ruler = readRuler(list);
  const finish = (at: number): void => { // the paragraph's mark is at this place
    const { level = 0, paragraph: own } = paragraphAt(from) ?? {}, all = own && overPpt(own, nineAt(from)?.paragraph ?? { props: {} });
    const under = overPpt(context.level(kind, level).paragraph, ruler?.[level] ?? { props: {} });
    blocks.push(paragraph(content, { ...(level > 0 && { level }), ...(all && settle(all, under)) }, propsAt(at)));
    ends.push(at);
    content = [];
    from = at + 1;
  };
  for (const [i, at] of places.entries()) {
    const text = characters.slice(at, places[i + 1]);
    if (at >= characters.length) break;
    if (text === '\r') {
      finish(at);
      continue;
    }
    const link = links.find(({ start, end }) => at >= start && at < end)?.link, mark = marks.get(at);
    const props = { ...propsAt(at), ...(link && { link }) }, shown = mark && context.mark(mark);
    if (typeof shown === 'object') content.push(embedded(shown, props));
    else {
      const plain = shown ?? text.replace(/[\x00-\x1f]/g, (character) => entryOf(BREAKS, character) ?? '');
      if (plain) add(content, plain, props);
    }
  }
  finish(characters.length);
  return { kind, text: richText(blocks), ...(ruler && { ruler }), empty: characters === '', ends };
}

function utf16(data: Uint8Array): string {
  const whole = data.length <= 2 ? readUtf16(data) : new TextDecoder('utf-16le', { ignoreBOM: true }).decode(data.subarray(0, data.length & ~1));
  return whole;
}

// ---- runs ----

interface OwnParagraph { readonly level: number; readonly paragraph?: PptParagraph }

function readRuns(list: readonly OleRecord[], length: number, context: TextContext): { readonly paragraphs: Span<OwnParagraph>[]; readonly runs: Span<CharacterStyle>[] } {
  const paragraphs: Span<OwnParagraph>[] = [], runs: Span<CharacterStyle>[] = [];
  const style = list.find(({ type }) => type === T.StyleTextProp), levels = list.find(({ type }) => type === T.MasterTextProp);
  const levelled = (level: number, paragraph?: PptParagraph): OwnParagraph => ({ level: Math.min(level, LEVELS - 1), ...(paragraph && { paragraph }) });
  if (levels) {
    const reader = new Reader(levels.data);
    guarded(() => { for (let end = 0; end < length;) paragraphs.push({ end: end += Math.max(1, reader.u32()), value: levelled(reader.u16()) }); });
  }
  if (style) {
    // Runs end where the text does, or one character later. If they do not, there is damage before that, and what is read from
    // there on would be anything.
    const reader = new Reader(style.data), found: Span<OwnParagraph>[] = [];
    const toEnd = <V>(spans: Span<V>[], next: () => V): boolean => {
      guarded(() => {
        for (let end = 0; end < length;) {
          const count = Math.max(1, reader.u32()), value = next();
          if ((end += count) <= length + 1) spans.push({ end, value });
        }
      });
      return (spans.at(-1)?.end ?? 0) >= length - 1; // some leave out the last paragraph's mark
    };
    const isWhole = toEnd(found, () => { const level = reader.u16(); return levelled(level, readParagraph(reader, context)); });
    if (found.length) { paragraphs.length = 0; append(paragraphs, found); }
    if (!isWhole || !toEnd(runs, () => readCharacter(reader, context))) context.damaged?.();
  }
  if (!runs.length) runs.push({ end: length, value: { props: {}, run9: 0 } });
  return { paragraphs, runs };
}

// An extension has one style for each stretch of runs with the same number, out of 16 that are used in turn; those in
// between, which only the numbers skip, count for nothing.
function spread<V, S>(spans: readonly Span<V>[], numberOf: (value: V) => number, record: OleRecord | undefined, read: (reader: Reader) => S): Span<S | undefined>[] {
  const styles: S[] = [];
  if (record) {
    const reader = new Reader(record.data);
    guarded(() => { while (reader.left >= 4) styles.push(read(reader)); });
  }
  const result: Span<S | undefined>[] = [];
  let index = -1, last = -1;
  for (const { end, value } of spans) {
    const number = numberOf(value);
    if (number !== last) {
      index++;
      while (index < styles.length && index % 16 !== number) index++;
      last = number;
    }
    result.push({ end, value: styles[index] });
  }
  return result;
}

// Looks values up at places that only go forward.
function follow<P>(spans: readonly Span<P>[]): (at: number) => P | undefined {
  let index = 0;
  return (at) => {
    if (index > 0 && at < spans[index - 1]!.end) index = 0;
    while (index < spans.length && spans[index]!.end <= at) index++;
    return spans[index]?.value;
  };
}

function readLanguages(list: readonly OleRecord[], length: number): Span<CharacterProps>[] {
  const record = list.find(({ type }) => type === T.TextSpecialInfo), spans: Span<CharacterProps>[] = [];
  if (record) {
    const reader = new Reader(record.data);
    guarded(() => { for (let end = 0; end < length && reader.left > 0;) spans.push({ end: end += Math.max(1, reader.u32()), value: readSpecialInfo(reader) }); });
  }
  return spans;
}

// ---- marks and links ----

function readMarks(list: readonly OleRecord[]): Map<number, Mark> {
  const marks = new Map<number, Mark>();
  for (const { type, data } of list) {
    const mark = data.length < 4 ? undefined : readMark(type, data);
    if (mark) marks.set(new DataView(data.buffer, data.byteOffset).getUint32(0, true), mark);
  }
  return marks;
}

function readMark(type: number, data: Uint8Array): Mark | undefined {
  switch (type) {
    case T.SlideNumberMark: return { type: 'slideNumber' };
    case T.DateTimeMark: return { type: 'dateTime', format: data[4] ?? 0 };
    case T.GenericDateMark: return { type: 'date' };
    case T.HeaderMark: return { type: 'header' };
    case T.FooterMark: return { type: 'footer' };
    case T.RtfDateTimeMark: return { type: 'dateFormat', format: readUtf16(data.subarray(4)) };
    default: return undefined;
  }
}

function readLinks(list: readonly OleRecord[], context: TextContext): { readonly start: number; readonly end: number; readonly link: Hyperlink }[] {
  return list.flatMap((record, i) => {
    const range = list[i + 1];
    // An action when the pointer is over the text has no place in the text's formatting; the one for clicks counts.
    if (record.type !== T.Interactive || record.instance !== 0 || range?.type !== T.TextInteractive || range.data.length < 8) return [];
    const link = context.link(record), view = new DataView(range.data.buffer, range.data.byteOffset);
    return link ? [{ start: view.getUint32(0, true), end: view.getUint32(4, true), link }] : [];
  });
}

// ---- the ruler ----

const WIDEST = 13824;                      // the 24 inches that nothing on a slide is wider than
// PowerPoint writes out-of-range values for unused levels. The first line can start
// before the text frame when the hanging indent exceeds the margin (MS-PPT 2.2.15).
const indentIn = (reader: Reader, minimum = 0): number | undefined => { const value = reader.i16(); return value < minimum || value > WIDEST ? undefined : value; };

export type Ruler = readonly PptParagraph[]; // by level

function readRuler(list: readonly OleRecord[], type: number = T.TextRuler): Ruler | undefined {
  const record = list.find((candidate) => candidate.type === type), levels: PptParagraph[] = [];
  if (!record) return undefined;
  let common: ParagraphProps = {};
  guarded(() => {
    const reader = new Reader(record.data), mask = reader.u32();
    if (mask & 2) reader.skip(2);
    if (mask & 1) common = { defaultTabSize: points(reader.i16()) };
    if (mask & 4) common = { ...common, tabs: readTabs(reader) };
    for (let level = 0; level < LEVELS; level++) {
      const margin = mask & (8 << level) ? indentIn(reader) : undefined, first = mask & (0x100 << level) ? indentIn(reader, -WIDEST) : undefined;
      levels.push({ props: common, ...(margin !== undefined && { margin }), ...(first !== undefined && { first }) });
    }
  });
  return levels.some(({ props, margin, first }) => Object.keys(props).length || margin !== undefined || first !== undefined) ? levels : undefined;
}
