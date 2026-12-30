// What is seen of a drawing, for somebody else who is to see the same: the page, and what part of it (kit/place.ts).
import { numberIn, partsOf } from '../kit/place.ts';
import { PIXELS_PER_POINT } from '../../core/paint/show.ts';
import type { ChartUi } from './ui.ts';

export interface ChartPlace {
  readonly page: string;                   // its id
  readonly x: number;                      // points on it
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const FAR = 1e7;

export function placeIn({ sheet, view }: ChartUi): ChartPlace {
  const { x, y, width, height } = view.seen, near = (value: number): number => Math.round(value * 10) / 10;
  return { page: sheet?.id ?? '', x: near(x), y: near(y), width: near(width), height: near(height) };
}

// All that they see is seen here, whatever shape the two windows have.
export function goToPlace(ui: ChartUi, place: unknown): void {
  const { page, ...rest } = partsOf(place), [x, y] = [rest['x'], rest['y']].map((value) => numberIn(value, -FAR, FAR)), [width, height] = [rest['width'], rest['height']].map((value) => numberIn(value, 1, FAR));
  const index = ui.document.pages.findIndex(({ id }) => id === page);
  if (index < 0 || x === undefined || y === undefined || width === undefined || height === undefined) return;
  if (index !== ui.index) ui.go(index);
  const { seen, scale } = ui.view;
  ui.zoom.set(Math.min(seen.width / width, seen.height / height) * scale / PIXELS_PER_POINT);
  ui.view.show({ x, y, width, height });
}
