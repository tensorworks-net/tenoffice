// Where shapes are, for the pointer: what is under it, what a line can hold on to there, and what others are aligned with.
import type { Path } from '../../core/document/op.ts';
import { boundsOf, turn, type Point } from '../../core/drawing/edit/transform.ts';
import type { Frame } from '../../core/drawing/model.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { contentsAt, pathTo, type ShapeSelection } from '../edit/context.ts';
import { frameOf, isLine } from '../edit/frames.ts';
import { sitesOf, type EndPlace, type Site } from '../edit/glue.ts';
import type { Contents, VisioDocument } from '../model.ts';
import { hiddenLayers, isHidden, sizeOf, type PageSize } from '../resolve/pages.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';

export interface Standing { readonly path: Path; readonly view: SheetView; readonly frame: Frame; readonly box: Rect; readonly isLine: boolean }

const known = new WeakMap<Contents, { readonly drawing: VisioDocument; readonly all: readonly Standing[] }>();

// The shapes of a page that are in no group and can be seen, from the back to the front.
export function standingOn(drawing: VisioDocument, page: Path): readonly Standing[] {
  const contents = contentsAt(drawing, page);
  if (!contents) return [];
  const before = known.get(contents);
  if (before && (before.drawing === drawing || before.drawing.masters === drawing.masters)) return before.all;
  const sheets = pageSheets(drawing, contents), size = sizeOf(drawing, contents), hidden = hiddenLayers(sheets), all: Standing[] = [];
  for (const [i, view] of sheets.shapes.entries()) {
    if (isHidden(view, hidden) || view.type === 'guide') continue;
    const frame = frameOf(view, size);
    all.push({ path: [...page, 'shapes', i], view, frame, box: boundsOf(frame), isLine: isLine(view) });
  }
  known.set(contents, { drawing, all });
  return all;
}

export function pageOf(drawing: VisioDocument, page: Path): PageSize | undefined {
  const contents = contentsAt(drawing, page);
  return contents && sizeOf(drawing, contents);
}

// Lines that somebody has pulled from the rulers: shapes that are only there to put others against.
export function guidesOn(drawing: VisioDocument, page: Path): { readonly direction: 'horizontal' | 'vertical'; readonly at: number }[] {
  const contents = contentsAt(drawing, page);
  if (!contents) return [];
  const size = sizeOf(drawing, contents);
  return pageSheets(drawing, contents).shapes.filter(({ type }) => type === 'guide').map((view) => {
    const isUpright = Math.abs(Math.sin(view.number('Angle'))) > 0.5; // one that lies has no angle
    return isUpright ? { direction: 'vertical', at: view.number('PinX') * size.scale } : { direction: 'horizontal', at: size.height - view.number('PinY') * size.scale };
  });
}

// ---- what lines hold on to ----

function* everyView(views: readonly SheetView[]): Generator<SheetView> { for (const view of views) { yield view; yield* everyView(view.shapes); } }

const reaches = ({ x, y, width, height, rotation = 0 }: Frame, [px, py]: Point, by: number): boolean => {
  const [dx, dy] = turn([px - x - width / 2, py - y - height / 2], -rotation);
  return Math.abs(dx) <= width / 2 + by && Math.abs(dy) <= height / 2 + by;
};

export interface Holdable { readonly path: Path; readonly view: SheetView; readonly frame: Frame; readonly sites: readonly Site[] }

// The shape at a point that a line can hold on to. Where several are, it is the smallest: one stands on the other.
export function holdableAt(drawing: VisioDocument, page: Path, at: Point, tolerance: number, except?: string): Holdable | undefined {
  const contents = contentsAt(drawing, page);
  if (!contents) return undefined;
  const sheets = pageSheets(drawing, contents), size = sizeOf(drawing, contents), hidden = hiddenLayers(sheets);
  let best: { readonly view: SheetView; readonly frame: Frame; readonly area: number } | undefined;
  for (const view of everyView(sheets.shapes)) {
    if (view.id === except || view.type === 'guide' || isHidden(view, hidden) || isLine(view) || view.id.includes('.')) continue;
    const frame = frameOf(view, size), area = frame.width * frame.height;
    if (reaches(frame, at, tolerance) && (!best || area <= best.area)) best = { view, frame, area };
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
