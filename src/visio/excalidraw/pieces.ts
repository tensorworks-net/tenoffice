// Shapes that Excalidraw has no word for, as lines along their outlines: a hexagon, a shape of a stencil, all that is made of
// several outlines. They look like the shape, and are a group.
import { flatten } from '../../core/drawing/geometry/path.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { matrixOnPage, type PageSize } from '../resolve/pages.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { headOf } from '../layout/heads.ts';
import type { Spot } from './elements.ts';
import { inUnits, lookIn, type Props, type Said } from './said.ts';

const FINE = 0.2;                          // points that a line may stay away from a curve
const MOST = 200;                          // outlines of one shape: more are a picture, and nobody would want each by itself

export interface Pieces { readonly all: readonly Said[]; readonly lost?: string; readonly isCut: boolean }

const spread = (spots: readonly Spot[], axis: 0 | 1): readonly [number, number] => spots.reduce<readonly [number, number]>(([least, most], spot) => [Math.min(least, spot[axis]), Math.max(most, spot[axis])], [Infinity, -Infinity]);

export function piecesOf(view: SheetView, page: PageSize, common: Props): Pieces {
  const matrix = matrixOnPage(view, page), { props, lost } = lookIn(view, 'line'), all: Said[] = [], heads = [headOf(view.number('BeginArrow')) ?? null, headOf(view.number('EndArrow')) ?? null] as const;
  let isCut = false;
  for (const { path, filled, lined } of outlinesOf(view, page.scale)) {
    const isSeen = (lined && props['strokeColor'] !== 'transparent') || (filled && props['backgroundColor'] !== 'transparent');
    if (!isSeen) continue;
    for (const { points, closed } of flatten(transformPath(path, matrix), FINE)) {
      if (points.length < 2) continue;
      if (all.length >= MOST) { isCut = true; break; }
      const spots = [...points, ...(closed ? [points[0]!] : [])].map(inUnits), [left, right] = spread(spots, 0), [top, bottom] = spread(spots, 1);
      all.push({
        kind: 'line', place: { x: left, y: top, width: right - left, height: bottom - top, angle: 0 }, spots, curved: false,
        props: { ...common, ...props, ...(!lined && { strokeColor: 'transparent' }), ...(!(filled && closed) && { backgroundColor: 'transparent' }), roundness: null, startArrowhead: closed ? null : heads[0], endArrowhead: closed ? null : heads[1] },
      });
    }
  }
  return { all, ...(lost !== undefined && { lost }), isCut };
}
