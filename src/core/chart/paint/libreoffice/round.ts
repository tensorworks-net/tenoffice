// LibreOffice's pies and rings, and where the labels of their slices go.
import type { Point } from '../../../drawing/geometry/path.ts';
import type { Item, Rect } from '../../../paint/scene.ts';
import type { LabelPosition } from '../../model.ts';
import type { PlotView } from '../data.ts';
import { paintLabel, pointLabel, type PointLabel } from '../labels.ts';
import type { Kit } from '../look.ts';
import { drawRound as drawAsExcel, drawSlice, onCircle, slicesOf, wayOut, type Slice } from '../round.ts';
import { besidePoint, mm } from './units.ts';

const FROM_RIM = mm(150);                  // to a label on either side of it
const WITHIN = 0.975;                      // of the radius: how far the corner of a label may reach that is best placed inside
const ROUNDS = 4;

interface Placed {
  readonly slice: Slice;
  readonly found: PointLabel;
  readonly at: Point;
}

export function drawRound(plot: PlotView, area: Rect, kit: Kit): Item[] {
  const { type, firstAngle = 0, holeSize = 50, threeD } = plot.plot;
  if (type === 'ofPie' || threeD) return drawAsExcel(plot, area, kit);
  const shown = type === 'pie' ? plot.series.slice(0, 1) : plot.series, isRing = type === 'doughnut', isSet = kit.chart.plotArea?.layout?.width !== undefined;
  // The hole of a ring is as wide as two of its series, so to speak: LibreOffice draws one after the other from there, the first outside.
  const drawn = (radius: number, center: Point): { readonly slices: readonly Slice[]; readonly labels: readonly Placed[] } => {
    const outer = radius / (1 + wayOut(shown)), hole = isRing ? (outer * holeSize) / 100 : 0, wide = (outer - hole) / Math.max(shown.length, 1);
    const slices = shown.flatMap((view, i) => slicesOf(view, view.points, firstAngle, center, hole + i * wide, hole + (i + 1) * wide, i === shown.length - 1));
    return { slices, labels: slices.flatMap((slice) => placeOf(slice, kit)) };
  };
  let radius = Math.min(area.width, area.height) / 2, center: Point = [area.x + area.width / 2, area.y + area.height / 2], all = drawn(radius, center);
  // Labels outside make the pie smaller until they have room as well, and move it aside for those that are only on one side.
  if (!isSet) for (let round = 0; round < ROUNDS; round++) {
    const reach = { left: radius, right: radius, top: radius, bottom: radius };
    for (const { at: [x, y], found: { label } } of all.labels) {
      reach.left = Math.max(reach.left, center[0] - x);
      reach.right = Math.max(reach.right, x + label.width - center[0]);
      reach.top = Math.max(reach.top, center[1] - y);
      reach.bottom = Math.max(reach.bottom, y + label.height - center[1]);
    }
    const over = Math.max(reach.left + reach.right - area.width, reach.top + reach.bottom - area.height);
    radius = Math.max(radius - Math.max(over, 0) / 2, Math.min(area.width, area.height) / 6);
    center = [area.x + Math.max(reach.left, Math.min(area.width / 2, area.width - reach.right)), area.y + Math.max(reach.top, Math.min(area.height / 2, area.height - reach.bottom))];
    all = drawn(radius, center);
    if (over <= 0) break;
  }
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

// As far out as its corners stay on the pie, if they are within the slice there.
function fitting(slice: Slice, label: PointLabel['label'], angle: number): Point | undefined {
  const [dx, dy] = onCircle([0, 0], 1, angle), w = label.width / 2, h = label.height / 2, along = Math.abs(dx) * w + Math.abs(dy) * h, rim = slice.outer * WITHIN;
  const middle = Math.sqrt(along ** 2 + rim ** 2 - w ** 2 - h ** 2) - along, half = (slice.to - slice.from) / 2;
  if (!(middle > 0)) return undefined;
  const [x, y] = onCircle([0, 0], middle, angle);
  const isWithin = half >= 90 || [[x - w, y - h], [x + w, y - h], [x - w, y + h], [x + w, y + h]].every(([cx, cy]) => Math.abs(((((Math.atan2(cx!, -cy!) * 180) / Math.PI - angle) % 360) + 540) % 360 - 180) <= half);
  return isWithin ? middleAt(slice, middle, label, angle) : undefined;
}
