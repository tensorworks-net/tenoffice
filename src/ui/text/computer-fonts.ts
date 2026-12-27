// The fonts of the computer, for whoever gives an interface no others. What is known of the widths of Office's fonts comes with them, which is
// a lot to load for those who bring `webFonts`.
import { canvasFonts } from '../../core/fonts/canvas-fonts.ts';
import type { WebFonts } from '../../core/fonts/web.ts';

export const computerFonts = (): WebFonts => ({ fonts: canvasFonts() as WebFonts['fonts'], hyphenate: () => [], load: () => Promise.resolve(false) });
