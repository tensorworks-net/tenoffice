// Who gets which part of the chart: the title on top, the legend at a side, and the plot area with its axes in what is
// left.
import type { Rect } from '../../paint/scene.ts';
import type { ChartTitle, Legend } from '../model.ts';
import type { Scale } from '../scale.ts';
import { axisUses, axisView, scaleOf, axisFont, type AxisView } from './axes.ts';
import { nameOf, type PlotView } from './data.ts';
import { layoutTable, type TableBox } from './data-table.ts';
import { layoutLegend, legendEntries, type LegendBox } from './legend.ts';
import type { Kit } from './look.ts';
import { isNewer } from './newer.ts';
import { scaleLegend } from './regions.ts';
import { axisTitleFont, chartTitleFont, moved, titleBox, titleRoom, type TitleBox } from './titles.ts';
import { lineHeight } from './text.ts';

const TABLE_ROW = 19;                      // what the labels it replaces would take

export interface Arrangement {
  readonly title?: { readonly box: TitleBox; readonly at: Rect }; // where it would be if it had no layout of its own
  readonly legend?: { readonly box: LegendBox; readonly at: Rect };
  readonly free: Rect;                     // what is left for the plot area
  readonly titled: boolean;                // there is a title right above it
}

export function arrange(plots: readonly PlotView[], kit: Kit): Arrangement {
  const { chart, width, height, auto: { measures: { titleTop, legendMargin, legendRight, legendWidth } } } = kit;
  let left = 0, top = 0, right = width, bottom = height;

  const box = titleOf(plots, kit);
  let title: Arrangement['title'];
  if (box) {
    const at = { x: along(titleTop, width - titleTop, box.label.width, box.title.align), y: Math.min(titleTop, height * 0.1), width: box.label.width, height: box.label.height };
    title = { box, at };
    if (!box.title.overlay) top = Math.min(at.y + at.height, height * 0.6);
  }

  const { legend } = chart, given = legend?.layout;
  const position = legend?.position ?? 'right', beside = position !== 'top' && position !== 'bottom';
  const sized = given?.width !== undefined && given.height !== undefined ? moved({ x: 0, y: 0, width: 0, height: 0 }, given, kit) : undefined;
  const most = sized ?? (beside ? { width: width * 0.45, height: bottom - top - legendMargin } : { width: width * legendWidth, height: (bottom - top) * 0.4 });
  const found = legend && (scaleLegend(legend, plots, kit) ?? layoutLegend(legend, plots, legendEntries(plots, kit), most, sized !== undefined, kit));
  let placed: Arrangement['legend'];
  if (legend && found) {
    const at: Rect = {
      width: found.width, height: found.height,
      x: position === 'left' ? legendRight : beside ? width - legendRight - found.width : along(legendMargin, width - legendMargin, found.width, legend.align),
      y: position === 'top' ? top + legendMargin : position === 'bottom' ? height - legendMargin - found.height
        : position === 'topRight' ? top + legendMargin : along(top, bottom, found.height, legend.align),
    };
    placed = { box: found, at: sized ?? moved(at, given, kit) };
    if (!legend.overlay) {
      if (position === 'left') left = at.x + at.width;
      else if (beside) right = at.x;
      else if (position === 'top') top = at.y + at.height;
      else bottom = at.y;
    }
  }
  return { ...(title && { title }), ...(placed && { legend: placed }), titled: top > 0, free: { x: left, y: top, width: Math.max(right - left, 1), height: Math.max(bottom - top, 1) } };
}

// Where something begins that lies between two places: in the middle, or at an end.
const along = (from: number, to: number, size: number, align: Legend['align'] = 'center'): number =>
  (align === 'start' ? from : align === 'end' ? to - size : (from + to - size) / 2);

const showsOne = ({ plot: { type } }: PlotView): boolean => type === 'pie' || type === 'ofPie';

