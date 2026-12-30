// What somebody sees of a document, told to others who are to see the same: `ui.place` is plain data, `ui.onPlace` is called when it is
// another, and `ui.goToPlace(place)` goes there, in whatever document of the same history. Their window may have another size. Then they see
// all of the width that is seen there, and as large as it is there if there is room for that.
import type { Zoom } from './zoom.ts';

export class PlaceTeller {
  #said = '';
  told: (() => void) | undefined;
  tell(place: unknown): void {
    if (!this.told) { this.#said = ''; return; }
    const said = JSON.stringify(place);
    if (said === this.#said) return;
    this.#said = said;
    this.told();
  }
}

const LEAST = 0.4;                         // smaller than that nobody can read it
// As large as somebody else sees it, if so much of its width fits into this window: `width` is that at 1.
export function zoomLike(zoom: Zoom, wanted: number, room: number, width: number): void {
  const next = Math.max(Math.min(LEAST, wanted), Math.min(wanted, room / Math.max(1, width)));
  if (Math.abs(next / zoom.now - 1) > 0.005) zoom.set(next);
}

// Of what has come from elsewhere, what is a number between two.
export const numberIn = (value: unknown, least: number, most: number): number | undefined => (typeof value === 'number' && value >= least && value <= most ? value : undefined);
export const partsOf = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {});
