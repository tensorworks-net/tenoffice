// LibreOffice's pies and rings, and where the labels of their slices go.
import type { Point } from '../../../drawing/geometry/path.ts';
import type { Item, Rect } from '../../../paint/scene.ts';
import type { LabelPosition } from '../../model.ts';
import type { PlotView } from '../data.ts';
import { paintLabel, pointLabel, type PointLabel } from '../labels.ts';
import type { Kit } from '../look.ts';
import { drawRound as drawAsExcel, drawSlice, isWithin, onCircle, slicesOf, wayOut, type Slice } from '../round.ts';
import { besidePoint, mm } from './units.ts';

const FROM_RIM = mm(150);                  // to a label on either side of it
const WITHIN = 0.975;                      // of the radius: how far the corner of a label may reach that is best placed inside
const TRIAL = 1 / 2.2;

interface Placed {
  readonly slice: Slice;
  readonly found: PointLabel;
  readonly at: Point;
}

export function drawRound(plots: readonly PlotView[], area: Rect, kit: Kit): Item[] {
  return plots.flatMap((plot) => drawOne(plot, area, kit));
}

function drawOne(plot: PlotView, area: Rect, kit: Kit): Item[] {
  const { type, firstAngle = 0, threeD } = plot.plot;
  if (type === 'ofPie' || threeD) return drawAsExcel([plot], area, kit);
  const shown = type === 'pie' ? plot.series.slice(0, 1) : plot.series, isRing = type === 'doughnut', isSet = kit.chart.plotArea?.layout?.width !== undefined;
  // The hole of a ring is as wide as each of its series, whatever a file from elsewhere says.
  const drawn = (radius: number, center: Point): { readonly slices: readonly Slice[]; readonly labels: readonly Placed[] } => {
    const outer = radius / (1 + wayOut(shown)), wide = outer / Math.max(shown.length + (isRing ? 1 : 0), 1), hole = isRing ? wide : 0;
    const slices = shown.flatMap((view, i) => slicesOf(view, view.points, firstAngle, center, hole + i * wide, hole + (i + 1) * wide, i === shown.length - 1));
    return { slices, labels: slices.flatMap((slice) => placeOf(slice, kit)) };
  };
  let radius = Math.min(area.width, area.height) / 2, center: Point = [area.x + area.width / 2, area.y + area.height / 2];
  // Labels outside make the pie smaller, and move it aside for those that are only on one side. How much they need LibreOffice finds
  // out with a pie of less than half the size, whose labels may be outside where those of the real one are not.
  if (!isSet) {
    const trial = radius * TRIAL, over = { left: 0, right: 0, top: 0, bottom: 0 };
    for (const { at: [x, y], found: { label } } of drawn(trial, center).labels) {
      over.left = Math.max(over.left, center[0] - trial - x);
      over.right = Math.max(over.right, x + label.width - center[0] - trial);
      over.top = Math.max(over.top, center[1] - trial - y);
      over.bottom = Math.max(over.bottom, y + label.height - center[1] - trial);
    }
    const left = (size: number, before: number, after: number): number => Math.max(2 * (size - radius) - before - after, size / 3) / 2;
    center = [center[0] + (over.left - over.right) / 2, center[1] + (over.top - over.bottom) / 2];
    radius = Math.min(left(area.width, over.left, over.right), left(area.height, over.top, over.bottom));
  }
  const all = drawn(radius, center);
  return [...all.slices.flatMap((slice) => drawSlice(slice, kit)), ...all.labels.flatMap(({ slice, found, at }) => paintLabel(found, at, slice, () => onCircle(slice.center, slice.outer, middleOf(slice)), kit))];
}

const middleOf = ({ from, to }: Slice): number => (from + to) / 2;

function placeOf(slice: Slice, kit: Kit): Placed[] {
  const found = pointLabel(slice.view, slice.point, kit, slice.share), angle = middleOf(slice);
  if (!found) return [];
  const { look: { position }, label } = found, { center, inner, outer } = slice, usual: LabelPosition = inner > 0 ? 'center' : position ?? 'bestFit';
  const beside = (radius: number, inwards: boolean): Point => besidePoint(onCircle(center, radius, angle), angle, label, inwards);
  const inside = usual === 'bestFit' ? fitting(slice, label, angle) : undefined;
  const at = usual === 'center' ? middleAt(slice, (inner + outer) / 2, label, angle) : inside ?? (usual === 'insideEnd' || usual === 'insideBase' ? beside(outer - FROM_RIM, true) : beside(outer + FROM_RIM, false));
  return [{ slice, found, at }];
}

function middleAt({ center }: Slice, radius: number, { width, height }: PointLabel['label'], angle: number): Point {
  const [x, y] = onCircle(center, radius, angle);
  return [x - width / 2, y - height / 2];
}

// As far out as its corners stay on the pie, if they are within the slice there. The ray through the middle of the slice goes through
// the side of the label that faces the center: at 45 degrees through the corner, and the straighter it is, the nearer to the middle.
function fitting(slice: Slice, { width, height }: PointLabel['label'], angle: number): Point | undefined {
  const { center, outer } = slice, [dx, dy] = onCircle([0, 0], 1, angle), w = width / 2, h = height / 2, isSteep = Math.abs(dy) > Math.abs(dx), tilt = Math.atan(Math.abs(isSteep ? dx / dy : dy / dx)) / (Math.PI / 4);
  const far: Point = [Math.sign(dx) * w, Math.sign(dy) * h], facing: Point = isSteep ? [-far[0] * tilt, -far[1]] : [-far[0], -far[1] * tilt]; // from the middle of the label
  const across = far[0] - facing[0], down = far[1] - facing[1], along = dx * across + dy * down, room = (outer * WITHIN) ** 2 - across ** 2 - down ** 2;
  if (room <= 0) return undefined;
  const distance = Math.sqrt(along ** 2 + room) - along, x = dx * distance - facing[0], y = dy * distance - facing[1];
  return isWithin(slice, [x, y], w, h) ? [center[0] + x - w, center[1] + y - h] : undefined;
}
