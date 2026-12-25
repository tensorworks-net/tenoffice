// Maps. The shapes of the regions are in the file if Excel saved it. Where they are not, every region is a tile in a
// grid, with its name, its value and the color it would have on the map.
import { luminance, resolveColor, toHex, type Color, type Rgba } from '../../color.ts';
import { rectPath, type Item, type PathCommand, type Rect } from '../../paint/scene.ts';
import { geographyOf, projectionOf, type Geography, type Place } from '../geography.ts';
import type { Legend, Regions, Series } from '../model.ts';
import { rangeOf } from '../scale.ts';
import { nameOf, valueText, type PlotView, type SeriesView } from './data.ts';
import type { ChartElement } from './elements.ts';
import { labelsOf } from './labels.ts';
import type { LegendBox } from './legend.ts';
import { combine, draw, tagged, together, type Kit } from './look.ts';
import { numbersOf } from './statistics.ts';
import { fontOf, layoutLabel, textWidth } from './text.ts';

export function drawMap({ series: [view] }: PlotView, area: Rect, kit: Kit): Item[] {
  if (!view) return [];
  const geography = geographyOf(view.series.regions);
  return geography?.regions.length ? drawRegions(view, geography, area, kit) : drawTiles(view, area, kit);
}

const count = ({ categories, values }: Series): number => Math.max(categories?.values.length ?? 0, values?.values.length ?? 0);
const saidOf = (view: SeriesView, i: number, kit: Kit): string => {
  const { series } = view, labels = labelsOf(view), value = labels?.showValue === false ? '' : valueText(series.values, i, undefined, kit.environment);
  return [labels?.showCategory === false ? '' : series.categories?.values[i] ?? '', value].filter(Boolean).join('\n');
};

// ---- as a map ----

const FINEST = 0.3, EDGE = 0.5;            // steps that are not drawn, and the width of the line between regions, in points
const OWNERS = 5.5;                        // the size of the letters that say whose map it is

function drawRegions(view: SeriesView, { regions, found, projection, attribution, owners }: Geography, area: Rect, kit: Kit): Item[] {
  const { series } = view, points = new Map<string, number>(), look = looksOf(view, kit);
  for (let i = 0; i < count(series); i++) {
    const id = series.regions?.entities?.values[i] ?? found.get(String(series.categories?.values[i]));
    if (id !== undefined && id !== null) points.set(String(id), i);
  }
  const every = regions.flatMap(({ rings }) => rings.flat()), project = projectionOf(projection, boundsOf(every));
  const [west, top, east, bottom] = boundsOf(every.map(project)), scale = Math.min(area.width / (east - west || 1), area.height / (bottom - top || 1));
  const left = area.x + (area.width - (east - west) * scale) / 2, high = area.y + (area.height - (bottom - top) * scale) / 2;
  const place = (at: Place): readonly [number, number] => { const [x, y] = project(at); return [left + (x - west) * scale, high + (y - top) * scale]; };

  const labels: Item[] = [], font = fontOf(kit.font, labelsOf(view)?.font), names = series.regions?.labels ?? (labelsOf(view) ? 'bestFit' : 'none');
  const shapes = regions.flatMap(({ id, rings }) => {
    const paths = rings.map((ring) => outline(ring.map(place))), point = points.get(id), path = paths.flat();
    const source: ChartElement | undefined = point === undefined ? undefined : { element: 'series', series: view.index, point };
    if (point !== undefined && names !== 'none') {
      const largest = paths.reduce((most, one) => (one.length > most.length ? one : most), []), ends = largest.flatMap((command) => (command[0] === 'Z' ? [] : [[command[1], command[2]] as Place]));
      const [x1, y1, x2, y2] = boundsOf(ends), label = layoutLabel(saidOf(view, point, kit), font, kit.environment, { width: Math.max(area.width / 6, x2 - x1) });
      if (names === 'all' || (label.width <= x2 - x1 && label.height <= y2 - y1)) labels.push(...tagged(label.paint((x1 + x2 - label.width) / 2, (y1 + y2 - label.height) / 2), { element: 'label', series: view.index, point }));
    }
    return draw(kit, path, look(point), { box: area, ...(source && { source }) });
  });
  const credits = layoutLabel([attribution, owners.length ? `© ${owners.join(', ')}` : ''].filter(Boolean).join('\n'), { ...kit.font, size: OWNERS }, kit.environment, { width: area.width, align: 'right' });
  return [...shapes, ...labels, ...credits.paint(area.x + area.width - credits.width, area.y + area.height - credits.height)];
}

