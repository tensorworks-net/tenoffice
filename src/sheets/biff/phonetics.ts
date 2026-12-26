// How the text of a cell is pronounced, which Japanese has above it (Phs, PhRuns). The model keeps it as xlsx has it:
// x:rPh for each part, and x:phoneticPr.
import { child, elements, serialize, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { parseExtra } from '../xlsx/extra.ts';
import { readFont, writeFont } from '../xlsx/font.ts';
import type { Reader, Writer } from '../../core/ole/biff/bytes.ts';
import type { CellFont } from '../model.ts';

export interface Phonetics {
  readonly type: number;
  readonly align: number;
  readonly text: string;
  readonly runs: readonly (readonly [first: number, over: number, count: number])[]; // what begins where, over which characters
  readonly font?: CellFont;                // absent if it is not known
  readonly fontId?: number;                // its number in the file, while that is read or written
}

const TYPES = ['halfwidthKatakana', 'fullwidthKatakana', 'Hiragana', 'noConversion'];
const ALIGNMENTS = ['noControl', 'left', 'center', 'distributed'];

// Nothing if it is damaged: the length of the text is there twice.
export function readPhonetics(reader: Reader): Phonetics | undefined {
  const fontId = reader.skip(4).u16(), flags = reader.u16(), count = reader.u16(), length = reader.u16();
  if (reader.u16() !== length) return undefined;
  const text = reader.utf16(length);
  return { type: flags & 3, align: (flags >> 2) & 3, text, runs: readPhoneticRuns(reader, count), ...(fontId && { fontId }) };
}
export const readPhoneticRuns = (reader: Reader, count: number): Phonetics['runs'] =>
  Array.from({ length: Math.min(count, reader.left / 6) }, () => [reader.u16(), reader.u16(), reader.u16()]);

// `fontOf` gives the fonts of the file, if they are read already.
export function phoneticXml({ type, align, text, runs, fontId = 0, font }: Phonetics, fontOf?: (id: number) => CellFont | undefined): string {
  const known = font ?? fontOf?.(fontId), parts = (text ? runs.length ? runs : [[0, 0, 0] as const] : []).map(([first, over, count], i, all) =>
    xml('x:rPh', { sb: over, eb: over + count }, xml('x:t', null, text.slice(first, all[i + 1]?.[0]))));
  return [...parts, xml('x:phoneticPr', {
    ...(!known && { fontId }), ...(type !== 1 && { type: TYPES[type] }), ...(align !== 1 && { alignment: ALIGNMENTS[align] }),
  }, known && writeFont(known))].map(serialize).join('');
}

export function phoneticsOf(extra: string | undefined): Phonetics | undefined {
  if (!extra?.includes('x:rPh') && !extra?.includes('x:phoneticPr')) return undefined;
  const runs: Phonetics['runs'][number][] = [];
  let text = '', type = 1, align = 1, font: XmlElement | undefined, fontId = 0;
  for (const element of elements(parseExtra(extra))) {
    const { sb = 0, eb = 0, type: kind, alignment, fontId: id = 0 } = element.attributes;
    if (element.name === 'x:rPh') {
      runs.push([text.length, Number(sb), Number(eb) - Number(sb)]);
      text += textContent(element);
    } else if (element.name === 'x:phoneticPr') {
      type = kind === undefined ? 1 : Math.max(0, TYPES.indexOf(kind));
      font = child(element, 'x:font');
      fontId = Number(id);
      align = alignment === undefined ? 1 : Math.max(0, ALIGNMENTS.indexOf(alignment));
    }
  }
  return { type, align, text, runs, ...(font ? { font: readFont(font) } : fontId && { fontId }) };
}

export function writePhonetics(out: Writer, { type, align, text, runs, fontId = 0 }: Phonetics): void {
  out.u16(1).u16(10 + text.length * 2 + runs.length * 6).u16(fontId).u16(type | (align << 2)).u16(runs.length).u16(text.length)
    .u16(text.length).utf16(text);
  for (const run of runs) for (const number of run) out.u16(number);
}
