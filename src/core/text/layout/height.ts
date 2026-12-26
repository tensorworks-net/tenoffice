// How high a line is and where its baseline goes. The applications agree on the idea, the largest ascent and descent of
// what is in the line, and differ in the rest.
import type { FontMetrics } from '../../fonts/fonts.ts';
import type { LayoutParagraph, LineCompatibility } from '../layout.ts';

export interface Extent {
  readonly ascent: number;
  readonly descent: number;
}
export type Marks = ReadonlySet<'above' | 'below'>;
export interface LineBox {
  readonly height: number;
  readonly baseline: number;
  readonly added?: number;                 // below the text, by a multiple of the line height or a grid
}

type Rules = Pick<LayoutParagraph, 'lineSpacing' | 'compatibility' | 'grid'>;

type Mode = NonNullable<LineCompatibility['lineHeight']>;
export const isWords = (mode: Mode): boolean => mode === 'word' || mode === 'solid';

const ROUNDED = 1e-4;                      // of a grid's pitch: what is lost in adding up, for Word takes the next one at once
const MARKS = 0.25;                        // of a line's height, what Word adds for emphasis marks above or below it,
const ENOUGH = 1 / 3;                      // unless its line spacing adds as much as this (between 0.30 and 0.34)
const ABOVE = 0.8;                         // of a line that is given less room than it asks for, the part above the baseline

// PowerPoint gives every font the same room for its size, and the baseline is where the font divides its own. So say the
// heights of thousands of text boxes that it fitted to their text, and the thumbnails that it made of slides.
const SLIDES_LINE = 1.2;

// The room a font asks for above and below the baseline.
export function fontExtent({ ascent, descent, lineGap, wordGap = lineGap, size }: FontMetrics,
  mode: Mode = 'word'): Extent {
  if (mode === 'slides' && size !== undefined && ascent + descent > 0) {
    const share = (SLIDES_LINE * size) / (ascent + descent);
    return { ascent: ascent * share, descent: descent * share };
  }
  if (mode === 'cells' || mode === 'solid') return { ascent, descent };
  const more = mode === 'word' ? (wordGap - lineGap) / 2 : 0; // half of it above and half below, as Word's own PDFs have it
  return { ascent: ascent + lineGap + more, descent: descent + more };
}

// `text` is what multiples of the line height are of, for they do not enlarge the objects in a line: the text alone, and in
// Word the highest of its fonts. Where a line has several, such as Calibri and Courier New, their largest ascent and descent
// together are more than that. A multiple of less than one takes its part of the room above the baseline and of that below
// (all to a hundredth of a point in word-mixed-heights.docx, which there is a PDF of by Word).
export function lineBox({ ascent, descent }: Extent, { lineSpacing, compatibility, grid }: Rules,
  text: Extent = { ascent, descent }, marks?: Marks): LineBox {
  if (marks?.size) return withMarks({ ascent, descent }, { lineSpacing, compatibility, grid }, text, marks);
  const mode = compatibility?.lineHeight ?? 'word';
  let height = ascent + descent, multiplied = text.ascent + text.descent, below = 0;
  const whole = height - multiplied < 0.01;
  if (lineSpacing && 'exactly' in lineSpacing) return { height: lineSpacing.exactly, baseline: mode === 'cells' ? lineSpacing.exactly - descent : ABOVE * lineSpacing.exactly };
  if (grid && grid.pitch > 0) {
    const pitches = Math.ceil(height / grid.pitch - ROUNDED) * grid.pitch, extra = pitches - height;
    ascent += extra / 2;
    below = extra / 2;
    height = pitches;
    multiplied += extra;
  }
  const hangs = (added: number) => (added > 0 ? { added } : {});
  if (!lineSpacing) return { height, baseline: ascent, ...hangs(below) };
  if ('atLeast' in lineSpacing) {
    const extra = Math.max(0, lineSpacing.atLeast - height);
    return { height: height + extra, baseline: ascent + extra };
  }
  const { multiple } = lineSpacing;
  if (mode === 'slides' || (mode === 'cells' && multiple > 1)) return { height: height * multiple, baseline: ascent + height * (multiple - 1) };
  const total = height + multiplied * (multiple - 1);
  if (multiple >= 1) return { height: total, baseline: ascent, ...hangs(total - height + below) };
  return { height: total, baseline: isWords(mode) ? ascent - text.ascent * (1 - multiple) : whole ? ABOVE * total : ascent };
}

// The line with room for emphasis marks. A multiple of more than one is not of that room (word-run-formatting2.docx RF9,
// word-stops-text.docx RF22).
function withMarks(line: Extent, rules: Rules, text: Extent, marks: Marks): LineBox {
  const box = lineBox(line, rules, text), height = line.ascent + line.descent, { lineSpacing } = rules, room = MARKS * height;
  const above = marks.has('above') ? room : 0, below = marks.has('below') ? room : 0, added = box.height - height;
  if (lineSpacing && 'exactly' in lineSpacing) return box;
  if (added >= ENOUGH * height) return box.added ? { ...box, baseline: box.baseline + above, added: added - above } : box;
  const larger = ({ ascent, descent }: Extent): Extent => ({ ascent: ascent + above, descent: descent + below });
  if (lineSpacing && 'multiple' in lineSpacing && lineSpacing.multiple < 1) return lineBox(larger(line), rules, larger(text));
  return { ...box, height: box.height + above + below, baseline: box.baseline + above };
}
