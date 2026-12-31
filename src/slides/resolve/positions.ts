// The first position of a slide or an id. A changed order is a different array. Stop at the slide asked for, so painting
// the first slide never has to visit the rest even in a very long presentation.
import type { Slide } from '../model.ts';

const positions = new WeakMap<readonly Slide[], { readonly found: Map<Slide | string, number>; next: number }>();

export function slidePosition(slides: readonly Slide[], which: Slide | string | undefined): number {
  if (which === undefined) return -1;
  let known = positions.get(slides);
  if (!known) positions.set(slides, (known = { found: new Map(), next: 0 }));
  const at = known.found.get(which);
  if (at !== undefined) return at;
  while (known.next < slides.length) {
    const index = known.next++, slide = slides[index]!;
    if (!known.found.has(slide)) known.found.set(slide, index);
    if (!known.found.has(slide.id)) known.found.set(slide.id, index);
    if (slide === which || slide.id === which) return index;
  }
  return -1;
}

export const slideById = (slides: readonly Slide[], id: string | undefined): Slide | undefined => slides[slidePosition(slides, id)];
