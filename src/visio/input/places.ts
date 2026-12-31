// Where shapes are, for the pointer: what is under it, what a line can hold on to there, and what others are aligned with.
import { samePath, type Path } from '../../core/document/op.ts';
import { boundsOf, turn, type Point } from '../../core/drawing/edit/transform.ts';
import type { Frame } from '../../core/drawing/model.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { contentsAt, isLocked, pathTo, type ShapeSelection } from '../edit/context.ts';
import { frameOf, isLine } from '../edit/frames.ts';
import { sitesOf, type EndPlace, type Site } from '../edit/glue.ts';
import type { VisioDocument } from '../model.ts';
import { hiddenLayers, isHidden, layerAllows, layersOf, sizeOf, type PageSize } from '../resolve/pages.ts';
import { pageSheets, type PageSheets, type SheetView } from '../resolve/sheets.ts';

export interface Standing { readonly path: Path; readonly view: SheetView; readonly frame: Frame; readonly box: Rect; readonly isLine: boolean }

const known = new WeakMap<PageSheets, { readonly page: Path; readonly all: readonly Standing[] }>();

// The shapes of a page that are in no group and can be seen, from the back to the front.
export function standingOn(drawing: VisioDocument, page: Path): readonly Standing[] {
  const contents = contentsAt(drawing, page);
  if (!contents) return [];
  const sheets = pageSheets(drawing, contents), before = known.get(sheets);
  if (before && samePath(before.page, page)) return before.all;
  const size = sizeOf(drawing, contents), hidden = hiddenLayers(sheets), all: Standing[] = [];
  for (const view of sheets.shapes) {
    if (view.index === undefined || isHidden(view, hidden) || view.type === 'guide') continue;
    const frame = frameOf(view, size);
    all.push({ path: [...page, 'shapes', view.index], view, frame, box: boundsOf(frame), isLine: isLine(view) });
  }
  known.set(sheets, { page, all });
  return all;
}

// Tab, Select All and layer selection need only paths. On a large page
// evaluating every frame here is far more work than checking the flags.
const selectable = new WeakMap<PageSheets, { readonly page: Path; readonly paths: readonly Path[] }>();
export function selectableOn(drawing: VisioDocument, page: Path, layer?: string): readonly Path[] {
  const contents = contentsAt(drawing, page);
  if (!contents) return [];
  const sheets = pageSheets(drawing, contents), before = layer === undefined && selectable.get(sheets);
  if (before && samePath(before.page, page)) return before.paths;
  const hidden = hiddenLayers(sheets), paths: Path[] = [];
  for (const view of sheets.shapes) {
    if (view.index === undefined || view.type === 'guide' || isHidden(view, hidden) || isLocked(view, 'Select')) continue;
    if (layer === undefined || layersOf(view).includes(layer)) paths.push([...page, 'shapes', view.index]);
  }
  if (layer === undefined) selectable.set(sheets, { page, paths });
  return paths;
}

export function pageOf(drawing: VisioDocument, page: Path): PageSize | undefined {
  const contents = contentsAt(drawing, page);
  return contents && sizeOf(drawing, contents);
}

// Lines that somebody has pulled from the rulers: shapes that are only there to put others against.
export function guidesOn(drawing: VisioDocument, page: Path): { readonly direction: 'horizontal' | 'vertical'; readonly at: number }[] {
  const contents = contentsAt(drawing, page);
  if (!contents) return [];
  const size = sizeOf(drawing, contents), sheets = pageSheets(drawing, contents);
  let hidden: ReadonlySet<string> | undefined;
  return sheets.shapes.filter((view) => view.type === 'guide' && layerAllows(view, 'Snap') && !isHidden(view, hidden ??= hiddenLayers(sheets))).map((view) => {
    const isUpright = Math.abs(Math.sin(view.number('Angle'))) > 0.5; // one that lies has no angle
    return isUpright ? { direction: 'vertical', at: view.number('PinX') * size.scale } : { direction: 'horizontal', at: size.height - view.number('PinY') * size.scale };
  });
}

// ---- what lines hold on to ----

interface Candidate { readonly view: SheetView; readonly frame: Frame; readonly area: number }
const candidates = new WeakMap<PageSheets, readonly Candidate[]>();
function holdableShapes(sheets: PageSheets, size: PageSize): readonly Candidate[] {
  const known = candidates.get(sheets);
  if (known) return known;
  const all: Candidate[] = [], hidden = hiddenLayers(sheets);
  const visit = (views: readonly SheetView[]): void => {
    for (const view of views) {
      if (view.index === undefined || view.type === 'guide' || isHidden(view, hidden) || !layerAllows(view, 'Glue')) continue;
      if (!isLine(view)) {
        const frame = frameOf(view, size);
        all.push({ view, frame, area: frame.width * frame.height });
      }
      if (view.shapes.length) visit(view.shapes);
    }
  };
  visit(sheets.shapes);
  candidates.set(sheets, all);
  return all;
}

const reaches = ({ x, y, width, height, rotation = 0 }: Frame, [px, py]: Point, by: number): boolean => {
  if (!rotation) return px >= x - by && px <= x + width + by && py >= y - by && py <= y + height + by;
  const [dx, dy] = turn([px - x - width / 2, py - y - height / 2], -rotation);
  return Math.abs(dx) <= width / 2 + by && Math.abs(dy) <= height / 2 + by;
};

export interface Holdable { readonly path: Path; readonly view: SheetView; readonly frame: Frame; readonly sites: readonly Site[] }

// The shape at a point that a line can hold on to. Where several are, it is the smallest: one stands on the other.
export function holdableAt(drawing: VisioDocument, page: Path, at: Point, tolerance: number, except?: string): Holdable | undefined {
  const contents = contentsAt(drawing, page);
  if (!contents) return undefined;
  const sheets = pageSheets(drawing, contents), size = sizeOf(drawing, contents);
  let best: Candidate | undefined;
  for (const one of holdableShapes(sheets, size)) {
    if (one.view.id !== except && (!best || one.area <= best.area) && reaches(one.frame, at, tolerance)) best = one;
  }
  const path = best && pathTo(drawing, page, best.view.id);
  return best && path && { path, view: best.view, frame: best.frame, sites: sitesOf(best.view, size) };
}

// A connection point that is near, or else the shape as a whole; where there is none, just the place.
export function endAt({ view, sites }: Holdable, at: Point, reach: number): EndPlace {
  let near: Site | undefined, best = reach;
  for (const site of sites) { const away = Math.hypot(site.at[0] - at[0], site.at[1] - at[1]); if (away <= best) { best = away; near = site; } }
  return { shape: view.id, ...(near && { site: near.key }) };
}

// ---- groups ----

// The groups that a shape is in, from the outermost, and itself.
export const wayTo = (path: Path): Path[] => { const all: Path[] = []; for (let end = 4; end <= path.length; end += 2) all.push(path.slice(0, end)); return all; };

export const isIn = ({ shapes }: ShapeSelection, path: Path): boolean => shapes.some(({ path: own }) => own.length <= path.length && own.every((key, i) => key === path[i]));
