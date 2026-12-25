// How Japanese text is pronounced, in small letters above it (furigana), where a cell shows that.
import type { Item, Scene } from '../../core/paint/scene.ts';
import { lineAt, type ParagraphLayout, selectionRects } from '../../core/text/layout.ts';
import { phoneticsOf } from '../biff/phonetics.ts';
import type { Look, Looks } from './look.ts';
import { fontOf } from './sizes.ts';

export interface Sounds {
  readonly height: number;                 // that every line has more
  above(layout: ParagraphLayout, start: number): Scene[]; // for each line, from its top left. The paragraph begins at `start` in the text
}

// `xml` is what a cell keeps of it. Where the font is not known it is the text's in half the size.
export function soundsOf(xml: string, { font, line, text: { size, fill } }: Look, { fonts }: Pick<Looks, 'fonts'>): Sounds | undefined {
  const { runs = [], text = '', type = 0, align = 0, font: own } = phoneticsOf(xml) ?? {};
  if (!runs.length) return undefined;
  // They stand right on the squares that Japanese letters fill, in the room that a line has above these.
  const small = own ? fontOf(own) : { ...font, size: Math.round(size / 2) }, ascent = SQUARE * small.size;
  const height = Math.max(0, small.size - Math.max(0, line.ascent - SQUARE * size));
  const readings = runs.map(([first, from, count], i) => ({ from, to: from + count, text: inScript(text.slice(first, runs[i + 1]?.[0]), type) }));
  const write = (text: string, x: number): Item => ({ type: 'text', x, y: ascent, text, font: small, fill, width: fonts.width(text, small) });

  // Over what it belongs to: from its left end, in its middle, or its letters spread over it.
  function* over(text: string, x: number, width: number): Generator<Item> {
    const letters = align === SPREAD ? Array.from(text) : [text], room = Math.max(0, width - fonts.width(text, small)) / letters.length;
    for (const letter of letters) {
      const item = write(letter, x + (align === CENTER || align === SPREAD ? room / 2 : 0));
      yield item;
      x += fonts.width(letter, small) + room;
    }
  }
  return {
    height,
    above(layout, start) {
      const scenes = layout.lines.map((): Item[] => []);
      for (const { from, to, text } of readings) {
        const [place] = from < start ? [] : selectionRects(layout, from - start, to - start, fonts); // if it is on two lines, on the first
        if (place) scenes[lineAt(layout, from - start)]!.push(...over(text, place.x, place.width));
      }
      return scenes;
    },
  };
}

const SQUARE = 0.88;                       // of the size of letters: how much of their square is above the baseline

// ---- the numbers of files: ST_PhoneticType, ST_PhoneticAlignment ----

const CENTER = 2, SPREAD = 3;
const HALF_WIDTH = 0, HIRAGANA = 2;

const HALVES = new Map(Array.from({ length: 0xff9f - 0xff61 + 1 }, (_, i) => String.fromCharCode(0xff61 + i)).map((half) => [half.normalize('NFKC'), half]));

// Readings are kept in katakana, whatever they are shown in. Those of half the width have their marks beside them.
function inScript(text: string, type: number): string {
  if (type === HALF_WIDTH) return Array.from(text.normalize('NFD'), (letter) => HALVES.get(letter) ?? letter).join('');
  return type === HIRAGANA ? text.replace(/[\u30a1-\u30f6]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) - 0x60)) : text;
}
