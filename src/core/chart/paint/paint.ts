// Draws charts. `layoutChart` gives the scene with what its parts were drawn for (elements.ts), `paintChart` only the
// scene, which is what frames in documents want.
import { rectPath, type Item, type PathData, type Rect, type Scene } from '../../paint/scene.ts';
import { entriesInto, shownCategories, withoutHidden } from '../filter.ts';
import type { Chart, PlotType } from '../model.ts';
import type { Arrangement } from './arrange.ts';
import { automatic, modern } from './automatic.ts';
import { isContour } from './axes.ts';
import { drawCartesian, isCartesian } from './cartesian.ts';
import { drawCube, isCube } from './cube-plots.ts';
import { plotViews, type PlotView } from './data.ts';
import { boxOf, elementOf, inBox, isNewer, type ChartElement } from './elements.ts';
import { environmentOf, type ChartEnvironment } from './environment.ts';
import { drawSunburst, drawTreemap } from './hierarchy.ts';
import { combine, draw, type Kit } from './look.ts';
import { drawRadar } from './radar.ts';
import { EXCEL } from './rules.ts';
import { isRound } from './series-look.ts';
import { drawContour } from './surface.ts';
import { drawShapes } from './shapes.ts';
import { fontOf } from './text.ts';
import { sameText } from './texts.ts';
import { paintTitle } from './titles.ts';

export interface ChartLayout {
  readonly width: number;
  readonly height: number;
  readonly scene: Scene;
  readonly legend?: Rect;                  // its box, which is larger than what is drawn in it
}

const ROUNDING = 10;

// What a chart was painted with last, and what came of it.
interface Painted {
  readonly width: number;
  readonly height: number;
  readonly environment: ChartEnvironment;
  readonly pictures: ReadonlyMap<string, ReturnType<NonNullable<ChartEnvironment['images']>>>; // the sizes it was told
  readonly scene: Scene;
}
const painted = new WeakMap<Chart, Painted>();

// The same scene as before while nothing that it was painted from has changed. Moving a chart, or typing beside one, does
// not paint it again.
export function paintChart(chart: Chart, width: number, height: number, environment: ChartEnvironment): Scene {
  const before = painted.get(chart), { images } = environment;
  if (before && before.width === width && before.height === height && looksTheSame(chart, before, environment)) return before.scene;
  const pictures = new Map<string, ReturnType<NonNullable<typeof images>>>();
  const asked = images && ((id: string) => { const size = images(id); pictures.set(id, size); return size; });
  const { scene } = layoutChart(chart, width, height, { ...environment, ...(asked && { images: asked }) });
  painted.set(chart, { width, height, environment, pictures, scene });
  return scene;
}

// All that the chart itself asks for. Shapes drawn on it may use everything there is.
const ASKED = ['fonts', 'theme', 'formatNumber', 'libreOffice', 'maps', 'transparentCharts'] as const satisfies readonly (keyof ChartEnvironment)[];

function looksTheSame({ shapes }: Chart, { environment, pictures }: Painted, now: ChartEnvironment): boolean {
  const { colors: before, images: _, ...rest } = environment, { colors, images, ...others } = now;
  return (shapes?.length ? isSame(rest, others) : ASKED.every((key) => rest[key] === others[key])) && isSame(before ?? {}, colors ?? {})
    && [...pictures].every(([id, size]) => isSame(size ?? {}, images?.(id) ?? {}));
}

const isSame = <T extends object>(a: T, b: T): boolean => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => a[key as keyof T] === b[key as keyof T]);

// What everything in a chart is drawn with.
export function kitOf(chart: Chart, width: number, height: number, given: ChartEnvironment): Kit {
  const rules = (chart.rules === 'libreOffice' && given.libreOffice?.LIBREOFFICE) || EXCEL, { measures, text } = rules, own = environmentOf(chart, given), environment = text ? { ...own, text, fonts: text.fonts(own.fonts) } : own;
  const usual = chart.plots.some(isNewer) ? modern(given.transparentCharts, chart.styleSheet) : automatic(chart.style, environment.theme, given.transparentCharts), auto = measures ? { ...usual, measures } : usual;
  return { chart, environment, auto, rules, width, height, font: fontOf({ ...auto.fonts.all, color: auto.text }, chart.font) };
}

