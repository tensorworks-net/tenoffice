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
  // Below the text, by a multiple of the line height or a grid. On slides also less than nothing, where a line is too low for it.
  readonly added?: number;
}

type Rules = Pick<LayoutParagraph, 'lineSpacing' | 'compatibility' | 'grid'>;

type Mode = NonNullable<LineCompatibility['lineHeight']>;
export const isWords = (mode: Mode): boolean => mode === 'word' || mode === 'solid';
export const isOnSlide = (mode: Mode | undefined): mode is 'slides' | 'charts' => mode === 'slides' || mode === 'charts';

const ROUNDED = 1e-4;                      // of a grid's pitch: what is lost in adding up, for Word takes the next one at once
const MARKS = 0.25;                        // of a line's height, what Word adds for emphasis marks, unless its line spacing adds as much
const ABOVE = 0.8;                         // of a line that is given less room than it asks for, the part above the baseline

// PowerPoint gives every font the same room for its size, and the baseline is where the font divides its own. So say the
// heights of thousands of text boxes that it fitted to their text, and the thumbnails that it made of slides.
const LINE_OF_SIZE = { slides: 1.2, charts: 1.2207 } as const;
// A line with other spacing has a quarter of its height below the baseline, whatever the font. One that is lower than usual
// loses room above only, as long as that leaves the baseline deeper. So in PowerPoint 2021, asked with 5 fonts and 20 spacings:
// all to 0.1 points.
const SLIDES_ABOVE = 0.75;
const onSlide = (height: number, { ascent, descent }: Extent): LineBox => {
  const less = ascent + descent - height, baseline = Math.max(less > 0 ? ascent - less : 0, SLIDES_ABOVE * height);
  return { height, baseline, added: height - baseline - descent };
};

// The room a font asks for above and below the baseline.
export function fontExtent({ ascent, descent, lineGap, wordGap, wordLine, size }: FontMetrics,
  mode: Mode = 'word'): Extent {
  if (isOnSlide(mode) && size !== undefined && ascent + descent > 0) {
    const share = (LINE_OF_SIZE[mode] * size) / (ascent + descent);
    return { ascent: ascent * share, descent: descent * share };
  }
  if (mode === 'cells' || mode === 'solid') return { ascent, descent };
  // Word puts half its own leading above East Asian text and half below, replacing the font's gap entirely
  // (word-grid.docx G1e and the pictures on the baseline in word-mixed-heights.docx MH5).
  if (mode === 'word' && wordGap !== undefined)
    return { ascent: (wordLine?.ascent ?? ascent) + wordGap / 2, descent: (wordLine?.descent ?? descent) + wordGap / 2 };
  return { ascent: ascent + lineGap, descent };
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
  if (isOnSlide(mode) && lineSpacing && !('atLeast' in lineSpacing)) {
    const spaced = 'exactly' in lineSpacing ? lineSpacing.exactly : height * lineSpacing.multiple;
    return Math.abs(spaced - height) < 0.01 ? { height, baseline: ascent } : onSlide(spaced, { ascent, descent });
  }
  if (lineSpacing && 'exactly' in lineSpacing) return { height: lineSpacing.exactly, baseline: mode === 'cells' ? lineSpacing.exactly - descent : ABOVE * lineSpacing.exactly };
  if (grid && grid.pitch > 0) {
    const pitches = Math.ceil(height / grid.pitch - ROUNDED) * grid.pitch, extra = pitches - height;
    const above = (extra + (grid.above ?? 0)) / 2;
    ascent += above;
    below = extra - above;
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
  if (mode === 'cells' && multiple > 1) return { height: height * multiple, baseline: ascent + height * (multiple - 1) };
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
  if (added >= room - 0.01) return box.added ? { ...box, baseline: box.baseline + above, added: added - above } : box;
  const larger = ({ ascent, descent }: Extent): Extent => ({ ascent: ascent + above, descent: descent + below });
  if (lineSpacing && 'multiple' in lineSpacing && lineSpacing.multiple < 1) return lineBox(larger(line), rules, larger(text));
  return { ...box, height: box.height + above + below, baseline: box.baseline + above };
}