// A chart that shows a single, named series is titled with that name unless it was told not to be. Pies show one only.
function titleOf(plots: readonly PlotView[], kit: Kit): TitleBox | undefined {
  const { chart, width } = kit, series = plots.flatMap((plot) => (showsOne(plot) ? plot.series.slice(0, 1) : plot.series)), [only] = series;
  const named = series.length === 1 && only!.series.name ? nameOf(only!.series) : undefined, newer = plots.some(({ plot }) => isNewer(plot));
  if (!chart.title && (chart.noAutoTitle || named === undefined || newer)) return undefined;
  return titleBox(chart.title ?? {}, (newer ? undefined : named) ?? 'Chart Title', chartTitleFont(kit), width * kit.auto.measures.titleWidth, 0, kit);
}

// ---- plot areas ----

type Sides = Record<'left' | 'right' | 'top' | 'bottom', number>;

// The plot area of round plots: all there is but a margin.
export function plainPlotArea({ free, titled }: Arrangement, kit: Kit): Rect {
  const { layout } = kit.chart.plotArea ?? {}, { margin, belowTitle } = kit.auto.measures;
  if (layout?.width !== undefined && layout.height !== undefined) return moved(free, layout, kit);
  return within(free, { left: margin, right: margin, top: titled ? belowTitle : margin, bottom: margin });
}

const LEAST = 4;

export function within({ x, y, width, height }: Rect, sides: Sides): Rect {
  // Margins that leave nothing give way.
  const across = Math.min(1, (width - LEAST) / Math.max(sides.left + sides.right, 0.01)), down = Math.min(1, (height - LEAST) / Math.max(sides.top + sides.bottom, 0.01));
  const fit = (value: number, by: number): number => value * Math.max(by, 0);
  return {
    x: x + fit(sides.left, across), y: y + fit(sides.top, down),
    width: Math.max(LEAST, width - fit(sides.left + sides.right, across)), height: Math.max(LEAST, height - fit(sides.top + sides.bottom, down)),
  };
}

export interface AxisTitleView {
  readonly view: AxisView;
  readonly title?: TitleBox;
  readonly units?: TitleBox;               // 'Millions'
  readonly side: keyof Sides;
  readonly labels: number;                 // how far its labels reach out of the plot
}

export interface Plotting {
  readonly inner: Rect;                    // between the axes
  readonly axes: readonly AxisTitleView[];
  readonly table?: TableBox;
}

// Labels take room from the plot, and its size decides which labels there are: so a few rounds are needed.
export function cartesianPlotArea(plots: readonly PlotView[], arrangement: Arrangement, kit: Kit): Plotting {
  const { layout } = kit.chart.plotArea ?? {}, set = layout?.width !== undefined && layout.height !== undefined;
  const outer = set ? moved(arrangement.free, layout, kit) : arrangement.free;
  if (set && layout.inner) return plottingIn(outer, plots, kit);
  let inner = within(outer, { left: 30, right: 13, top: 13, bottom: 25 });
  const { margin, slack } = kit.auto.measures, reach = outer.width + (set ? 0 : 2 * (slack - margin));
  let plotting = plottingIn(inner, plots, kit, reach);
  for (let round = 0; round < 3; round++) {
    inner = within(outer, marginsOf(plotting, set, arrangement.titled && !set, kit));
    plotting = plottingIn(inner, plots, kit, reach);
  }
  return plotting;
}

// `reach` is the width in which the places of labels are judged that stick out at the ends of an axis.
function plottingIn(inner: Rect, plots: readonly PlotView[], kit: Kit, reach = inner.width): Plotting {
  const { chart } = kit, uses = axisUses(plots);
  const table = chart.dataTable && layoutTable(chart.dataTable, plots.filter(({ plot }) => !plot.horizontal), inner.width, kit);
  const height = inner.height + (table ? table.height - TABLE_ROW : 0); // Excel picks the unit before the table takes its room
  const scales = new Map<string, Scale>(uses.map((use) => [use.axis.id, scaleOf(use, use.vertical ? height : inner.width, axisFont(use.axis, kit), kit)]));
  const axes = uses.map((use): AxisTitleView => {
    const { axis, vertical } = use;
    const view = axisView(table && use.x && !vertical && axis.labels !== 'none' ? { ...use, axis: { ...axis, labels: 'none' } } : use, uses, { ...inner, reach }, scales, kit);
    const side = vertical ? (view.outwards > 0 ? 'right' : 'left') : view.outwards > 0 ? 'top' : 'bottom';
    const boxed = (one: ChartTitle, words: string): TitleBox | undefined => titleBox(one, words, axisTitleFont(kit), titleRoom(one, vertical, kit), vertical ? -90 : 0, kit);
    const title = !axis.hidden && axis.title && boxed(axis.title, 'Axis Title');
    const units = !axis.hidden && axis.displayUnits?.label && boxed(axis.displayUnits.label, unitName(axis.displayUnits.unit));
    const inside = (view.outwards > 0 ? 1 - view.labelsAt : view.labelsAt) * (vertical ? inner.width : inner.height);
    const taken = view.labels.room ? view.labels.room + gapOf(view, kit) : 0;
    return { view, side, labels: Math.max(0, taken - inside), ...(title && { title }), ...(units && { units }) };
  });
  return { inner, axes, ...(table && { table }) };
}

