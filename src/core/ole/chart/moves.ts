// How far a text was moved from where it would be. Pos says it in units that depend on what the text is of; we have parts of
// the chart's size, to the right and down. (As measured in files of Excel's, whose Text records say where it had put them.)
import type { ManualLayout } from '../../chart/model.ts';
import { PARTS } from './looks.ts';
import { CATEGORY_AXIS, POINTS, TITLE, VALUE_AXIS } from './records.ts';

export interface PlotSpace {
  readonly width: number;                  // within the axes, in parts of the chart
  readonly height: number;
  readonly kind: 'upright' | 'lying' | 'pie' | 'radar'; // lying: categories go up
  readonly isFar?: boolean;                // of the axes at the other side
}
type Offsets = readonly [x: number, y: number];

const LABEL_RADIUS = 1.3;                  // of the middle of a label outside of a pie, where the pie's is 1
const isAxis = (what: number): boolean => what === VALUE_AXIS || what === CATEGORY_AXIS;
const hasSides = (what: number, { kind }: PlotSpace): boolean => (what === VALUE_AXIS) === (kind === 'upright'); // or is at the bottom

// `angle` is where the middle of the slice is that a label is of, in degrees.
export function moveOf(what: number, [x, y]: Offsets, space: PlotSpace | undefined, angle?: number): ManualLayout | undefined {
  if (!x && !y) return undefined;
  if (what === TITLE) return { x: x / PARTS, y: y / PARTS };
  if (!space || (what !== POINTS && !isAxis(what))) return undefined;
  const { kind } = space, width = space.width / 1000, height = space.height / 1000;
  if (kind === 'pie') {
    if (what !== POINTS || angle === undefined) return undefined;
    const at = (degrees: number, radius: number): Offsets =>
      [Math.sin((degrees * Math.PI) / 180) * radius * 500, -Math.cos((degrees * Math.PI) / 180) * radius * 500];
    const from = at(angle, LABEL_RADIUS), to = at(angle + x, LABEL_RADIUS + y / 1000);
    return { x: (to[0] - from[0]) * width, y: (to[1] - from[1]) * height };
  }
  if (kind === 'radar') return what === POINTS ? { x: (x * width) / 2, y: (y * height) / 2 } : undefined;
  if (what === POINTS) return kind === 'lying' ? { x: -y * width, y: -x * height } : { x: x * width, y: y * height };
  // The title of an axis: so far towards the plot, and so far along the axis
  const inwards = space.isFar ? -x : x;
  return hasSides(what, space) ? { x: inwards * width, y: -y * height } : { x: y * width, y: -inwards * height };
}

// The opposite. What an edge is given for has no offset, nor have the labels of a pie.
export function offsetsOf(what: number, layout: ManualLayout | undefined, space: PlotSpace | undefined): Offsets {
  if (!layout || layout.xEdge || layout.yEdge) return [0, 0];
  const { x = 0, y = 0 } = layout, whole = ([a, b]: Offsets): Offsets => [Math.round(a) || 0, Math.round(b) || 0];
  if (what === TITLE) return whole([x * PARTS, y * PARTS]);
  if (!space?.width || !space.height || (what !== POINTS && !isAxis(what)) || space.kind === 'pie') return [0, 0];
  const right = (x * 1000) / space.width, down = (y * 1000) / space.height;
  if (space.kind === 'radar') return what === POINTS ? whole([right * 2, down * 2]) : [0, 0];
  if (what === POINTS) return whole(space.kind === 'lying' ? [-down, -right] : [right, down]);
  const inwards = space.isFar ? -1 : 1;
  return whole(hasSides(what, space) ? [right * inwards, -down] : [-down * inwards, right]);
}
