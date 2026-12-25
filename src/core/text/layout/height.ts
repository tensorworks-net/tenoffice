// How high a line is and where its baseline goes. The applications agree on the idea, the largest ascent and descent of
// what is in the line, and differ in the rest.
import type { FontMetrics } from '../../fonts/fonts.ts';
import type { LayoutParagraph } from '../layout.ts';

export interface Extent {
  readonly ascent: number;
  readonly descent: number;
}
export interface LineBox {
  readonly height: number;
  readonly baseline: number;
}

type Rules = Pick<LayoutParagraph, 'lineSpacing' | 'compatibility' | 'grid'>;

const ABOVE = 0.8;                         // of a line that is given less room than it asks for, the part above the baseline

// PowerPoint gives every font the same room for its size, and the baseline is where the font divides its own. So say the
// heights of thousands of text boxes that it fitted to their text, and the thumbnails that it made of slides.
const SLIDES_LINE = 1.2;

// The room a font asks for above and below the baseline.
export function fontExtent({ ascent, descent, lineGap, wordGap = lineGap, size }: FontMetrics,
  mode: 'word' | 'slides' | 'cells' = 'word'): Extent {
  if (mode === 'slides' && size !== undefined && ascent + descent > 0) {
    const share = (SLIDES_LINE * size) / (ascent + descent);
    return { ascent: ascent * share, descent: descent * share };
  }
  return mode === 'cells' ? { ascent, descent } : { ascent: ascent + (mode === 'word' ? wordGap : lineGap), descent };
}

// `text` is how high the text alone is: multiples of the line height do not enlarge the objects in a line.
export function lineBox({ ascent, descent }: Extent, { lineSpacing, compatibility, grid }: Rules,
  text = ascent + descent): LineBox {
  const mode = compatibility?.lineHeight ?? 'word';
  let height = ascent + descent;
  const objects = height - text;
  if (lineSpacing && 'exactly' in lineSpacing) return { height: lineSpacing.exactly, baseline: mode === 'cells' ? lineSpacing.exactly - descent : ABOVE * lineSpacing.exactly };
  if (grid && grid.pitch > 0) {
    const pitches = Math.ceil(height / grid.pitch - 0.01) * grid.pitch, extra = pitches - height;
    ascent += extra / 2;
    height = pitches;
  }
  if (!lineSpacing) return { height, baseline: ascent };
  if ('atLeast' in lineSpacing) {
    const extra = Math.max(0, lineSpacing.atLeast - height);
    return { height: height + extra, baseline: ascent + extra };
  }
  const { multiple } = lineSpacing;
  if (mode === 'slides' || (mode === 'cells' && multiple > 1)) return { height: height * multiple, baseline: ascent + height * (multiple - 1) };
  if (objects > 0) return { height: height + text * (multiple - 1), baseline: ascent };
  const whole = mode === 'word' && process.env.TWIPS && multiple !== 1 ? Math.floor(height * multiple * 20 + 0.001) / 20 : height * multiple;
  return { height: whole, baseline: multiple < 1 ? ABOVE * height * multiple : ascent };
}
