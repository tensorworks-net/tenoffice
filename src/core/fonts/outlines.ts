// The two ways in which font files keep outlines. A browser draws letters by itself: a page needs these only for
// formulas and for letters that are bent or shaded, and a PDF does.
import { readCff } from './cff.ts';
import { readGlyphs } from './glyf.ts';

export const OUTLINES = { cff: readCff, trueType: readGlyphs } as const;
