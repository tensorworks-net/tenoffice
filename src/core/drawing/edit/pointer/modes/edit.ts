import type { Drawing, Shape } from '../../../model.ts';
import { invertMatrix, transformPoint } from '../../../../paint/scene.ts';
import { frameMatrix } from '../../../geometry/transform.ts';
import { crop, panPicture } from '../../picture.ts';
import { isLocked } from '../../places.ts';
import { addPoint, contoursOf, editPoints, moveControl, movePoint, type Contour, type Node, type NodePlace } from '../../points.ts';
import type { Point } from '../../transform.ts';
import { sizedBy } from '../drag.ts';
import { distance, sidesOf, type Grip, type Mode, type PlacedGrip } from '../grips.ts';

// ---- the points of a shape ----

const isEditable = (drawing: Drawing): drawing is Shape => drawing.type === 'shape' && !drawing.connector && !isLocked(drawing, 'points');

export class PointEditing implements Mode {
  node: NodePlace | undefined;             // the one that was taken last, whose control points are shown: for `removePoint` and the like

  readonly taken: Mode['taken'] = (grip) => { if (grip?.does === 'point') this.node = grip.share === undefined ? grip.place : { ...grip.place, node: grip.place.node + 1 }; };

  readonly grips: Mode['grips'] = ({ drawing, frame }, options) => {
    if (!isEditable(drawing)) return undefined;
    const matrix = frameMatrix(frame), at = (point: Point): Point => transformPoint(matrix, ...point);
    return contoursOf(drawing.geometry, frame.width, frame.height, options).flatMap(({ nodes }, contour) => nodes.flatMap((node, i) => {
      const isHeld = this.node?.contour === contour && this.node.node === i, place = { contour, node: i }, own: PlacedGrip = { grip: { does: 'point', place }, at: at(node.at), ...(isHeld && { isHeld }) };
      const controls = isHeld ? (['in', 'out'] as const).filter((side) => node[side]) : [];
      return [...controls.map((side): PlacedGrip => ({ grip: { does: 'point', place, side }, at: at(node[side]!), from: own.at })), own];
    }));
  };

  // On the outline between two points, a new one.
  readonly gripAt: Mode['gripAt'] = ({ drawing, frame }, at, options) => {
    if (!isEditable(drawing)) return undefined;
    const local = transformPoint(invertMatrix(frameMatrix(frame)), ...at), near = nearestShare(contoursOf(drawing.geometry, frame.width, frame.height, options), local);
    return near && near.away <= options.tolerance ? { does: 'point', place: near.place, share: near.share } : undefined;
  };

  readonly drag: Mode['drag'] = (document, selection, { frame }, grip, _from, to, held, options) => {
    if (grip.does !== 'point') return { ops: [], selection };
    const at = transformPoint(invertMatrix(frameMatrix(frame)), ...to), { place, side, share } = grip;
    return editPoints(document, selection, side ? moveControl(place, side, at, held.straight ? 'symmetric' : held.free ? 'corner' : 'smooth')
      : share === undefined ? movePoint(place, at) : (contours) => movePoint({ ...place, node: place.node + 1 }, at)(addPoint(place, share)(contours)), options);
  };
}

const PARTS = 32;                          // that a curve is looked at in

function nearestShare(contours: readonly Contour[], at: Point): { readonly place: NodePlace; readonly share: number; readonly away: number } | undefined {
  let best: { readonly place: NodePlace; readonly share: number; readonly away: number } | undefined;
  for (const [contour, { nodes, closed }] of contours.entries()) {
    for (const [node, from] of nodes.entries()) {
      const to = nodes[node + 1] ?? (closed && nodes.length > 1 ? nodes[0] : undefined);
      if (!to) continue;
      const on = curve(from.at, from.out ?? from.at, to.in ?? to.at, to.at, !from.out && !to.in);
      for (let i = 1; i < PARTS; i++) {
        const away = distance(on(i / PARTS), at);
        if (away < (best?.away ?? Infinity)) best = { place: { contour, node }, share: i / PARTS, away };
      }
    }
  }
  return best;
}

const curve = (a: Point, b: Point, c: Point, d: Point, isStraight: boolean) => (t: number): Point => {
  const u = 1 - t, at = (i: 0 | 1): number => (isStraight ? a[i] * u + d[i] * t : a[i] * u ** 3 + 3 * b[i] * u * u * t + 3 * c[i] * u * t * t + d[i] * t ** 3);
  return [at(0), at(1)];
};

// ---- the crop of a picture ----

const isCropped = (drawing: Drawing): boolean => drawing.type === 'picture' && !isLocked(drawing, 'crop');

// By its sides it shows more or less of the picture, and between them the picture is moved behind the frame.
export const cropping: Mode = {
  grips: ({ drawing, frame }, options) => (isCropped(drawing) ? sidesOf(frame, options).map(({ handle, at }) => ({ grip: { does: 'crop', handle }, at })) : undefined),
  gripAt: ({ drawing, frame }, at): Grip | undefined => {
    const [x, y] = transformPoint(invertMatrix(frameMatrix(frame)), ...at);
    return isCropped(drawing) && x >= 0 && y >= 0 && x <= frame.width && y <= frame.height ? { does: 'pan' } : undefined;
  },
  drag: (document, selection, _placed, grip, from, to, held, options) => {
    const by: Point = [to[0] - from[0], to[1] - from[1]];
    return grip.does === 'crop' ? crop(document, selection, grip.handle, by, { ...options, ...sizedBy(held) }) : panPicture(document, selection, by, options);
  },
};
