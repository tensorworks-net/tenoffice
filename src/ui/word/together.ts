// Several people at one text: what of it is seen, for somebody else who is to see the same (kit/place.ts), and where the others are in it.
import type { Other } from '../../core/edit/presence.ts';
import { PIXELS_PER_POINT } from '../../core/paint/show.ts';
import { transformPoint, type Matrix, type Rect } from '../../core/paint/scene.ts';
import { areaOf, isDrawn, placeOf, selectedRects, type ScrolledPlace, type WordSelection } from '../../word/input/index.ts';
import { around, type Box, type Seen } from '../kit/others.ts';
import { numberIn, partsOf, zoomLike } from '../kit/place.ts';
import type { WordUi } from './ui.ts';

export type WordPlace = ScrolledPlace & {
  readonly zoom?: number;                  // not on a phone, where lines are as long as it is wide
  readonly width?: number;                 // so much of a page is seen from side to side, in points
};

const GAP = 16;                            // pixels beside a page

export function placeIn({ view, zoom }: WordUi): WordPlace | undefined {
  const { place, shown: { layout: { pages: [page] } } } = view.pages;
  return place && { ...place, y: Math.round(place.y), ...(!view.isNarrow && page && { zoom: zoom.now, width: Math.round(Math.min(page.width, view.scroller.clientWidth / view.scale)) }) };
}

export function goToPlace(ui: WordUi, place: unknown): void {
  const parts = partsOf(place), block = numberIn(parts['block'], 0, 1e9), row = numberIn(parts['row'], 0, 1e9), y = numberIn(parts['y'], -1e6, 1e6), zoom = numberIn(parts['zoom'], 0.1, 10), width = numberIn(parts['width'], 1, 1e5), { view } = ui;
  if (block === undefined || y === undefined) return;
  if (zoom && width && !view.isNarrow) zoomLike(ui.zoom, zoom, (view.scroller.clientWidth - 2 * GAP) / PIXELS_PER_POINT, width);
  view.pages.goTo({ block: Math.floor(block), ...(row && { row: Math.floor(row) }), y });
  view.now();
}

export function seenIn({ view }: WordUi, { name, color, selection }: Other<WordSelection>): Seen | undefined {
  if (!selection) return undefined;
  const { shown } = view.pages, { layout, seen } = shown, { scale } = view;
  const boxOn = (page: number, matrix: Matrix, { x, y, width, height }: Rect): Box => {
    const [left, top] = shown.place({ page, x: 0, y: 0 }), corners = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([across, down]): Box => [...transformPoint(matrix, across!, down!), 0, 0]);
    const [a, b, wide, high] = around(corners);
    return [left + a * scale, top + b * scale, wide * scale, high * scale];
  };
  if (isDrawn(selection)) {
    const boxes = selection.drawings.flatMap(({ path }) => {
      const area = areaOf(layout, path.slice(0, path.lastIndexOf('drawing') + 1));
      return area && seen.some(({ index }) => index === area.page) ? [boxOn(area.page, area.matrix, { x: 0, y: 0, width: area.frame.width, height: area.frame.height })] : [];
    });
    return boxes[0] && { name, color, at: [boxes[0][0], boxes[0][1]], boxes, isBrief: true };
  }
  const place = placeOf(layout, selection, seen), marks = selectedRects(layout, selection, seen).flatMap(({ page, matrix, rects }) => rects.map((rect) => boxOn(page, matrix, rect)));
  if (!place) return marks[0] && { name, color, at: [marks[0][0], marks[0][1]], marks, isBrief: true };
  const [x, y] = shown.place(place);
  return { name, color, at: [x, y], marks, caret: [x, y, place.height * scale], isBrief: true };
}
