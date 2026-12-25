// Letters that take one place in a line together, as East Asian text has them: two lines of small ones, with brackets
// around them if wanted, and in text that runs down a few that stand beside each other, such as the 12 of a date.
import type { FontMetrics } from '../../fonts/fonts.ts';
import type { Font } from '../../paint/scene.ts';
import type { FragmentPart, TextStyle } from '../layout.ts';
import { graphemes } from './characters.ts';

export interface Whole {
  readonly width: number;
  readonly parts: readonly FragmentPart[];
}

const HALF = 0.5;                          // the size of letters in two lines

export function twoLines(text: string, { together }: TextStyle, font: Font, { ascent, descent }: FontMetrics, measure: (text: string, font: Font) => number): Whole {
  const brackets = [...(together && 'lines' in together ? together.brackets ?? '' : '')], small = { ...font, size: font.size * HALF };
  const units = unitsOf(text), widths = units.map((unit) => measure(unit, small));
  // The first line is the longer one, if one is.
  const all = widths.reduce((sum, width) => sum + width, 0);
  let count = 0, first = 0;
  while (count < units.length && first < all / 2 - 0.01) first += widths[count++]!;
  const lines = [units.slice(0, count).join(''), units.slice(count).join('')], long = lines.map((line) => measure(line, small));
  const [open = 0, close = 0] = brackets.map((bracket) => measure(bracket, font)), width = Math.max(...long);
  return {
    width: open + width + close,
    parts: [
      ...(brackets[0] ? [{ text: brackets[0], font, x: 0, raise: 0, width: open }] : []),
      // Each has half of the line's height.
      ...lines.flatMap((line, i) => (line ? [{ text: line, font: small, x: open, raise: i ? -descent * HALF : ascent * HALF, width: long[i]! }] : [])),
      ...(brackets[1] ? [{ text: brackets[1], font, x: open + width, raise: 0, width: close }] : []),
    ],
  };
}

// What stays together in one of the two lines: words, and East Asian letters one by one. One word alone is parted.
function unitsOf(text: string): readonly string[] {
  const letters = [...graphemes(text)], units: string[] = [];
  for (const letter of letters) {
    if (units.length && !EAST_ASIAN.test(letter) && !/(?:\s|[\p{Ideo}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]\p{M}*)$/u.test(units.at(-1)!)) units[units.length - 1] += letter;
    else units.push(letter);
  }
  return units.length > 1 ? units : letters;
}
const EAST_ASIAN = /^[\p{Ideo}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]/u;

// As high in the column as a letter, and as wide if it is squeezed. `x` and `raise` are from its middle.
export function besideEachOther(text: string, { together }: TextStyle, font: Font, { ascent, descent }: FontMetrics, measure: (text: string, font: Font) => number): Whole {
  const own = measure(text, font), width = together && 'upright' in together && together.squeezed ? Math.min(own, font.size) : own;
  return { width: font.size, parts: [{ text, font, x: -width / 2, raise: -(ascent - descent) / 2, width }] };
}
