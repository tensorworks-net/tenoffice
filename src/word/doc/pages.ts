// Writes the pages of formatting that characters.ts reads ([MS-DOC] 2.9.33 ChpxFkp, 2.9.174 PapxFkp): 512 bytes each, with
// the borders between the stretches at the top, what they look like from the bottom up, and how many there are in the last.
import { Bytes } from './bytes.ts';

export interface Formatted {
  readonly end: number;                    // up to which byte of the stream; it begins where the one before ends
  readonly data: Uint8Array;               // its modifications; for a paragraph after the number of its style
}
export interface WrittenPages {
  readonly pages: Uint8Array;
  readonly borders: readonly number[];     // where in the stream each page begins, and the end
}

const PAGE = 512, COUNT = PAGE - 1, HEIGHT = 12, MOST_CHARACTERS = 0x65, MOST_PARAGRAPHS = 0x1d;
// What fits into a page beside a single border: longer modifications of paragraphs go elsewhere.
export const LONGEST_PARAGRAPH = 486, LONGEST_CHARACTER = 255;

// With its length before it, so that it begins at an even place.
function lengthened(data: Uint8Array, isParagraph: boolean): Uint8Array {
  if (!isParagraph) return new Bytes().u8(data.length).bytes(data).align(2).take();
  return data.length & 1 ? new Bytes().u8((data.length + 1) / 2).bytes(data).take() : new Bytes().u8(0, data.length / 2).bytes(data).take();
}

export function writePages(stretches: readonly Formatted[], start: number, isParagraphs: boolean): WrittenPages {
  const pages = new Bytes(), borders = [start], entry = isParagraphs ? 1 + HEIGHT : 1, most = isParagraphs ? MOST_PARAGRAPHS : MOST_CHARACTERS;
  for (let first = 0, from = start; first < stretches.length;) {
    const page = new Uint8Array(PAGE), view = new DataView(page.buffer), places: number[] = [], known = new Map<string, number>();
    let bottom = COUNT, next = first;
    for (; next < stretches.length && places.length < most; next++) {
      const { data } = stretches[next]!, key = data.length || isParagraphs ? String.fromCharCode(...data) : '';
      let at = data.length || isParagraphs ? known.get(key) : 0;
      let to = bottom;
      const bytes = at === undefined ? lengthened(data, isParagraphs) : undefined;
      if (bytes) to = (bottom - bytes.length) & ~1;
      if ((places.length + 2) * 4 + (places.length + 1) * entry > to) break;
      if (bytes) {
        page.set(bytes, to);
        at = bottom = to;
        known.set(key, at);
      }
      places.push(at!);
    }
    if (next === first) throw new RangeError('Formatting that does not fit into a page');
    view.setUint32(0, from, true);
    places.forEach((at, i) => {
      view.setUint32((i + 1) * 4, stretches[first + i]!.end, true);
      page[(places.length + 1) * 4 + i * entry] = at / 2;
    });
    page[COUNT] = places.length;
    pages.bytes(page);
    from = stretches[next - 1]!.end;
    borders.push(from);
    first = next;
  }
  return { pages: pages.take(), borders };
}
