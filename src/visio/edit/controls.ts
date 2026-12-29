// The yellow handles of a shape, by which something in it is moved: how round a corner is, where a callout points to. Each is a row
// of the section 'Control', and the formulas of the shape go by it.
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { placeOf } from '../formula/parse.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf, type PageSize } from '../resolve/pages.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { fromPage, toPage } from '../resolve/transform.ts';
import { isGuarded, nothing, plain, putCell, selectShapes, viewAt, type ShapeSelection } from './context.ts';
import { pointInDrawing, pointOnPage } from './frames.ts';

export interface ControlHandle { readonly key: string; readonly at: readonly [x: number, y: number]; readonly tip: string } // `at` on the page

const HIDDEN = 5;                          // from here on its behavior says that it is not to be seen

export const controlsOf = (view: SheetView, page: PageSize): ControlHandle[] => view.rows('Control').flatMap((key) => {
  const number = (cell: string): number => view.number(placeOf(cell, 'Control', key));
  if (number('XCon') >= HIDDEN || view.is('NoCtlHandles')) return [];
  return [{ key, at: pointOnPage(toPage(view, { x: number('X'), y: number('Y') }), page), tip: view.string(placeOf('Prompt', 'Control', key)) }];
});

export function moveControl(drawing: VisioDocument, path: Path, key: string, to: readonly [x: number, y: number]): Edit<ShapeSelection> {
  const view = viewAt(drawing, path), selection = selectShapes(path);
  if (!view?.shape || !view.hasRow('Control', key)) return nothing(selection);
  const draft = new Draft(drawing), inside = fromPage(view, pointInDrawing(to, sizeOf(drawing, view.page.contents)));
  for (const [name, along, value] of [['X', 'Width', inside.x], ['Y', 'Height', inside.y]] as const) {
    const place = placeOf(name, 'Control', key), size = view.number(along), { formula = '' } = view.find(place) ?? {};
    if (isGuarded(view, place)) continue;
    const isPart = size !== 0 && /\b(?:Width|Height)\b/i.test(formula); // it goes on with the shape when that is made larger
    putCell(draft, path, place, { ...plain(value), ...(isPart && { formula: `${along}*${Math.round((value / size) * 1e6) / 1e6}` }) });
  }
  return { ops: draft.ops, selection };
}
