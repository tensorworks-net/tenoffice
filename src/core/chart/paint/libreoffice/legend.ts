// LibreOffice's legend: entries in columns whose names line up, beside the plot as few as there is height for, above and below it as
// many as there is width for.
import type { Item, Rect } from '../../../paint/scene.ts';
import { rectPath } from '../../../paint/scene.ts';
import type { Legend } from '../../model.ts';
import { largest } from '../../scale.ts';
import type { PlotView } from '../data.ts';
import type { ChartElement } from '../elements.ts';
import { asTheyLie, legendEntries, type Entry, type LegendBox } from '../legend.ts';
import { combine, draw, tagged, together, type Kit } from '../look.ts';
import { fontOf, layoutLabel } from '../text.ts';
import { letterSize, lineOf, mm } from './units.ts';

const LEAST = mm(100), LINE = mm(800);     // the least room around things, and a line in the legend, which is twice that if it is dashed
const WIDEST = 0.3;                        // of the chart: a name beside the plot
const MOST = 0.98;                         // of the chart: all of it

export function layoutLegend(legend: Legend, plots: readonly PlotView[], sized: Rect | undefined, kit: Kit): LegendBox | undefined {
  const base = fontOf(kit.font, legend.font), size = letterSize(base, kit), line = lineOf(base, kit), beside = legend.position !== 'top' && legend.position !== 'bottom';
  const shown = legendEntries(plots, kit).map((view, place) => ({ view, place })).filter(({ place }) => !legend.entries?.[place]?.hidden);
  if (!shown.length) return undefined;
  const side = 0.6 * size, key = shown.some(({ view }) => view.dashed) ? 2 * LINE : shown.some(({ view }) => view.lineWidth !== undefined) ? LINE : side;
  const [gap, padding, between, row] = [Math.max(LEAST, 0.22 * size), Math.max(LEAST, 0.33 * size), 0.66 * size, Math.max(LEAST, 0.2 * size)];
  const most = sized ? sized.width : kit.width * MOST, room = Math.max(most - 2 * padding - key - gap, size), width = beside && !sized ? Math.min(room, kit.width * WIDEST) : room;
  const listed = shown.map(({ view, place }): Entry => ({ view, place, label: layoutLabel(view.text, fontOf(base, legend.entries?.[place]?.font), kit.environment, { width, align: 'left' }) }));
  const entries = beside ? asTheyLie(listed, plots) : listed, count = entries.length;

  const widest = largest(entries.map(({ label }) => label.width)), inWidth = Math.max(1, Math.floor((most - 2 * padding + between) / (widest + key + gap + between)));
  const grid = (columns: number) => {
    const rows = Math.ceil(count / columns), inRow = Array.from({ length: rows }, (_, i) => entries.slice(i * columns, (i + 1) * columns));
    return { heights: inRow.map((some) => Math.max(line, largest(some.map(({ label }) => label.height)))), widths: Array.from({ length: columns }, (_, i) => largest(inRow.flatMap((some) => (some[i] ? [some[i].label.width] : [])))) };
  };
  const heightOf = ({ heights }: ReturnType<typeof grid>): number => heights.reduce((sum, height) => sum + height + row, row);
  let columns = beside && !sized ? 1 : Math.ceil(count / Math.ceil(count / Math.min(inWidth, count)));
  while (beside && !sized && columns < Math.min(inWidth, count) && heightOf(grid(columns)) > kit.height * MOST) columns++;
  const { heights, widths } = grid(columns), total = { width: 2 * padding + widths.reduce((sum, one) => sum + key + gap + one, 0) + (columns - 1) * between, height: heightOf({ heights, widths }) };
  // In a box that was drawn for it, the room that is left goes between the columns and rows.
  const spare = sized ? { x: Math.max(0, sized.width - total.width) / (columns + 1), y: Math.max(0, sized.height - total.height) / (heights.length + 1) } : { x: 0, y: 0 };

  return {
    ...(sized ? { width: sized.width, height: sized.height } : total),
    paint(box) {
      const items: Item[] = [];
      let top = box.y + row + spare.y;
      for (const [at, height] of heights.entries()) {
        let left = box.x + padding + spare.x;
        for (const [column, { view, place, label }] of entries.slice(at * columns, (at + 1) * columns).entries()) {
          const source: ChartElement = { element: 'legendEntry', entry: place }, middle = top + (label.height > line * 1.5 ? size : line) / 2;
          items.push(...tagged([...view.key({ x: left, y: middle - side / 2, width: key, height: side }), ...label.paint(left + key + gap, top)], source));
          left += key + gap + widths[column]! + between + spare.x;
        }
        top += height + row + spare.y;
      }
      return [together([...draw(kit, rectPath(box), combine({}, legend), { box }), ...items], { element: 'legend' })];
    },
  };
}
