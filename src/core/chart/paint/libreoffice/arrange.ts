// Where LibreOffice puts the title, the legend, the plot area with its labels, and the titles of the axes.
import type { Rect } from '../../../paint/scene.ts';
import type { ManualLayout } from '../../model.ts';
import { gapOf, plottingIn, titleOf, type Arrangement, type AxisTitleView, type Plotting, type Sides } from '../arrange.ts';
import type { PlotView } from '../data.ts';
import type { Kit } from '../look.ts';
import type { Circle } from '../radar.ts';
import { onCircle } from '../round.ts';
import { angleOf, type Label } from '../text.ts';
import { moved, type TitleBox } from '../titles.ts';
import { layoutLegend } from './legend.ts';
import { aroundPlot, besidePoint, inset, lineOf, mm } from './units.ts';

const TITLE = mm(135);                     // above the title, besides the room around everything
const LEGEND = { x: mm(211), y: mm(184) }; // between the legend and the edge
const ROUNDS = 3;
const LEAST = 1 / 3;                       // of the room there is, that the plot has at least, whatever its labels take
const TITLES = { x: mm(450), y: mm(418) }; // from the edge to the title of an axis
const AROUND_PIE = mm(350);
const FROM_CIRCLE = 0.0641;                // from a radar's corners to their names: of the chart's shorter side

export function arrange(plots: readonly PlotView[], kit: Kit): Arrangement {
  const { chart: { legend }, width, height } = kit, around = aroundPlot(kit), free = { left: 0, top: 0, right: width, bottom: height };
  const box = titleOf(plots, kit), size = box?.label, title = box && size && { box, at: { x: (width - size.width) / 2, y: around.y + TITLE, width: size.width, height: size.height } };
  if (title && !title.box.title.overlay) free.top = title.at.y + title.at.height;

  const given = legend?.layout, isSized = given?.width !== undefined && given.height !== undefined, sized = isSized ? moved({ x: 0, y: 0, width: 0, height: 0 }, given, kit) : undefined;
  const found = legend && layoutLegend(legend, plots, sized, kit), position = legend?.position ?? 'right';
  if (!legend || !found) return { ...(title && { title }), titled: free.top > 0, free: rectOf(free) };
  const { width: across, height: down } = found, lies = position === 'top' || position === 'bottom';
  const at: Rect = {
    width: across, height: down,
    x: lies ? (width - across) / 2 : position === 'left' ? LEGEND.x : width - LEGEND.x - across,
    y: position === 'top' || position === 'topRight' ? free.top + LEGEND.y : position === 'bottom' ? height - down : (height - down) / 2,
  };
  if (!legend.overlay) {
    if (position === 'left') free.left = at.x + across;
    else if (position === 'top') free.top = at.y + down;
    else if (position === 'bottom') free.bottom = at.y - LEGEND.y;
    else free.right = at.x;
  }
  return { ...(title && { title }), legend: { box: found, at: sized ?? moved(at, given, kit) }, titled: free.top > 0, free: rectOf(free) };
}

const rectOf = ({ left, top, right, bottom }: Sides): Rect => ({ x: left, y: top, width: Math.max(right - left, 1), height: Math.max(bottom - top, 1) });

const isWhole = (layout: ManualLayout | undefined): layout is ManualLayout => layout?.width !== undefined && layout.height !== undefined;

export function plainPlotArea({ free }: Arrangement, kit: Kit): Rect {
  const { layout } = kit.chart.plotArea ?? {};
  return isWhole(layout) ? moved(free, layout, kit) : inset(free, AROUND_PIE);
}

// The titles of the axes take their room first, then the labels, which there are more or fewer of in a smaller plot.
export function cartesianPlotArea(plots: readonly PlotView[], { free }: Arrangement, kit: Kit): Plotting {
  const { layout } = kit.chart.plotArea ?? {}, set = isWhole(layout), around = aroundPlot(kit), outer = set ? moved(free, layout, kit) : inset(free, around.x, around.y);
  let plotting = plottingIn(outer, plots, kit);
  if (set && layout.inner) return plotting;
  const room = set ? outer : withoutTitles(plotting, free, outer, around), usual = forSteps(room, sidesOf(plotting, (axis) => inOneLine(axis, kit)));
  for (let round = 0; round < ROUNDS; round++) plotting = plottingIn(limited(room, sidesOf(plotting)), plots, kit, usual);
  return plotting;
}

const titleSize = ({ title, side }: AxisTitleView): number => (!title || title.title.overlay ? 0 : side === 'left' || side === 'right' ? title.label.width : title.label.height);

function withoutTitles({ axes }: Plotting, free: Rect, outer: Rect, around: { readonly x: number; readonly y: number }): Rect {
  const sides: Sides = { left: outer.x, top: outer.y, right: outer.x + outer.width, bottom: outer.y + outer.height };
  for (const one of axes) {
    const size = titleSize(one);
    if (!size) continue;
    if (one.side === 'left') sides.left = Math.max(sides.left, free.x + TITLES.x + size + around.x);
    else if (one.side === 'right') sides.right = Math.min(sides.right, free.x + free.width - TITLES.x - size - around.x);
    else if (one.side === 'top') sides.top = Math.max(sides.top, free.y + TITLES.y + size + around.y);
    else sides.bottom = Math.min(sides.bottom, free.y + free.height - TITLES.y - size - around.y);
  }
  return rectOf(sides);
}

