// What is at a point of a chart, and where a part of it is: for selecting, and for drawing around what is selected.
import { distanceTo, flatten, isInside, type Point } from '../../drawing/geometry/path.ts';
import { itemBounds, NOWHERE, isNowhere, transformRect, union } from '../../paint/bounds.ts';
import { IDENTITY, invertMatrix, multiply, transformPoint, type GroupItem, type Item, type Matrix, type Paint, type Rect } from '../../paint/scene.ts';
import { equal } from '../../equal.ts';
import type { ChartPart } from '../touch/parts.ts';
import { boxOf, elementOf, type ChartElement } from './elements.ts';
import type { ChartLayout } from './paint.ts';

// These are hit anywhere in their box, also between their letters and lines.
const BOXES: ReadonlySet<ChartElement['element']> = new Set(['title', 'legend', 'legendEntry', 'axis', 'axisTitle', 'axisUnits', 'label', 'trendlineLabel', 'dataTable'] as const);

// What was painted last is found first. `tolerance` is how far off a line one may be, in points.
export const hitTest = ({ scene }: ChartLayout, x: number, y: number, tolerance = 3): ChartElement | undefined => hitItems(scene, [x, y], tolerance, undefined);

function hitItems(items: readonly Item[], point: Point, tolerance: number, within: ChartElement | undefined): ChartElement | undefined {
  for (const item of items.toReversed()) {
    const own = elementOf(item) ?? within, found = item.type === 'group' ? hitGroup(item, point, tolerance, own) : isOn(item, point, tolerance) ? own : undefined;
    if (found) return found;
  }
  return undefined;
}

function hitGroup(group: GroupItem, point: Point, tolerance: number, own: ChartElement | undefined): ChartElement | undefined {
  const inner = group.transform ? transformPoint(invertMatrix(group.transform), ...point) : point;
  if (group.clip && !isInside(flatten(group.clip), inner)) return undefined;
  return hitItems(group.items, inner, tolerance, own) ?? (own && BOXES.has(own.element) && isIn(itemBounds(group), point) ? own : undefined);
}

function isOn(item: Exclude<Item, GroupItem>, point: Point, tolerance: number): boolean {
  if (item.type !== 'path') return isIn(itemBounds(item), point);
  const lines = flatten(item.path);
  if (item.fill && isSeen(item.fill) && isInside(lines, point, item.rule)) return true;
  return item.stroke !== undefined && distanceTo(lines, point) <= Math.max(tolerance, item.stroke.width / 2);
}

const isSeen = (paint: Paint): boolean => paint.type !== 'solid' || paint.color[3] > 0;
const isIn = ({ x, y, width, height }: Rect, [px, py]: Point): boolean => px >= x && py >= y && px <= x + width && py <= y + height;

// The box around everything that was drawn for a part, or its own if it has one. All of a series is asked for without a `point`.
export function boundsOfElement({ scene, legend }: ChartLayout, element: ChartPart): Rect | undefined {
  if (element.element === 'legend') return legend;
  const wanted = (own: ChartElement): boolean => equal(own, element) || (own.element === 'series' && element.element === 'series' && element.point === undefined && own.series === element.series)
    || (own.element === 'label' && element.element === 'labels' && own.series === element.series);
  const around = (items: readonly Item[], matrix: Matrix): Rect => items.reduce((bounds, item) => {
    const own = elementOf(item);
    if (own && wanted(own)) return union(bounds, transformRect(matrix, boxOf(item) ?? itemBounds(item)));
    return item.type === 'group' ? union(bounds, around(item.items, item.transform ? multiply(matrix, item.transform) : matrix)) : bounds;
  }, NOWHERE);
  const found = around(scene, IDENTITY);
  return isNowhere(found) ? undefined : found;
}

// Everything that is there to be selected, each once, from back to front: for a list to choose from, and for the arrow
// keys. All of a series comes before its points.
export function elementsIn({ scene, legend }: ChartLayout): ChartElement[] {
  const found = new Map<string, ChartElement>();
  const add = (element: ChartElement): void => { const key = JSON.stringify(element); if (!found.has(key)) found.set(key, element); };
  const look = (items: readonly Item[]): void => {
    for (const item of items) {
      const own = elementOf(item);
      if (own?.element === 'series') add({ element: 'series', series: own.series });
      if (own && (own.element !== 'legend' || legend)) add(own);
      if (item.type === 'group') look(item.items);
    }
  };
  look(scene);
  return [...found.values()];
}