export function layoutChart(chart: Chart, width: number, height: number, given: ChartEnvironment): ChartLayout {
  if (!(width > 0 && height > 0)) return { width, height, scene: [] };
  const left = shownCategories(chart);
  if (left) return filtered(chart, left, (shown) => layoutChart(shown, width, height, given));
  const kit = kitOf(chart, width, height, given), { auto } = kit;
  const plots = plotViews(chart), arrangement = kit.rules.arrange(plots, kit), { title, legend } = arrangement;
  const area: Rect = { x: 0, y: 0, width, height };
  return {
    width, height, ...(legend && { legend: legend.at }),
    scene: [
      ...draw(kit, chart.roundedCorners ? roundedPath(area, Math.min(ROUNDING, width / 4, height / 4)) : rectPath(area), combine(auto.area, chart.area), { box: area, source: { element: 'chart' } }),
      ...drawPlots(plots, arrangement, kit),
      ...(title ? paintTitle(title.box, title.at.x, title.at.y, { element: 'title' }, kit).scene : []),
      ...(legend ? legend.box.paint(legend.at) : []),
      ...drawShapes(kit),
    ],
  };
}

// Drawn without the categories that are hidden, but what was drawn for a point says which of all it is.
function filtered(chart: Chart, left: readonly number[], drawn: (shown: Chart) => ChartLayout): ChartLayout {
  const shown = withoutHidden(chart, left), layout = drawn(shown), entries = entriesInto(chart, shown, (index) => left[index]);
  const renamed = (source: ChartElement): ChartElement => {
    if (source.element === 'legendEntry') return { ...source, entry: entries(source.entry) ?? source.entry };
    return 'point' in source && source.point !== undefined ? { ...source, point: left[source.point] ?? source.point } : source;
  };
  const again = (items: Scene): Scene => items.map((item): Item => {
    const source = elementOf(item), box = boxOf(item), named = source ? { ...item, source: renamed(source) } : item, own = named.type === 'group' ? { ...named, items: again(named.items) } : named;
    return own === item ? item : sameText(box ? inBox(own, box) : own, item);
  });
  return { ...layout, scene: again(layout.scene) };
}

// Those that need no axes and fill the plot area.
const WHOLE: Readonly<Partial<Record<PlotType, (plot: PlotView, area: Rect, kit: Kit) => Item[]>>> = { treemap: drawTreemap, sunburst: drawSunburst, map: (plot, area, kit) => kit.environment.maps?.drawMap(plot, area, kit) ?? [] };

function drawPlots(plots: readonly PlotView[], arrangement: Arrangement, kit: Kit): Item[] {
  const shown = plots.filter(({ series }) => series.length > 0), cubes = shown.filter(isCube), round = shown.filter(isRound);
  const { plainPlotArea, drawRound } = kit.rules, between = shown.filter((plot) => isCartesian(plot) && !isCube(plot)), radars = shown.filter(({ plot }) => plot.type === 'radar');
  return [
    ...(cubes.length ? drawCube(cubes, arrangement, kit) : []),
    ...shown.flatMap((plot) => WHOLE[plot.plot.type]?.(plot, plainPlotArea(arrangement, kit), kit) ?? []),
    ...shown.filter(isContour).flatMap((plot) => drawContour(plot, arrangement, kit)),
    ...(between.length ? drawCartesian(between, arrangement, kit) : []),
    ...(radars.length ? drawRadar(radars, arrangement, kit) : []),
    ...(round.length ? drawRound(round, plainPlotArea(arrangement, kit), kit) : []),
  ];
}

function roundedPath({ x, y, width, height }: Rect, r: number): PathData {
  const k = r * 0.4477;
  return [
    ['M', x + r, y], ['L', x + width - r, y], ['C', x + width - k, y, x + width, y + k, x + width, y + r],
    ['L', x + width, y + height - r], ['C', x + width, y + height - k, x + width - k, y + height, x + width - r, y + height],
    ['L', x + r, y + height], ['C', x + k, y + height, x, y + height - k, x, y + height - r], ['L', x, y + r], ['C', x, y + k, x + k, y, x + r, y], ['Z'],
  ];
}
