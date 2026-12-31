// The text of a shape: its letters, and beside them the rows for characters, paragraphs and tab stops, each of which says for how many
// letters it counts. Fields stand in it as a letter of their own, in the order of their rows. What a field shows is not in the file, only its
// value and how it is to be shown.
import { entryOf } from '../../core/entries.ts';
import { decodeBytes } from '../../core/image/charsets.ts';
import { xml, type XmlNode } from '../../core/package/xml.ts';
import type { RichText } from '../../core/text/text.ts';
import { formatValue } from '../formula/format.ts';
import { unitNamed } from '../formula/units.ts';
import type { Row, Sheet } from '../model.ts';
import { readText } from '../vsdx/text.ts';
import type { Chunk } from './chunks.ts';
import { viewOf } from './container.ts';
import type { Names } from './formulas.ts';
import { placesIn } from './records.ts';

const TEXT = 0x0e, HEAD = 8, WIDE_FIELD = 0xfffc, FIELD = 0x1e, OLD_BREAK = '\x0e', OLD_FIELD = 3; // letters that follow one in version 5: which field it is, and how it is shown
const MARKS: Readonly<Record<number, 'cp' | 'pp' | 'tp'>> = { 0x69: 'cp', 0x6a: 'pp', 0x6b: 'tp' };

interface Mark { readonly at: number; readonly name: 'cp' | 'pp' | 'tp'; readonly row: number; readonly font: number }

export function readShapeText(shape: Chunk, { sections }: Sheet, { isWide, isOld }: Pick<Names, 'isWide' | 'isOld'>, charsetOf: (font: number) => number): RichText | undefined {
  const data = shape.children.find(({ type }) => type === TEXT)?.data.subarray(HEAD);
  if (!data) return undefined;
  const view = viewOf(data), all = isWide ? data.length >> 1 : data.length, letter = (at: number): number => (isWide ? view.getUint16(at * 2, true) : data[at]!);
  let length = 0;
  while (length < all && letter(length)) length++;

  const marks = marksIn(shape, length, isOld), nodes: XmlNode[] = [], fields = Object.entries(entryOf(sections, 'Field')?.rows ?? {}).sort(([a], [b]) => Number(a) - Number(b));
  let field = 0, font = 0, language: number | string = '';
  const add = (from: number, to: number): void => {
    for (let at = from, start = from; at <= to; at++) {
      const isField = at < to && letter(at) === (isWide ? WIDE_FIELD : FIELD);
      if (at < to && !isField) continue;
      if (at > start) {
        if (isWide) nodes.push(WIDE.decode(data.subarray(start * 2, at * 2)));
        else {
          const bytes = data.subarray(start, at), decoded = decodeBytes(bytes, charsetOf(font)).text;
          nodes.push((isOld && decoded.includes('\ufffd') ? decodeBytes(bytes, 0).text : decoded).replaceAll(OLD_BREAK, '\u2028'));
        }
      }
      if (isField) {
        const [key, row] = fields[field] ?? [String(field)];
        nodes.push(xml('vis:fld', { IX: key }, row ? shownIn(row, language) : ''));
        field++;
        if (isOld) at = Math.min(at + OLD_FIELD, to);
      }
      start = at + 1;
    }
  };
  let done = 0;
  for (const mark of marks) {
    add(done, mark.at);
    done = mark.at;
    if (mark.name === 'cp') {
      font = mark.font;
      const characters = entryOf(sections, 'Character')?.rows, row = characters && (entryOf(characters, String(mark.row)) ?? entryOf(characters, '0'));
      language = (row && entryOf(row.cells, 'LangID')?.value) ?? '';
    }
    nodes.push(xml(`vis:${mark.name}`, { IX: String(mark.row) }));
  }
  add(done, length);
  return readText({ name: 'vis:Text', attributes: {}, children: nodes });
}

const WIDE = new TextDecoder('utf-16le', { ignoreBOM: true });

// Where which row begins to count, in the order of the text. The last one of a kind says 0, for all that is left.
function marksIn(shape: Chunk, length: number, isOld: boolean): Mark[] {
  const marks: Mark[] = [], fontAt = isOld ? 2 : 4;
  for (const list of shape.children) {
    const name = MARKS[list.type];
    if (!name) continue;
    const places = placesIn(list), rows = list.children.filter(({ id, data }) => places.has(id) && data.length >= fontAt + 2).sort((a, b) => places.get(a.id)! - places.get(b.id)!);
    let at = 0;
    for (const { id, data } of rows) {
      if (at > length) break;
      const view = viewOf(data);
      marks.push({ at, name, row: places.get(id)!, font: view.getUint16(fontAt, true) });
      at += (isOld ? view.getUint16(0, true) : view.getUint32(0, true)) || length + 1;
    }
  }
  return marks.sort((a, b) => a.at - b.at);
}

// What a field shows, as Visio would work it out.
export function shownIn({ cells }: Row, language: string | number = ''): string {
  const { value, unit } = entryOf(cells, 'Value') ?? {}, picture = String(entryOf(cells, 'Format')?.value ?? '');
  if (value === undefined) return '';
  try {
    return formatValue(value, picture || '@', { unit: unitNamed(unit), language });
  } catch {
    return String(value);
  }
}