export const unitName = (unit: number | string): string => (typeof unit === 'number' ? `x ${unit}` : unit.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`).replace(/^./, (letter) => letter.toUpperCase()));

export const gapOf = ({ vertical, x, axis, font }: AxisView, { environment, auto: { measures: { besideAxis, belowAxis } } }: Kit): number =>
  (vertical ? besideAxis : belowAxis) * lineHeight(font, environment) * (x && axis.labelOffset !== undefined ? 0.5 + axis.labelOffset / 200 : 1);

const across = ({ side }: AxisTitleView, box: TitleBox | undefined): number => (!box ? 0 : side === 'left' || side === 'right' ? box.label.width : box.label.height);

function marginsOf({ axes, table }: Plotting, set: boolean, titled: boolean, { auto: { measures } }: Kit): Sides {
  const { margin, belowTitle, slack, labelEdge, labelPadding } = measures, plain = set ? 1 : margin;
  const sides: Sides = { left: plain, right: plain, top: set ? 1 : titled ? belowTitle : margin, bottom: plain };
  const widen = (side: keyof Sides, by: number): void => { sides[side] = Math.max(sides[side], by); };
  for (const one of axes) {
    const { side, labels, title, units, view } = one;
    const titles = (title && !title.title.overlay ? across(one, title) + labelPadding : 0) + (units ? across(one, units) + labelPadding : 0);
    const below = side === 'bottom' && table ? table.height : 0;
    if (labels || titles || below) widen(side, labels + below + titles + (set ? 1 : titles ? margin : labelEdge));
    const [start, end] = view.vertical ? (['bottom', 'top'] as const) : (['left', 'right'] as const);
    const free = set ? 0 : view.vertical ? margin - slack : margin;
    if (view.labels.before > 0) widen(start, view.labels.before + free);
    if (view.labels.after > 0) widen(end, view.labels.after + free);
  }
  if (table) widen('left', table.header + (set ? 0 : margin));
  return sides;
}

const inside = (at: number, size: number, most: number): number => Math.max(Math.min(at, most - size - EDGE), EDGE);
const EDGE = 2;

// Where an axis' title and the name of its units go: next to the labels, but inside of the chart. `title.layout` still
// has to be applied.
export function titlePlaces(one: AxisTitleView, { inner, table }: Plotting, kit: Kit): { readonly title: readonly [number, number]; readonly units: readonly [number, number] } {
  const { side, labels, title, units } = one, { labelPadding } = kit.auto.measures, vertical = side === 'left' || side === 'right';
  const first = labels + (side === 'bottom' && table ? table.height : 0) + labelPadding, second = first + (units ? across(one, units) + labelPadding : 0);
  const at = (box: TitleBox | undefined, distance: number, along: 0.5 | 0 | 1): readonly [number, number] => {
    if (!box) return [0, 0];
    const { width, height } = box.label;
    const x = !vertical ? inner.x + (inner.width - width) * along : side === 'left' ? inner.x - distance - width : inner.x + inner.width + distance;
    const y = vertical ? inner.y + (inner.height - height) * along : side === 'bottom' ? inner.y + inner.height + distance : inner.y - distance - height;
    return [inside(x, width, kit.width), inside(y, height, kit.height)];
  };
  return { title: at(title, second, 0.5), units: at(units, first, vertical ? 0 : 1) };
}
