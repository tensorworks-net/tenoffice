// A sheet that the browser scrolls, with its own bars and by touch: an element that is as large as the sheet is there for that
// alone, and a window that stays in sight shows what is where it has been scrolled to. In points of the window, from where the part that
// scrolls begins: at the end of the headings and frozen cells. In a sheet from right to left that is on the right: with `dir="rtl"` an
// element begins there too, and `Math.abs(element.scrollLeft)` is how far it has been scrolled.
import type { Sheet } from '../model.ts';
import type { Axis } from './axis.ts';
import type { SheetGeometry } from './geometry.ts';
import type { Scroll, SheetWindow } from './panes.ts';

type Sizes = Pick<SheetGeometry, 'rows' | 'columns'>;
const firstOf = ({ view: { split, frozenRows = 0, frozenColumns = 0 } = {} }: Pick<Sheet, 'view'>) => (split ? { row: 0, column: 0 } : { row: frozenRows, column: frozenColumns });

// Which cell is the first one then.
export function scrollAt({ rows, columns }: Sizes, sheet: Pick<Sheet, 'view'>, x: number, y: number, zoom = 1): Scroll {
  const first = firstOf(sheet), down = along(rows, first.row, y / zoom), across = along(columns, first.column, x / zoom);
  return { row: down.at, dy: down.over, column: across.at, dx: across.over };
}
function along(axis: Axis, first: number, by: number): { readonly at: number; readonly over: number } {
  const place = axis.start(first) + Math.max(0, by), at = Math.max(first, axis.at(place));
  return { at, over: Math.max(0, place - axis.start(at)) };
}

// And how far that is.
export function scrolledTo({ rows, columns }: Sizes, sheet: Pick<Sheet, 'view'>, { row, column, dx = 0, dy = 0 }: Scroll, zoom = 1): { readonly x: number; readonly y: number } {
  const first = firstOf(sheet);
  return { x: (Math.max(0, columns.start(column) - columns.start(first.column)) + dx) * zoom, y: (Math.max(0, rows.start(row) - rows.start(first.row)) + dy) * zoom };
}

// How large the element is to be, window and all: some rows and columns further than there are contents, or than is seen now.
// Nobody wants a scroll bar for a million rows that are empty, and for that many that are not an element cannot be high enough: see
// `ScrollTrack`.
export function extentOf(sheet: Sheet, { geometry: { rows, columns }, panes, cells, zoom }: SheetWindow, more: { readonly rows?: number; readonly columns?: number } = {}): { readonly width: number; readonly height: number } {
  const { bottom, right } = panes.at(-1)!.cells, { used } = sheet.grid;
  const row = Math.min(rows.count - 1, Math.max(used?.bottom ?? 0, bottom) + (more.rows ?? 30)), column = Math.min(columns.count - 1, Math.max(used?.right ?? 0, right) + (more.columns ?? 5));
  return { width: cells.x + columns.end(column) * zoom, height: cells.y + rows.end(row) * zoom };
}

// Browsers have no elements longer than some 17.9 million pixels (Firefox) or 33.6 million (the others), and a million rows at 200 %
// are 42 million. An element that is too short for its sheet stands for all of it nevertheless: near both ends it goes along with
// the sheet, and between them it has less room for as much. That is what a drag of its bar shows. Smaller steps, by wheel, keys or
// touch, move the sheet by as much as the element all the same, and when they are over, the element is put where the sheet is now.
const LONGEST = 7_500_000, ALIKE = 1_000_000; // points
const DRAGGED = 4000;                      // further than that at once, nothing goes but the bar

// One for each sheet and direction that may be that long, for as long as it is shown:
//   const scroll = scrollAt(geometry, sheet, view.scrollLeft / SCALE, track.at(view.scrollTop / SCALE), zoom);
//   element.style.height = `${track.length(extentOf(sheet, window).height) * SCALE}px`;
//   view.addEventListener('scrollend', () => { view.scrollTop = track.settled() * SCALE; });
export class ScrollTrack {
  #whole = 0;
  #at = 0;                                 // where the element was scrolled to
  #place = 0;                              // and the sheet

  // How long the element is to be for so much.
  length(whole: number): number {
    this.#whole = whole;
    return Math.min(whole, LONGEST);
  }

  // How far the sheet has been scrolled, when the element has been so far.
  at(y: number): number {
    const by = y - this.#at;
    if (!this.#isShort) this.#place = y;
    else if (Math.abs(by) > DRAGGED) this.#place = bent(y, LONGEST, this.#whole);
    else if (Math.abs(by) > 0.5) this.#place = Math.min(Math.max(0, this.#place + by), this.#whole);
    else return this.#place;               // it was put there, as exactly as the screen can show it
    this.#at = y;
    return this.#place;
  }

  // Where the element is to be scrolled to for the sheet to be there.
  to(place: number): number {
    this.#place = place;
    return (this.#at = this.#isShort ? bent(place, this.#whole, LONGEST) : place);
  }

  // And for it to stay where it is.
  settled = (): number => this.to(this.#place);

  get #isShort(): boolean {
    return this.#whole > LONGEST;
  }
}

// From a place in one length to that in another.
function bent(place: number, from: number, to: number): number {
  if (place <= ALIKE) return place;
  if (place >= from - ALIKE) return place + to - from;
  return ALIKE + (place - ALIKE) * (to - 2 * ALIKE) / (from - 2 * ALIKE);
}
