// What a presentation has that OpenDocument has no way to say. Whoever saves one is told what the file will not have, each
// kind of thing once. What drawings lose is told in core/odf.
import type { Placeholder } from '../../core/drawing/model.ts';
import { plainText } from '../../core/text/text.ts';
import type { Presentation, SlideBase } from '../model.ts';

const isEdge = (type: Placeholder['type']): boolean => type === 'date' || type === 'footer' || type === 'slideNumber' || type === 'header';
const asksInItsWords = ({ shapes }: SlideBase): boolean => shapes.some((shape) => shape.type === 'shape' && shape.placeholder?.customPrompt === true && !isEdge(shape.placeholder.type) && shape.text && plainText(shape.text).trim() !== '');
const all = <T>(record: Readonly<Record<string, T>>): readonly T[] => Object.values(record);

const LOSSES: readonly (readonly [what: string, has: (presentation: Presentation) => boolean])[] = [
  ['Sections of slides are left out', ({ sections }) => Boolean(sections?.length)],
  ['Slides are counted from 1', ({ firstSlideNumber = 1 }) => firstSlideNumber !== 1],
  ['Guides of masters and layouts are left out', ({ masters }) => all(masters).some(({ guides }) => guides?.length)],
  ['What placeholders ask for in words of the presentation\'s own is left out', ({ layouts }) => all(layouts).some(asksInItsWords)],
];

export function tellLosses(presentation: Presentation, warn: (message: string) => void): void {
  for (const [what, has] of LOSSES) if (has(presentation)) warn(what);
}
