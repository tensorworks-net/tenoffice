// Smart tags: words that Word 2002 to 2007 knew to be a name, a place or a date ([MS-DOC] 2.8.11, 2.9.251, [MS-OSHARED]
// 2.3.4). They are ranges like bookmarks; what they are is a list of kinds, and for each of them a kind and its properties.
import { escapeText } from '../../core/package/xml.ts';
import { Reader } from '../../core/image/reader.ts';
import type { Embed } from '../../core/text/text.ts';
import type { ControlStart } from '../model.ts';
import { rangesOf, type PartOf, type Range } from './anchored.ts';
import { Bytes } from './bytes.ts';
import { lastBefore, readPlc, writePlc } from './plc.ts';
import type { Target } from './write-anchored.ts';

const NAME = 6, IS_ANSI = 0x8000, HEAD = 12, VERSION = 0x100, CREATED_BY_DLL = 2; // sizes are in characters of two bytes

function readString(reader: Reader): string {
  const count = reader.u16(), length = count & 0x7fff;
  return String.fromCharCode(...(count & IS_ANSI ? reader.bytes(length) : reader.list(length, 2, (inner) => inner.u16())));
}

export function readSmartTags(part: PartOf, text: string): readonly Range[] {
  const data = part('tagData');
  if (!data) return [];
  const reader = new Reader(data), kinds = new Map<number, ControlStart['element'] & object>(), found: Range[] = [];
  try {
    for (let left = reader.u32(); left > 0; left--) {
      const kind = reader.sub(reader.u32()), id = kind.u32(), uri = readString(kind);
      kinds.set(id, { name: readString(kind), ...(uri && { uri }) });
    }
    reader.skip(8);
    const strings: string[] = [];
    for (let left = reader.u32(); left > 0; left--) strings.push(readString(reader));
    const around: number[] = []; // where those end that the next one may be in
    for (const { start, end } of rangesOf(readPlc(part('tagStarts'), 6), readPlc(part('tagEnds'), 4), 2)) {
      const element = kinds.get(reader.u16()), count = reader.u16(), props = reader.skip(2).list(count, 8, (own) => [strings[own.u32()], strings[own.u32()]] as const);
      while (around.length && around.at(-1)! <= start) around.pop();
      // They surround words, not paragraphs, and one that is not wholly in another cannot be said in the model.
      if (!element || end <= start || end > (around.at(-1) ?? Infinity) || /[\r\f\x07]/.test(text.slice(start, end))) continue;
      around.push(end);
      const extra = props.map(([name, value]) => (name ? `<w:attr w:name="${escapeText(name)}" w:val="${escapeText(value ?? '')}"/>` : '')).join('');
      found.push({ start, end, open: { type: 'controlStart', kind: 'smartTag', element, ...(extra && { extra }) } as ControlStart, close: { type: 'controlEnd' } as Embed });
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error; // damaged: those before are fine
  }
  return found;
}

export function writeSmartTags({ writer, total, positionOf, put }: Target): void {
  // They are collected as they end, those within first.
  const tags = writer.tags.toReversed().flatMap(({ what, start, end }) => (end ? [{ what, from: positionOf(start), to: positionOf(end) }] : [])).filter(({ from, to }) => to > from).sort((a, b) => a.from - b.from || b.to - a.to);
  if (!tags.length) return;
  const byEnd = [...tags.keys()].sort((a, b) => tags[a]!.to - tags[b]!.to || b - a), placeOf = new Map(byEnd.map((index, place) => [index, place]));
  const around = (at: number): number => lastBefore(tags.length, at, (i) => tags[i]!.from) - lastBefore(tags.length, at, (i) => tags[byEnd[i]!]!.to);
  put('tagStarts', writePlc([...tags.map(({ from }) => from), total], tags.map(({ from }, i) => new Bytes().u16(placeOf.get(i)!, 0, around(from)).take())));
  put('tagEnds', writePlc([...byEnd.map((index) => tags[index]!.to), total], byEnd.map((index) => new Bytes().u16(index, around(tags[index]!.to)).take())));

  const names = new Bytes().u16(0xffff, tags.length, 0), kinds = new Map<string, Uint8Array>(), strings = new Map<string, number>(), bags = new Bytes();
  const string = (text: string): Uint8Array => new Bytes().u16(text.length).text(text).take(), numberOf = (text: string): number => {
    if (!strings.has(text)) strings.set(text, strings.size);
    return strings.get(text)!;
  };
  tags.forEach(({ what: { element = { name: 'tag' }, extra = '' } }, i) => {
    names.u16(NAME).u32(i + 1).u16(0, CREATED_BY_DLL).u32(0);
    const { name, uri = '' } = element, key = `${uri} ${name}`;
    if (!kinds.has(key)) kinds.set(key, new Bytes().u32(kinds.size + 1).bytes(string(uri)).bytes(string(name)).bytes(string('')).take());
    const props = [...extra.matchAll(/<w:attr\b[^>]*>/g)].map(([tag]) => ['name', 'val'].map((word) => unescape(new RegExp(`w:${word}="([^"]*)"`).exec(tag)?.[1] ?? '')));
    bags.u16([...kinds.keys()].indexOf(key) + 1, props.length, 0);
    for (const prop of props) bags.u32(...prop.map(numberOf));
  });
  put('tagNames', names.take());
  const data = new Bytes().u32(kinds.size);
  for (const kind of kinds.values()) data.u32(kind.length).bytes(kind);
  data.u16(HEAD, VERSION).u32(0, strings.size);
  for (const text of strings.keys()) data.bytes(string(text));
  put('tagData', data.bytes(bags.take()).take());
}

const unescape = (text: string): string => text.replace(/&(amp|lt|gt|quot);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"' })[name]!);
