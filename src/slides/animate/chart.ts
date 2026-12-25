// Charts that come part by part: first what is behind (axes, gridlines, titles and legend), then the series, the categories
// or every point by itself. A chart's scene says of its items what they were drawn for.
import { elementOf, type ChartElement } from '../../core/chart/paint/elements.ts';
import { entryOf } from '../../core/entries.ts';
import { isNowhere, itemBounds, NOWHERE, transformRect, union } from '../../core/paint/bounds.ts';
import type { Item, Rect, Scene } from '../../core/paint/scene.ts';
import { MASKS } from './masks.ts';
import { masked, type shown } from './shown.ts';
import { AT_REST, type Look } from './state.ts';

type Parts = Readonly<Record<string, Look>>;

// As files count: a series and a category by their numbers, all of them as -4, and what is behind them as -3.
const ALL = -4, BEHIND = '-3,-3';

// Lines and areas are one item for all of their points, and so are the lines that join several series.
type Place = { readonly part: string } | { readonly through: readonly Look[] };

function placeOf(element: ChartElement | undefined, parts: Parts): Place {
  const series = element && 'series' in element ? element.series : undefined, point = element && 'point' in element ? element.point : undefined;
  if (series !== undefined) {
    const own = [...(point === undefined ? [] : [`${series},${point}`]), `${series},${ALL}`, ...(point === undefined ? [] : [`${ALL},${point}`])].find((key) => entryOf(parts, key));
    if (own) return { part: own };
    return { through: point === undefined ? pointsOf(parts, (of) => of === series || of === ALL) : [] };
  }
  return element && 'plot' in element ? { through: pointsOf(parts, () => true) } : { part: BEHIND };
}

const pointsOf = (parts: Parts, isWanted: (series: number) => boolean): Look[] =>
  Object.entries(parts).flatMap(([key, look]) => (key !== BEHIND && isWanted(Number.parseInt(key, 10)) ? [look] : []));

const countThere = (looks: readonly Look[]): number => looks.reduce((sum, { visible, opacity }) => sum + (visible ? opacity : 0), 0);

// How far a line has come that goes from the first of these to the last: nowhere yet with only one of them.
function shareOf(looks: readonly Look[]): number {
  if (looks.length < 2) return looks.length ? countThere(looks) : 1;
  return Math.max(0, countThere(looks) - 1) / (looks.length - 1);
}

const fromLeft = (scene: Scene, share: number): Scene => (share <= 0 ? [] : masked(scene, share < 1 ? MASKS.fromLeft(share) : undefined));

// Charts of older kinds are pictures, which come from left to right by as many parts as are there.
export const paintPictureParts = (scene: Scene, parts: Parts): Scene => fromLeft(scene, countThere(Object.values(parts)) / Object.keys(parts).length);

// Where a part is, for effects that go by its own size and place. NOWHERE, if it has no items to itself.
export function chartPartBox(scene: Scene, part: string): Rect {
  let known = boxes.get(scene);
  if (!known) boxes.set(scene, known = new Map());
  let box = known.get(part);
  if (!box) known.set(part, box = findPart(scene, part, { [part]: AT_REST }));
  return box;
}
const boxes = new WeakMap<Scene, Map<string, Rect>>();

const findPart = (scene: Scene, part: string, only: Parts): Rect => scene.map((item): Rect => {
  const element = elementOf(item);
  if (!element && item.type === 'group') { const inner = findPart(item.items, part, only); return item.transform ? transformRect(item.transform, inner) : inner; }
  const place = placeOf(element, only);
  return 'part' in place && place.part === part ? itemBounds(item) : NOWHERE;
}).reduce(union, NOWHERE);

export function paintChartParts(scene: Scene, parts: Parts, show: typeof shown): Scene {
  const items: Item[] = [], bounds = new Map<string, Rect>(), places = new Map<Item, Place>();
  for (const item of scene) {
    const element = elementOf(item);
    if (!element && item.type === 'group') { items.push({ ...item, items: paintChartParts(item.items, parts, show) }); continue; }
    const place = placeOf(element, parts), box = itemBounds(item);
    if ('part' in place && !isNowhere(box)) bounds.set(place.part, union(bounds.get(place.part) ?? box, box));
    places.set(item, place);
    items.push(item);
  }
  return items.flatMap((item): Scene => {
    const place = places.get(item);
    if (!place) return [item];
    if ('through' in place) return fromLeft([item], shareOf(place.through));
    const look = entryOf(parts, place.part), box = bounds.get(place.part);
    return look ? show([item], look, box ?? { x: 0, y: 0, width: 0, height: 0 }, box) : [item];
  });
}
