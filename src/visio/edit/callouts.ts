// Callouts: shapes that say something about another one and stay with it. They have a line to it, whose end `settled` keeps at
// its edge.
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { EMPTY_TEXT } from '../../core/text/text.ts';
import { placeOf } from '../formula/parse.ts';
import type { Cell, VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { RELATION, relationsIn, structureOf } from '../resolve/relations.ts';
import { activeLayerCells } from './carry.ts';
import { contentsAt, newId, nothing, plain, putCell, selectShapes, viewAt, type ShapeSelection } from './context.ts';
import { setFrame } from './frames.ts';
import { putLook, type ShapeLook } from './look.ts';
import { newShape } from './make.ts';
import { related } from './refs.ts';
import { stylesIn, type Made } from './shapes.ts';
import { boxOf } from './structure.ts';

export interface NewCallout {
  readonly text?: string;
  readonly at?: readonly [x: number, y: number]; // of its top left corner. Default: above the shape and to the right
  readonly width?: number;
  readonly height?: number;
  readonly look?: ShapeLook;
}

const LOOK: ShapeLook = { fill: { type: 'solid', color: { rgb: 'FFF8DC' } }, line: { fill: { type: 'solid', color: { rgb: '7F7F7F' } }, width: 0.75 } };
const beside = (formula: string): Cell => ({ value: 0, formula });

export function addCallout(drawing: VisioDocument, target: Path, { text = '', at, width = 108, height = 36, look }: NewCallout = {}): Made {
  const page = target.slice(0, 2), contents = contentsAt(drawing, page), view = viewAt(drawing, target);
  if (!contents || !view?.shape) throw new RangeError(`There is no shape at ${target.join('/')}`);
  const draft = new Draft(drawing), id = newId(contents), shape = newShape(id, { x: 0, y: 0, width, height, text }, stylesIn(draft)), box = boxOf(view, sizeOf(drawing, contents)), path = [...page, 'shapes', contents.shapes.length];
  const [x, y] = at ?? [box.x + box.width + 18, box.y - height - 18], flags = shape.sections['Geometry1']!.cells!;
  draft.insert([...page, 'shapes'], contents.shapes.length, [{
    // The editor selects the label as part of inserting the callout, even when it starts blank.
    ...shape, name: `Callout.${id}`, text: shape.text ?? EMPTY_TEXT,
    cells: { ...shape.cells, ...activeLayerCells(drawing, page), ObjType: plain(4), DisplayLevel: plain(25000), ShapePlaceStyle: plain(15), Relationships: related(new Map([[RELATION.target, [view.id]]])) },
    sections: {
      ...shape.sections,
      User: { rows: { msvStructureType: { cells: { Value: { value: 'Callout', unit: 'STR' } } }, msvShapeCategories: { cells: { Value: { value: 'DoNotContain', unit: 'STR' } } }, msvSDTargetIntersection: { cells: { Value: { value: 'PNT(0,0)', unit: 'PNT', formula: 'PNT(0,0)' } } } } },
      Control: { rows: { [HANDLE]: { cells: { X: plain(0), Y: plain(0), XDyn: beside(`Controls.${HANDLE}`), YDyn: beside(`Controls.${HANDLE}.Y`), XCon: plain(0), YCon: plain(0), CanGlue: plain(1), Prompt: { value: 'What it is about' } } } } },
      // From the nearest place of its edge
      Geometry2: { cells: { ...flags, NoFill: plain(1) }, rows: { 1: { type: 'MoveTo', cells: { X: beside(`BOUND(Controls.${HANDLE},0,FALSE,0,Width)`), Y: beside(`BOUND(Controls.${HANDLE}.Y,0,FALSE,0,Height)`) } }, 2: { type: 'LineTo', cells: { X: beside(`Controls.${HANDLE}`), Y: beside(`Controls.${HANDLE}.Y`) } } } },
    },
  }]);
  setFrame(draft, path, { x, y, width, height });
  putLook(draft, path, viewAt(draft.document, path)!, { ...LOOK, ...look });
  return { ops: draft.ops, selection: selectShapes(path), ids: [id] };
}
export const HANDLE = 'Association';       // the row of its yellow handle

// Another shape for a callout to be about, by its number, or none: then it points to nothing any more and stays where it is.
export function attachCallout(drawing: VisioDocument, path: Path, to: string | undefined): Edit<ShapeSelection> {
  const view = viewAt(drawing, path), selection = selectShapes(path);
  if (!view?.shape || structureOf(view) !== 'callout' || to === view.id) return nothing(selection);
  if (to !== undefined && !view.page.get(to)) throw new RangeError(`There is no shape ${to} on the page`);
  const draft = new Draft(drawing), relations = new Map(relationsIn(view.shape.cells['Relationships']));
  if (to === undefined) relations.delete(RELATION.target); else relations.set(RELATION.target, [to]);
  putCell(draft, path, placeOf('Relationships'), related(relations));
  return { ops: draft.ops, selection };
}