function boundsOf(places: Iterable<readonly [number, number]>): [number, number, number, number] {
  const bounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of places) {
    bounds[0] = Math.min(bounds[0], x);
    bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x);
    bounds[3] = Math.max(bounds[3], y);
  }
  return bounds;
}

// Coasts have thousands of points and islands by the thousand: what would be too small to see is left out.
function outline(points: readonly (readonly [number, number])[]): PathCommand[] {
  const path: PathCommand[] = [];
  let [x, y] = [Infinity, Infinity];
  for (const [px, py] of points) {
    if (Math.abs(px - x) < FINEST && Math.abs(py - y) < FINEST) continue;
    path.push([path.length ? 'L' : 'M', px, py]);
    [x, y] = [px, py];
  }
  return path.length < 3 ? [] : [...path, ['Z']];
}

// ---- as tiles ----

const GAP = 2, SHAPE = 1.6;                // between tiles, and how much wider they are than high

function drawTiles(view: SeriesView, area: Rect, kit: Kit): Item[] {
  const all = count(view.series), look = looksOf(view, kit);
  const columns = Math.min(all, Math.max(1, Math.round(Math.sqrt((all * area.width) / area.height / SHAPE)))), rows = Math.ceil(all / columns);
  const width = area.width / columns, height = Math.min(area.height / rows, width), top = area.y + (area.height - rows * height) / 2;
  return Array.from({ length: all }, (_, i) => {
    const box = { x: area.x + (i % columns) * width, y: top + Math.floor(i / columns) * height, width: width - GAP, height: height - GAP };
    const { fill } = look(i), dark = fill?.type === 'solid' && luminance(resolveColor(fill.color, kit.environment.colors)) < 0.35;
    const font = fontOf(kit.font, dark ? { color: { theme: 'bg1' } } : undefined, labelsOf(view)?.font), label = layoutLabel(saidOf(view, i, kit), font, kit.environment, { width: box.width - 4 });
    return tagged([
      ...draw(kit, rectPath(box), look(i), { box }),
      ...(label.height <= box.height ? label.paint(box.x + (box.width - label.width) / 2, box.y + (box.height - label.height) / 2) : []),
    ], { element: 'series', series: view.index, point: i });
  }).flat();
}

// ---- colors ----

const EMPTY: Color = { theme: 'bg1', changes: [['lumMod', 0.88]] }; // a region without a value
const LOW: Color = { theme: 'accent1', changes: [['lumMod', 0.2], ['lumOff', 0.8]] };
const MIDDLE: Color = { theme: 'accent1', changes: [['lumMod', 0.6], ['lumOff', 0.4]] };
const HIGH: Color = { theme: 'accent1', changes: [['lumMod', 0.75]] };

const isGrouped = ({ regions }: Series): boolean => regions?.colorNames !== undefined;
export const groupsOf = ({ regions }: Series): string[] => [...new Set(regions?.colorNames?.values.flatMap((name) => (name === null ? [] : [String(name)])))];

function looksOf({ series }: SeriesView, kit: Kit): (point: number | undefined) => ReturnType<typeof combine> {
  const groups = groupsOf(series), color = scaleOf(series, kit)?.color;
  return (point) => {
    const value = point === undefined ? null : series.values?.values[point], group = point === undefined ? null : series.regions?.colorNames?.values[point];
    const own = isGrouped(series) ? (group === null || group === undefined ? EMPTY : kit.auto.color(groups.indexOf(String(group)), groups.length)) : typeof value === 'number' && color ? color(value) : EMPTY;
    const auto = { fill: { type: 'solid', color: own }, line: { width: EDGE, fill: { type: 'solid', color: { theme: 'bg1' } } } } as const;
    return point === undefined ? auto : combine(combine(auto, series), series.points?.[point]);
  };
}

interface ColorScale {
  readonly stops: readonly { readonly value: number; readonly color: Rgba }[];
  color(value: number): Color;
}

