// Going about in a chart without a pointer: from part to part with the arrow keys, as in Excel, and moving or sizing in steps what
// can be dragged. `elementsIn` of chart/paint says what there is.
import type { Edit } from '../../document/op.ts';
import type { Arrow } from '../../drawing/edit/keys.ts';
import { boundsOfElement } from '../paint/hit.ts';
import type { ChartLayout } from '../paint/paint.ts';
import type { ChartPart, ChartSelection } from './context.ts';
import { placePart } from './format.ts';

export { nextPart, ownerOf } from '../touch/parts.ts';

const ARROWS: Readonly<Record<Arrow, readonly [x: number, y: number]>> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

// Moves the selected part a step, or makes it so much wider or lower. `layout` is that of the chart as it is now.
export function stepPart(document: unknown, selection: ChartSelection, layout: ChartLayout, direction: Arrow, { step = 6, grow = false }: { readonly step?: number; readonly grow?: boolean } = {}): Edit<ChartSelection> {
  const { element } = selection, from = element && boundsOfElement(layout, element), [x, y] = ARROWS[direction];
  if (!from) return { ops: [], selection };
  const to = grow ? { ...from, width: Math.max(1, from.width + x * step), height: Math.max(1, from.height + y * step) } : { ...from, x: from.x + x * step, y: from.y + y * step };
  return placePart(document, selection, from, to, layout);
}
