// Moving a drawing that floats beside the text with the keys. All else that keys do with drawings is in core/drawing/edit/keys.ts, to
// be done by way of `inText`, with `drawingPaths` for Tab to go through.
import { get, samePath, type Edit } from '../../core/document/op.ts';
import { nudge } from '../../core/drawing/edit/arrange.ts';
import type { Arrow, StepOptions } from '../../core/drawing/edit/keys.ts';
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import { transformPoint } from '../../core/paint/scene.ts';
import { inText, objectOf, setAnchor } from '../edit/drawings.ts';
import { drawingsOn } from '../layout/hits.ts';
import type { WordLayout } from '../layout/layout.ts';
import { caret } from '../layout/positions.ts';
import type { AnchorPosition, InlineDrawing } from '../model.ts';

const isFree = ({ offset, align, percent }: AnchorPosition): boolean => offset !== undefined || (align === undefined && percent === undefined);

// One that stands in the line goes nowhere. One that is in the middle of the page, say, has no distance that could be changed: that
// is told from where it is seen.
export function nudgeDrawing(layout: WordLayout, selection: DrawingSelection, direction: Arrow, options: StepOptions = {}): Edit<DrawingSelection> {
  const { document } = layout, [first, ...more] = selection.drawings, object = first && objectOf(document, first.path);
  const step = (): Edit<DrawingSelection> => inText(document, selection, (document, selection) => nudge(document, selection, direction, options));
  if (!object || more.length || !samePath(first.path, [...object, 'drawing'])) return step(); // several, or some in a group
  const page = caret(layout, { path: object.slice(0, -1), offset: object.at(-1) as number })?.page;
  const area = page === undefined ? undefined : [...drawingsOn(layout, page)].find(({ path }) => samePath(path, first.path));
  if (!area || area.inline) return { ops: [], selection };
  const side = direction === 'left' || direction === 'right' ? 'x' : 'y', anchor = (get(document, object) as InlineDrawing).anchor;
  if (!anchor || isFree(anchor[side])) return step();
  const { matrix, frame: { width, height } } = area, [x, y] = transformPoint(matrix, width / 2, height / 2), by = (options.step ?? 6) * (direction === 'left' || direction === 'up' ? -1 : 1);
  return setAnchor(document, selection, { [side]: { relativeTo: 'page', offset: (side === 'x' ? x - width / 2 : y - height / 2) + by } });
}
