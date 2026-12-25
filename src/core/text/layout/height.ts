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

// The room a font asks for above and below the baseline.
export function fontExtent({ ascent, descent, lineGap }: FontMetrics, mode: 'word' | 'slides' | 'cells' = 'word'): Extent {
  return mode === 'cells' ? { ascent, descent } : { ascent: ascent + lineGap, descent };
}

export function lineBox({ ascent, descent }: Extent, { lineSpacing, compatibility, grid }: Rules, firstLine: boolean): LineBox {
  const mode = compatibility?.lineHeight ?? 'word';
  let height = ascent + descent;
  if (lineSpacing && 'exactly' in lineSpacing) return { height: lineSpacing.exactly, baseline: 0.8 * lineSpacing.exactly };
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
  const extra = height * (lineSpacing.multiple - 1);
  void firstLine;
  if (mode === 'slides' || extra < 0) return { height: height + extra, baseline: ascent + extra };
  return { height: height + extra, baseline: ascent };
}
