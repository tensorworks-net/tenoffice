// How high a line is and where its baseline goes. The applications agree on the idea, the largest ascent and descent of
// what is in the line, and differ in the rest.
import type { FontMetrics } from '../../fonts/fonts.ts';
import type { LayoutParagraph, LineCompatibility } from '../layout.ts';

export interface Extent {
  readonly ascent: number;
  readonly descent: number;
}
export interface LineBox {
  readonly height: number;
  readonly baseline: number;
  readonly added?: number;                 // below the text, by a multiple of the line height
}

type Rules = Pick<LayoutParagraph, 'lineSpacing' | 'compatibility' | 'grid'>;

const ABOVE = 0.8;                         // of a line that is given less room than it asks for, the part above the baseline

// PowerPoint gives every font the same room for its size, and the baseline is where the font divides its own. So say the
// heights of thousands of text boxes that it fitted to their text, and the thumbnails that it made of slides.
const SLIDES_LINE = 1.2;

// The room a font asks for above and below the baseline.
export function fontExtent({ ascent, descent, lineGap, wordGap = lineGap, size }: FontMetrics,
  mode: NonNullable<LineCompatibility['lineHeight']> = 'word'): Extent {
  if (mode === 'slides' && size !== undefined && ascent + descent > 0) {
    const share = (SLIDES_LINE * size) / (ascent + descent);
    return { ascent: ascent * share, descent: descent * share };
  }
  return mode === 'cells' || mode === 'solid' ? { ascent, descent } : { ascent: ascent + (mode === 'word' ? wordGap : lineGap), descent };
}

// `text` is what multiples of the line height are of, for they do not enlarge the objects in a line: the text alone, and in
// Word the highest of its fonts. Where a line has several, such as Calibri and Courier New, their largest ascent and descent
// together are more than that. A multiple of less than one takes its part of the room above the baseline and of that below
// (all to a hundredth of a point in word-mixed-heights.docx, which there is a PDF of by Word).
export function lineBox({ ascent, descent }: Extent, { lineSpacing, compatibility, grid }: Rules,
  text: Extent = { ascent, descent }): LineBox {
  const mode = compatibility?.lineHeight ?? 'word';
  let height = ascent + descent, multiplied = text.ascent + text.descent;
  const whole = height - multiplied < 0.01;
  if (lineSpacing && 'exactly' in lineSpacing) return { height: lineSpacing.exactly, baseline: mode === 'cells' ? lineSpacing.exactly - descent : ABOVE * lineSpacing.exactly };
  if (grid && grid.pitch > 0) {
    const pitches = Math.ceil(height / grid.pitch - 0.01) * grid.pitch, extra = pitches - height;
    ascent += extra / 2;
    height = pitches;
    multiplied += extra;
  }
  if (!lineSpacing) return { height, baseline: ascent };
  if ('atLeast' in lineSpacing) {
    const extra = Math.max(0, lineSpacing.atLeast - height);
    return { height: height + extra, baseline: ascent + extra };
  }
  const { multiple } = lineSpacing;
  if (mode === 'slides' || (mode === 'cells' && multiple > 1)) return { height: height * multiple, baseline: ascent + height * (multiple - 1) };
  const total = height + multiplied * (multiple - 1);
  if (multiple >= 1) return { height: total, baseline: ascent, ...(multiple > 1 && { added: total - height }) };
  return { height: total, baseline: mode === 'word' ? ascent - text.ascent * (1 - multiple) : whole ? ABOVE * total : ascent };
}