// The steps of the amounts are chosen for a plot whose names have one line below it, also if they are turned in the end to have
// room, and without any names if they leave too little.
const inOneLine = ({ view, labels }: AxisTitleView, kit: Kit): number => (view.vertical || view.scale.band === 0 || angleOf(view.axis) ? labels : gapOf(view, kit) + 1.5 * lineOf(view.font, kit));
function forSteps(room: Rect, { left, right, top, bottom }: Sides): Rect {
  const rest = (all: number, taken: number): number => (all - taken < all * LEAST ? all : all - taken);
  return { ...room, width: rest(room.width, left + right), height: rest(room.height, top + bottom) };
}

// How far labels reach out of the plot on each side.
function sidesOf({ axes, table }: Plotting, across = ({ labels }: AxisTitleView): number => labels): Sides {
  const sides: Sides = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const one of axes) {
    const { view, side } = one;
    if (view.labels.room) sides[side] = Math.max(sides[side], across(one));
    const [start, end] = view.vertical ? (['bottom', 'top'] as const) : (['left', 'right'] as const);
    sides[start] = Math.max(sides[start], view.labels.before);
    sides[end] = Math.max(sides[end], view.labels.after);
  }
  if (table) { sides.bottom += table.height; sides.left = Math.max(sides.left, table.header); }
  return sides;
}

function limited({ x, y, width, height }: Rect, { left, right, top, bottom }: Sides): Rect {
  const across = Math.max(width - left - right, width * LEAST), down = Math.max(height - top - bottom, height * LEAST);
  return { x: Math.min(x + left, x + width - across), y: down > height - top - bottom ? y : y + top, width: across, height: down };
}

// Next to the labels, and in the middle of the plot with all its labels.
export function titlePlaces(one: AxisTitleView, plotting: Plotting, kit: Kit): Readonly<Record<'title' | 'units', readonly [number, number]>> {
  const { inner } = plotting, sides = sidesOf(plotting), around = aroundPlot(kit), { side, title, units } = one;
  const all: Rect = { x: inner.x - sides.left, y: inner.y - sides.top, width: inner.width + sides.left + sides.right, height: inner.height + sides.top + sides.bottom };
  const at = (box: TitleBox | undefined, beyond: number): readonly [number, number] => {
    const { width = 0, height = 0 } = box?.label ?? {}, x = all.x + (all.width - width) / 2, y = all.y + (all.height - height) / 2;
    if (side === 'left') return [all.x - around.x - beyond - width, y];
    if (side === 'right') return [all.x + all.width + around.x + beyond, y];
    return side === 'top' ? [x, all.y - around.y - beyond - height] : [x, all.y + all.height + around.y + beyond];
  };
  return { title: at(title, 0), units: at(units, title ? titleSize(one) + around.x : 0) };
}

// ---- radars ----

// As large as leaves its names inside of the room there is, and with them in the middle of that.
export function circleFor(names: readonly Label[], angles: readonly number[], { free }: Arrangement, kit: Kit): Circle {
  const { layout } = kit.chart.plotArea ?? {}, around = aroundPlot(kit), area = isWhole(layout) ? moved(free, layout, kit) : inset(free, around.x, around.y);
  const away = FROM_CIRCLE * Math.min(kit.width, kit.height);
  const placed = (radius: number): Sides => {
    const sides: Sides = { left: -radius, top: -radius, right: radius, bottom: radius };
    if (names.length) Object.assign(sides, { left: 0, top: 0, right: 0, bottom: 0 });
    for (const [i, name] of names.entries()) {
      const angle = angles[i]!, corner = onCircle([0, 0], radius, angle), [x, y] = name.width ? besidePoint(onCircle([0, 0], radius + away, angle), angle, name) : corner;
      sides.left = Math.min(sides.left, x, corner[0]);
      sides.top = Math.min(sides.top, y, corner[1]);
      sides.right = Math.max(sides.right, x + name.width, corner[0]);
      sides.bottom = Math.max(sides.bottom, y + name.height, corner[1]);
    }
    return sides;
  };
  let low = 0, high = Math.max(area.width, area.height);
  if (isWhole(layout) && layout.inner) low = high = Math.min(area.width, area.height) / 2;
  else for (let round = 0; round < 30; round++) {
    const middle = (low + high) / 2, { left, top, right, bottom } = placed(middle);
    if (right - left <= area.width && bottom - top <= area.height) low = middle; else high = middle;
  }
  const radius = Math.max(low, 4), sides = isWhole(layout) && layout.inner ? { left: 0, right: 0, top: 0, bottom: 0 } : placed(radius);
  const center = [area.x + (area.width - sides.left - sides.right) / 2, area.y + (area.height - sides.top - sides.bottom) / 2] as const;
  return { center, radius, amount: ({ height }, [x, y]) => [x + mm(250), y - height / 2], beyond: (name, angle) => besidePoint(onCircle(center, radius + away, angle), angle, name) };
}