// Between two or three colors, which stand for the lowest value, one in the middle and the highest, or for given ones.
function scaleOf({ regions, values }: Series, kit: Kit): ColorScale | undefined {
  const range = rangeOf(numbersOf(values?.values)), given: NonNullable<Regions['colors']> = regions?.colors ?? [];
  if (!range) return undefined;
  const { min: least, max: most } = range, usual = given.length > 2 ? [LOW, MIDDLE, HIGH] : [LOW, HIGH];
  const stops = usual.map((color, i) => {
    const { color: own, at } = given[i] ?? {}, part = i / (usual.length - 1);
    const value = at === undefined || at === 'extreme' ? least + (most - least) * part : 'number' in at ? at.number : least + ((most - least) * at.percent) / 100;
    return { value, color: resolveColor(own ?? color, kit.environment.colors) };
  });
  return {
    stops,
    color(value) {
      const next = stops.findIndex((stop) => value <= stop.value), to = stops[next < 0 ? stops.length - 1 : Math.max(next, 1)]!, from = stops[stops.indexOf(to) - 1]!;
      const part = Math.min(1, Math.max(0, (value - from.value) / (to.value - from.value || 1)));
      const mix = (i: 0 | 1 | 2): number => from.color[i] + (to.color[i] - from.color[i]) * part;
      return { rgb: toHex([mix(0), mix(1), mix(2), 1]) };
    },
  };
}

// ---- the legend ----

const BAR = 7, LONG = 66, ASIDE = 4.5, PADDING = 6; // a bar with the colors: how thick and long, and how far from its texts

// What a map colored by value has for a legend: its name, and a bar from the highest value down to the lowest.
export function scaleLegend(legend: Legend, plots: readonly PlotView[], kit: Kit): LegendBox | undefined {
  const [view] = plots[0]?.plot.type === 'map' ? plots[0].series : [];
  const scale = view && !isGrouped(view.series) ? scaleOf(view.series, kit) : undefined;
  if (!view || !scale) return undefined;
  const font = fontOf(kit.font, kit.auto.fonts.legend, legend.font), upright = legend.position !== 'top' && legend.position !== 'bottom', { stops } = scale, low = stops[0]!.value, high = stops.at(-1)!.value;
  const text = (said: string) => layoutLabel(said, font, kit.environment, { width: kit.width / 4, align: 'left' });
  const shown = (value: number): string => valueText({ ...view.series.values, values: [value] }, 0, undefined, kit.environment);
  const name = text(nameOf(view.series)), least = text(shown(low)), most = text(shown(high)), space = textWidth(' ', font, kit.environment) + ASIDE;
  const fill = {
    type: 'gradient', angle: upright ? -90 : 0, stops: stops.map(({ value, color }) => ({ at: (value - low) / (high - low || 1), color: { rgb: toHex(color) } })),
  } as const;
  const paintAll = (box: Rect, items: readonly Item[]): Item[] => [together([...draw(kit, rectPath(box), combine({}, legend), { box }), ...items], { element: 'legend' })];
  const bar = (box: Rect): Item[] => draw(kit, rectPath(box), { fill, line: { fill: { type: 'none' } } }, { box });
  if (upright) {
    const height = name.height + ASIDE + most.height / 2 + LONG + least.height / 2;
    return {
      width: 2 * PADDING + Math.max(name.width, BAR + ASIDE + Math.max(least.width, most.width)), height,
      paint(box) {
        const x = box.x + PADDING, y = box.y + (box.height - height) / 2, from = y + name.height + ASIDE + most.height / 2;
        return paintAll(box, [
          ...name.paint(x, y), ...bar({ x, y: from, width: BAR, height: LONG }),
          ...most.paint(x + BAR + ASIDE, from - most.height / 2), ...least.paint(x + BAR + ASIDE, from + LONG - least.height / 2),
        ]);
      },
    };
  }
  const parts = [name.width + space, least.width + ASIDE, LONG + ASIDE, most.width], width = parts.reduce((sum, part) => sum + part, 2 * PADDING);
  return {
    width, height: Math.max(name.height, BAR),
    paint(box) {
      const middle = box.y + box.height / 2, [a = 0, b = 0, c = 0] = parts, x = box.x + PADDING + (box.width - width) / 2;
      return paintAll(box, [
        ...name.paint(x, middle - name.height / 2), ...least.paint(x + a, middle - least.height / 2), ...bar({ x: x + a + b, y: middle - BAR / 2, width: LONG, height: BAR }),
        ...most.paint(x + a + b + c, middle - most.height / 2),
      ]);
    },
  };
}
