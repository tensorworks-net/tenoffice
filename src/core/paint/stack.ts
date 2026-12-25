// Pages below one another, as in a window that is scrolled: where each of them is, which are in sight, and what is where the
// pointer is. In CSS pixels, but for places on a page, which are in points.
import type { Rect } from './scene.ts';
import { PIXELS_PER_POINT } from './show.ts';

export interface StackOptions {
  readonly scale?: number;                 // CSS pixels for a point
  readonly gap?: number;                   // between two pages, and around them all
}

export interface PagePoint {
  readonly page: number;
  readonly x: number;
  readonly y: number;
}

export interface PageStack {
  readonly width: number;
  readonly height: number;
  readonly places: readonly Rect[];        // narrower pages are in the middle
  // The numbers of the pages that are to be seen between two heights.
  seen(top: number, bottom: number): number[];
  // Beside the pages, the place on the nearest: whoever drags a selection does not keep to them.
  at(x: number, y: number): PagePoint | undefined;
  // From a place on a page to one in the stack.
  place(point: PagePoint): readonly [x: number, y: number];
}

export function stackPages(pages: readonly { readonly width: number; readonly height: number }[], { scale = PIXELS_PER_POINT, gap = 16 }: StackOptions = {}): PageStack {
  const width = pages.reduce((widest, page) => Math.max(widest, page.width * scale), 0) + 2 * gap, places: Rect[] = [];
  let top = gap;
  for (const page of pages) {
    const size = { width: page.width * scale, height: page.height * scale };
    places.push({ x: (width - size.width) / 2, y: top, ...size });
    top += size.height + gap;
  }
  // The first page that ends below a height.
  const firstBelow = (height: number): number => {
    let low = 0, high = places.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (places[middle]!.y + places[middle]!.height > height) high = middle;
      else low = middle + 1;
    }
    return low;
  };
  return {
    width, height: top, places,
    seen(from, to) {
      const found: number[] = [];
      for (let i = firstBelow(from); i < places.length && places[i]!.y < to; i++) found.push(i);
      return found;
    },
    at(x, y) {
      // Between two pages it is the one above.
      const below = Math.min(firstBelow(y), places.length - 1), page = below > 0 && y < places[below]!.y ? below - 1 : below, place = places[page];
      return place && { page, x: (x - place.x) / scale, y: (y - place.y) / scale };
    },
    place: ({ page, x, y }) => [(places[page]?.x ?? 0) + x * scale, (places[page]?.y ?? 0) + y * scale],
  };
}
