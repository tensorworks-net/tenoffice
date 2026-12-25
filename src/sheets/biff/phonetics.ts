// How the text of a cell is pronounced, which Japanese has above it (Phs, PhRuns). The model keeps it as xlsx has it:
// x:rPh for each part, and x:phoneticPr.
import { elements, serialize, textContent, xml } from '../../core/package/xml.ts';
import { parseExtra } from '../xlsx/extra.ts';
import type { Reader, Writer } from '../../core/ole/biff/bytes.ts';

export interface Phonetics {
  readonly type: number;
  readonly align: number;
  readonly text: string;
  readonly runs: readonly (readonly [first: number, over: number, count: number])[]; // what begins where, over which characters
}

const TYPES = ['halfwidthKatakana', 'fullwidthKatakana', 'Hiragana', 'noConversion'];
const ALIGNMENTS = ['noControl', 'left', 'center', 'distributed'];

export function readPhonetics(reader: Reader): Phonetics {
  const flags = reader.skip(6).u16(), count = reader.u16(), length = reader.skip(2).u16(), text = reader.utf16(length);
  return { type: flags & 3, align: (flags >> 2) & 3, text, runs: readPhoneticRuns(reader, count) };
}
export const readPhoneticRuns = (reader: Reader, count: number): Phonetics['runs'] =>
  Array.from({ length: Math.min(count, reader.left / 6) }, () => [reader.u16(), reader.u16(), reader.u16()]);

export const phoneticXml = ({ type, align, text, runs }: Phonetics): string => [
  ...(text ? runs.length ? runs : [[0, 0, 0] as const] : []).map(([first, over, count], i, all) =>
    xml('x:rPh', { sb: over, eb: over + count }, xml('x:t', null, text.slice(first, all[i + 1]?.[0])))),
  xml('x:phoneticPr', {
    fontId: 0, ...(type !== 1 && { type: TYPES[type] }), ...(align !== 1 && { alignment: ALIGNMENTS[align] }),
  }),
].map(serialize).join('');

export function phoneticsOf(extra: string | undefined): Phonetics | undefined {
  if (!extra?.includes('x:rPh') && !extra?.includes('x:phoneticPr')) return undefined;
  const runs: Phonetics['runs'][number][] = [];
  let text = '', type = 1, align = 1;
  for (const element of elements(parseExtra(extra))) {
    const { sb = 0, eb = 0, type: kind, alignment } = element.attributes;
    if (element.name === 'x:rPh') {
      runs.push([text.length, Number(sb), Number(eb) - Number(sb)]);
      text += textContent(element);
    } else if (element.name === 'x:phoneticPr') {
      type = kind === undefined ? 1 : Math.max(0, TYPES.indexOf(kind));
      align = alignment === undefined ? 1 : Math.max(0, ALIGNMENTS.indexOf(alignment));
    }
  }
  return { type, align, text, runs };
}

export function writePhonetics(out: Writer, { type, align, text, runs }: Phonetics): void {
  out.u16(1).u16(10 + text.length * 2 + runs.length * 6).u16(0).u16(type | (align << 2)).u16(runs.length).u16(text.length)
    .u16(text.length).utf16(text);
  for (const run of runs) for (const number of run) out.u16(number);
}
