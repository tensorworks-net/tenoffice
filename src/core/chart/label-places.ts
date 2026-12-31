// Where the labels of points may be, by the kind of plot. OpenDocument knows no such limits, and other programs write what they like.
import type { DataLabels, LabelPosition, Plot, PlotType } from './model.ts';

const POSITIONS: Readonly<Partial<Record<PlotType, readonly LabelPosition[]>>> = {
  bar: ['center', 'insideBase', 'insideEnd', 'outsideEnd'], line: ['bottom', 'center', 'left', 'right', 'top'], scatter: ['bottom', 'center', 'left', 'right', 'top'], bubble: ['bottom', 'center', 'left', 'right', 'top'],
  pie: ['bestFit', 'center', 'insideEnd', 'outsideEnd'], ofPie: ['bestFit', 'center', 'insideEnd', 'outsideEnd'], waterfall: ['center', 'insideBase', 'insideEnd', 'outsideEnd'], funnel: ['center', 'insideBase', 'insideEnd', 'outsideEnd'],
  stock: ['bottom', 'center', 'left', 'right', 'top'], radar: ['outsideEnd'], histogram: ['center', 'insideBase', 'insideEnd', 'outsideEnd'], boxWhisker: ['bottom', 'center', 'left', 'right', 'top'],
};
// Office takes a file for damaged that says of a label that it is where labels of this kind cannot be.
// A 3D pie, including one with exploded slices, has the same positions as a flat pie.
export const canStand = ({ type, grouping, threeD }: Partial<Plot>, position: LabelPosition): boolean =>
  (!threeD || type === 'pie') && (POSITIONS[type!] ?? []).includes(position)
  && !(position === 'outsideEnd' && type === 'bar' && (grouping === 'stacked' || grouping === 'percentStacked'));

// The labels without the places that they cannot have: they are where they usually are.
export function placeable(labels: DataLabels, plot: Partial<Plot>): DataLabels {
  const isRight = ({ position }: { readonly position?: LabelPosition }): boolean => position === undefined || canStand(plot, position), all = Object.entries(labels.points ?? {});
  if (isRight(labels) && all.every(([, one]) => isRight(one))) return labels;
  const right = <T extends { readonly position?: LabelPosition }>(one: T): T | Omit<T, 'position'> => { const { position: _, ...rest } = one; return isRight(one) ? one : rest; };
  return { ...right(labels), ...(labels.points && { points: Object.fromEntries(all.map(([i, one]) => [i, right(one)])) }) };
}
