// Draws axes: gridlines behind the plots, then the line with its ticks, the labels and the titles.
import type { Item, Rect } from '../../paint/scene.ts';
import type { TickMark } from '../model.ts';
import { gapOf, titlePlaces, type AxisTitleView, type Plotting } from './arrange.ts';
import { places, tickReach, type AxisView } from './axes.ts';
import { combine, draw, segment, together, type Kit } from './look.ts';
import { paintTitle } from './titles.ts';
import { rectPath } from '../../paint/scene.ts';

const MAJOR = 3, MINOR = 2;                // the length of ticks

export function gridlines(view: AxisView, box: Rect, kit: Kit): Item[] {
  const { axis, vertical } = view;
  return ([['minorGridlines', kit.auto.minorGridlines, true], ['majorGridlines', kit.auto.majorGridlines, false]] as const).flatMap(([name, auto, minor]) => {
    const own = axis[name];
    if (!own) return [];
    const look = combine(auto, own);
    const lines = places(view.scale, view.axis, minor).filter((at) => at > -1e-6 && at < 1 + 1e-6).flatMap((at) => {
      const x = box.x + at * box.width, y = box.y + (1 - at) * box.height;
      return draw(kit, vertical ? segment(box.x, y, box.x + box.width, y) : segment(x, box.y, x, box.y + box.height), look, { fill: false });
    });
    return lines.length ? [together(lines, { element: name, axis: axis.id })] : [];
  });
}

export function axisLine(view: AxisView, box: Rect, kit: Kit): Item[] {
  const { axis, vertical, line } = view;
  if (axis.hidden) return [];
  const look = combine(kit.auto.axis, axis), x = box.x + line * box.width, y = box.y + (1 - line) * box.height, away = line > 0.999 ? 1 : -1;
  const items = draw(kit, vertical ? segment(x, box.y + box.height, x, box.y) : segment(box.x, y, box.x + box.width, y), look, { fill: false });
  const ticks = (mark: TickMark, length: number, minor: boolean): void => {
    const [outside, inside] = tickReach(mark, length);
    if (!outside && !inside) return;
    for (const at of places(view.scale, view.axis, minor)) {
      if (at < -1e-6 || at > 1 + 1e-6) continue;
      const tx = box.x + at * box.width, ty = box.y + (1 - at) * box.height;
      items.push(...draw(kit, vertical ? segment(x + away * outside, ty, x - away * inside, ty) : segment(tx, y - away * outside, tx, y + away * inside), look, { fill: false }));
    }
  };
  ticks(axis.minorTicks ?? 'none', MINOR, true);
  ticks(axis.majorTicks ?? 'cross', MAJOR, false);
  return [together(items, { element: 'axis', axis: axis.id })];
}

export function axisLabels(view: AxisView, box: Rect, kit: Kit): Item[] {
  const { axis, vertical, labels, labelsAt, outwards, font: _ } = view;
  if (!labels.room) return [];
  const gap = gapOf(view, kit.auto.measures), edge = vertical ? box.x + labelsAt * box.width : box.y + (1 - labelsAt) * box.height;
  const direction = (vertical ? outwards : -outwards) as 1 | -1; // on the page, where y goes down
  const items = [...labels.paint(edge + direction * gap, direction, vertical ? box.y : box.x, vertical ? box.height : box.width)];
  const look = combine(kit.auto.axis, axis);
  for (const { offset, room, spans } of labels.groups?.levels ?? []) {
    for (const { from, to, label } of spans) {
      const near = edge + direction * (gap + offset), far = near + direction * room;
      if (vertical) {
        const middle = box.y + (1 - (from + to) / 2) * box.height;
        items.push(...label.paint((near + far) / 2 - label.width / 2, middle - label.height / 2));
        for (const at of [from, to]) items.push(...draw(kit, segment(edge, box.y + (1 - at) * box.height, far, box.y + (1 - at) * box.height), look, { fill: false }));
      } else {
        const middle = box.x + ((from + to) / 2) * box.width;
        items.push(...label.paint(middle - label.width / 2, (near + far) / 2 - label.height / 2));
        for (const at of [from, to]) items.push(...draw(kit, segment(box.x + at * box.width, edge, box.x + at * box.width, far), look, { fill: false }));
      }
    }
  }
  return [together(items, { element: 'axis', axis: axis.id })];
}

export function axisTitles(one: AxisTitleView, plotting: Plotting, kit: Kit): Item[] {
  const places = titlePlaces(one, plotting, kit), { view: { axis } } = one;
  return [
    ...(one.title ? paintTitle(one.title, ...places.title, { element: 'axisTitle', axis: axis.id }, kit).scene : []),
    ...(one.units ? paintTitle(one.units, ...places.units, { element: 'axisUnits', axis: axis.id }, kit).scene : []),
  ];
}

export const plotBackground = (box: Rect, kit: Kit): Item[] => draw(kit, rectPath(box), combine(kit.auto.plotArea, kit.chart.plotArea), { box, source: { element: 'plotArea' } });
