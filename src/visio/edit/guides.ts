// Ruler guides are stored as ordinary ShapeSheets. They have no printed outline,
// but other shapes can refer to a guide's pins and angle by sheet ID.
import { samePath, type Edit, type Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import { cells } from '../blank.ts';
import { placeOf } from '../formula/parse.ts';
import type { VisioDocument, VisioShape } from '../model.ts';
import { hiddenLayers, isHidden, layerAllows, sizeOf } from '../resolve/pages.ts';
import { pageSheets, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { activeLayerCells } from './carry.ts';
import { contentsAt, isGuarded, isLocked, newId, nothing, rounded, selectShapes, viewAt, type ShapeSelection } from './context.ts';
import { pointInDrawing, pointOnPage } from './frames.ts';
import { setByHand } from './redirect.ts';
import { stylesIn, type Made } from './shapes.ts';

export interface Guide {
  readonly id: string;
  readonly path: Path;
  readonly direction: 'horizontal' | 'vertical' | 'point' | 'angled';
  readonly at: Point; // page points from the top left
  readonly angle: number; // clockwise in radians
  readonly snap: boolean;
  readonly movable: boolean;
  readonly removable: boolean;
}

function directionOf(view: SheetView): Guide['direction'] {
  // Visio 5 line guides have a width but no Geometry section. A point
  // has neither extent nor line. A collapsed InfiniteLine is still a line.
  if (!view.shape?.sections['Geometry1'] && view.number('Width', -1) === 0 && view.number('Height', -1) === 0) return 'point';
  const angle = view.number('Angle');
  if (Math.abs(Math.sin(angle)) < 1e-8) return 'horizontal';
  if (Math.abs(Math.cos(angle)) < 1e-8) return 'vertical';
  return 'angled';
}

const allows = (view: SheetView, direction: Guide['direction'], axis: 'X' | 'Y'): boolean =>
  direction !== (axis === 'X' ? 'horizontal' : 'vertical') && !isLocked(view, 'Move' + axis) && !isGuarded(view, 'Pin' + axis);

const known = new WeakMap<PageSheets, { readonly page: Path; readonly guides: readonly Guide[] }>();

// Visible guides can be locked, or available for alignment without snapping.
export function guidesIn(drawing: VisioDocument, page: Path): readonly Guide[] {
  const contents = contentsAt(drawing, page);
  if (!contents) return [];
  const sheets = pageSheets(drawing, contents), before = known.get(sheets);
  if (before && samePath(before.page, page)) return before.guides;
  const size = sizeOf(drawing, contents), guides: Guide[] = [];
  let hidden: ReadonlySet<string> | undefined;
  for (const view of sheets.shapes) {
    if (view.type !== 'guide' || view.index === undefined || isHidden(view, hidden ??= hiddenLayers(sheets)) || view.is(placeOf('NoShow', 'Geometry1'))) continue;
    const direction = directionOf(view);
    guides.push({
      id: view.id, path: [...page, 'shapes', view.index], direction, angle: -view.number('Angle'),
      at: pointOnPage({ x: view.number('PinX'), y: view.number('PinY') }, size),
      snap: layerAllows(view, 'Snap') && !view.is(placeOf('NoSnap', 'Geometry1')),
      movable: allows(view, direction, 'X') || allows(view, direction, 'Y'), removable: !isLocked(view, 'Delete'),
    });
  }
  known.set(sheets, { page, guides });
  return guides;
}

// The native line extends infinitely in either direction even on a scaled
// floor plan. The short side of the page supplies its initial local width.
export function addGuide(drawing: VisioDocument, page: Path, direction: Exclude<Guide['direction'], 'angled'>, at: Point): Made {
  const contents = contentsAt(drawing, page);
  if (!contents) throw new RangeError(`There is no page at ${page.join('/')}`);
  if (!at.every(Number.isFinite)) throw new RangeError('A guide needs a finite position');
  const draft = new Draft(drawing), id = newId(contents), size = sizeOf(drawing, contents), { x, y } = pointInDrawing(at, size);
  const width = direction === 'point' ? 0 : rounded(Math.min(size.width, size.height) / size.scale);
  const style = drawing.styles.find((one) => one.id === drawing.settings?.guideStyle)?.id ?? stylesIn(draft)('4');
  const shape: VisioShape = {
    id, type: 'guide', lineStyle: style, fillStyle: style, textStyle: style,
    cells: {
      ...cells({ PinX: rounded(x), PinY: rounded(y), Width: width, Height: 0, Angle: direction === 'vertical' ? Math.PI / 2 : 0, FlipX: 0, FlipY: 0, ResizeMode: 0 }),
      LocPinX: { value: width / 2, formula: 'Width*0.5' }, LocPinY: { value: 0, formula: 'Height*0.5' }, ...activeLayerCells(drawing, page),
    },
    sections: direction === 'point' ? {} : {
      Geometry1: {
        cells: cells({ NoFill: 1, NoLine: 0, NoShow: 0, NoSnap: 0, NoQuickDrag: 0 }),
        rows: { 1: { type: 'InfiniteLine', cells: {
          X: { value: 0, formula: 'Width*0' }, Y: { value: 0, formula: 'Height*0.5' },
          A: { value: width, unit: 'DL', formula: 'IF(Width>0,Width,1DL)' }, B: { value: 0, unit: 'DL', formula: 'Height*0.5' },
        } } },
      },
    },
  };
  draft.insert([...page, 'shapes'], 0, [shape]);
  return { ops: draft.ops, selection: selectShapes(), ids: [id] };
}

// Dragging along a line need not move its pin. In particular, do not
// rewrite a formula on the other axis, even when the pointer strays.
export function moveGuide(drawing: VisioDocument, path: Path, at: Point): Edit<ShapeSelection> {
  const view = viewAt(drawing, path), selection = selectShapes();
  if (path.length !== 4 || view?.type !== 'guide' || !at.every(Number.isFinite)) return nothing(selection);
  const draft = new Draft(drawing), { x, y } = pointInDrawing(at, sizeOf(drawing, view.page.contents)), direction = directionOf(view);
  for (const [axis, value] of [['X', rounded(x)], ['Y', rounded(y)]] as const) {
    const name = 'Pin' + axis;
    if (allows(view, direction, axis) && value !== rounded(view.number(name))) setByHand(draft, path, view, name, { value });
  }
  return { ops: draft.ops, selection };
}
