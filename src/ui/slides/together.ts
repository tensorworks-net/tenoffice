// Several people at one presentation: which slide is seen, for somebody else who is to see the same (kit/place.ts), and where the others are on it.
import type { Other } from '../../core/edit/presence.ts';
import { transformRect } from '../../core/paint/bounds.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { isDrawn, isText, type PresentationSelection } from '../../slides/input/index.ts';
import { boundsOf, caretAt, selectionRects } from '../../slides/layout/positions.ts';
import { TEXT } from '../../slides/edit/context.ts';
import type { Box, Seen } from '../kit/others.ts';
import { partsOf } from '../kit/place.ts';
import type { SlidesUi } from './ui.ts';

export interface SlidePlace { readonly slide: string } // its id

export const placeIn = ({ document, index }: SlidesUi): SlidePlace | undefined => { const slide = document.slides[index]; return slide && { slide: slide.id }; };

export function goToPlace(ui: SlidesUi, place: unknown): void {
  const { slide } = partsOf(place), index = ui.document.slides.findIndex(({ id }) => id === slide);
  if (index >= 0) ui.go(index);
}

export function seenIn({ view, sheet, sheetPath = [], document }: SlidesUi, { name, color, selection }: Other<PresentationSelection>): Seen | undefined {
  if (!sheet || !selection || !(isText(selection) || isDrawn(selection))) return undefined;
  const { environment, scale } = view, isHere = (path: readonly unknown[]): boolean => path[0] === sheetPath[0] && path[1] === sheetPath[1];
  const boxOf = ({ x, y, width, height }: Rect): Box => [...view.placeOf([x, y]), width * scale, height * scale];
  if (isDrawn(selection)) {
    const boxes = selection.drawings.flatMap(({ path }) => { const bounds = isHere(path) ? boundsOf(sheet, path) : undefined; return bounds ? [boxOf(bounds)] : []; });
    return boxes[0] && { name, color, at: [boxes[0][0], boxes[0][1]], boxes, isBrief: true };
  }
  const { path } = selection.focus, bounds = isHere(path) ? boundsOf(sheet, path) : undefined;
  if (!bounds) return undefined;
  const caret = caretAt(sheet, selection.focus, environment), boxes = [boxOf(bounds)];
  const marks = TEXT.ranges(document, selection).flatMap((range) => { const { rects = [], matrix } = selectionRects(sheet, range, environment) ?? {}; return matrix ? rects.map((rect) => boxOf(transformRect(matrix, rect))) : []; });
  if (!caret) return { name, color, at: [boxes[0]![0], boxes[0]![1]], boxes, marks, isBrief: true };
  const [x, y] = view.placeOf(caret.from), [, bottom] = view.placeOf(caret.to);
  return { name, color, at: [boxes[0]![0], boxes[0]![1]], boxes, marks, caret: [x, Math.min(y, bottom), Math.abs(bottom - y)], isBrief: true };
}
