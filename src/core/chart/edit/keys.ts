// Going about in a chart without a pointer: from part to part with the arrow keys, as in Excel, and moving or sizing in steps what
// can be dragged. `elementsIn` of chart/paint says what there is.
import type { Edit } from '../../document/op.ts';
import type { Arrow } from '../../drawing/edit/keys.ts';
import { equal } from '../../equal.ts';
import { boundsOfElement } from '../paint/hit.ts';
import type { ChartLayout } from '../paint/paint.ts';
import type { ChartElement } from '../paint/elements.ts';
import type { ChartPart, ChartSelection } from './context.ts';
import { placePart } from './format.ts';

// What a part belongs to: a point to its series, an entry to the legend, a title to its axis.
export function ownerOf(part: ChartPart): ChartPart {
  if ('series' in part) return { element: 'series', series: part.series };
  if ('axis' in part) return { element: 'axis', axis: part.axis };
  return part.element === 'legendEntry' ? { element: 'legend' } : part;
}

// Up and down lead from one to the next of those that belong to none, left and right through everything.
export function nextPart(elements: readonly ChartElement[], from: ChartPart | undefined, direction: Arrow): ChartElement | undefined {
  const groups = [...Map.groupBy(elements, (element) => JSON.stringify(ownerOf(element))).values()].map((members) =>
    members.toSorted((a, b) => Number(!equal(a, ownerOf(a))) - Number(!equal(b, ownerOf(b)))));
  const all = groups.flat(), by = direction === 'down' || direction === 'right' ? 1 : -1, through = direction === 'left' || direction === 'right';
  const at = from ? all.findIndex((element) => equal(element, from)) : -1, group = from ? groups.findIndex((members) => equal(ownerOf(members[0]!), ownerOf(from))) : -1;
  if (group < 0) return through || by > 0 ? all.at(by > 0 ? 0 : -1) : groups.at(-1)?.[0];
  if (through && at >= 0) return all[(at + by + all.length) % all.length];
  const first = groups[group]![0]!;
  return by < 0 && !equal(first, from) ? first : groups[(group + by + groups.length) % groups.length]![0];
}

const ARROWS: Readonly<Record<Arrow, readonly [x: number, y: number]>> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

// Moves the selected part a step, or makes it so much wider or lower. `layout` is that of the chart as it is now.
export function stepPart(document: unknown, selection: ChartSelection, layout: ChartLayout, direction: Arrow, { step = 6, grow = false }: { readonly step?: number; readonly grow?: boolean } = {}): Edit<ChartSelection> {
  const { element } = selection, from = element && element.element !== 'labels' ? boundsOfElement(layout, element) : undefined, [x, y] = ARROWS[direction];
  if (!from) return { ops: [], selection };
  const to = grow ? { ...from, width: Math.max(1, from.width + x * step), height: Math.max(1, from.height + y * step) } : { ...from, x: from.x + x * step, y: from.y + y * step };
  return placePart(document, selection, from, to, layout);
}
