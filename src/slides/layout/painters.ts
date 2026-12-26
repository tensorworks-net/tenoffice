// What is loaded only for presentations that have something for it: what drawings need (see core/drawing/paint/load.ts), and
// transitions in depth.
import * as drawings from '../../core/drawing/paint/load.ts';
import type { Passages } from '../animate/transition.ts';
import type { Presentation } from '../model.ts';

export interface SlidePainters extends drawings.Painters {
  readonly passages?: Passages;
}

const IN_DEPTH: ReadonlySet<string> = new Set([
  'prism', 'flip', 'switch', 'gallery', 'conveyor', 'doors', 'window', 'ferris', 'glitter', 'honeycomb', 'vortex', 'shred', 'ripple',
  'fallOver', 'drape', 'curtains', 'wind', 'fracture', 'crush', 'peelOff', 'pageCurlSingle', 'pageCurlDouble', 'airplane', 'origami',
]);
const hasDepth = ({ slides }: Presentation): boolean => slides.some(({ transition }) => transition !== undefined && IN_DEPTH.has(transition.type));

export async function loadPainters(presentation: Presentation): Promise<SlidePainters> {
  const [painters, depth] = await Promise.all([drawings.loadPainters(presentation), hasDepth(presentation) && import('../animate/depth.ts')]);
  return { ...painters, ...(depth && { passages: depth.IN_DEPTH }) };
}

// Whether something has come into a presentation that these cannot paint.
export const needsPainters = (presentation: Presentation, painters: SlidePainters): boolean =>
  drawings.needsPainters(presentation, painters) || (!painters.passages && hasDepth(presentation));
