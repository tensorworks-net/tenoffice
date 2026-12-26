// The table of values that may stand below a plot, in place of the labels of its categories. Below lying bars it follows the
// labels of the values, and the categories have theirs beside the plot as well.
import { rectPath, type Item, type Rect } from '../../paint/scene.ts';
import type { DataTable } from '../model.ts';
import { largest } from '../scale.ts';
import { shortened } from './axis-labels.ts';
import { categoryText, nameOf, valueText, type PlotView } from './data.ts';
import { legendEntries } from './legend.ts';
import { combine, draw, segment, together, type Kit } from './look.ts';
import { fontOf, layoutLabel, lineHeight, type Label } from './text.ts';

export interface TableBox {
  readonly height: number;
  readonly header: number;                 // the width of the column of names, left of the plot
  paint(plot: Rect): readonly Item[];
}

const PADDING = 3, KEY = 0.49;
const NARROWEST = 1; // point for a column: no letter fits any more, and there may be a hundred thousand of them

export function layoutTable(table: DataTable, plots: readonly PlotView[], width: number, kit: Kit): TableBox | undefined {
  const [first] = plots, count = first?.categories.count ?? 0;
  if (!first || !count || width / count < NARROWEST) return undefined;
  const font = fontOf(kit.font, table.font), line = lineHeight(font, kit.environment), size = font.size ?? 10;
  const keys = table.keys ? legendEntries(plots, kit) : [], keyWidth = table.keys ? size * (keys.some(({ lineWidth }) => lineWidth !== undefined) ? 2.2 : KEY) + PADDING : 0;
  const series = plots.flatMap((plot) => plot.series);
  const names = series.map((view) => layoutLabel(nameOf(view.series), font, kit.environment, { width: kit.width * 0.3, align: 'left' }));
  const room = Math.max(width / count - 2, 4), most = (room * kit.height) / line; // of letters, if the table were all of the chart
  const cell = (text: string): Label => layoutLabel(shortened(text, most, font, kit), font, kit.environment, { width: room });
  const { environment, chart: { date1904 } } = kit;
  const head = Array.from({ length: count }, (_, i) => cell(categoryText(first.categories, i, first.categoryAxis, environment, date1904)));
  const cells = series.map(({ series: { values } }) => Array.from({ length: count }, (_, i) => cell(valueText(values, i, undefined, environment, date1904))));
  const rows = [head, ...cells].map((row, i) => Math.max(line * 1.3, largest(row.map(({ height }) => height)) + 2, i ? names[i - 1]!.height + 2 : 0));
  const height = rows.reduce((sum, row) => sum + row, 0), header = Math.max(...names.map((name) => name.width)) + 2 * PADDING + keyWidth;
  const look = combine(kit.auto.dataTable, table);

  return {
    height, header,
    paint(plot) {
      const left = plot.x - header, right = plot.x + plot.width, top = plot.y + plot.height, bottom = top + height, each = plot.width / count;
      const lines: Item[] = [], text: Item[] = [];
      const rule = (x1: number, y1: number, x2: number, y2: number): number => lines.push(...draw(kit, segment(x1, y1, x2, y2), look, { fill: false }));
      let y = top;
      for (const [i, row] of [head, ...cells].entries()) {
        if (i) {
          const name = names[i - 1]!, middle = y + rows[i]! / 2, key = keys[i - 1];
          if (table.keys && key) text.push(...key.key({ x: left + PADDING, y: middle - (size * KEY) / 2, width: keyWidth - PADDING, height: size * KEY }));
          text.push(...name.paint(left + PADDING + keyWidth, middle - name.height / 2));
        }
        row.forEach((label, at) => text.push(...label.paint(plot.x + (at + 0.5) * each - label.width / 2, y + (rows[i]! - label.height) / 2)));
        if (table.horizontalBorder && i) rule(left, y, right, y);
        y += rows[i]!;
      }
      if (table.verticalBorder) for (let i = 1; i < count; i++) rule(plot.x + i * each, top, plot.x + i * each, bottom);
      if (table.outline) {
        rule(plot.x, top, plot.x, bottom);
        rule(right, top, right, bottom);
        rule(left, bottom, right, bottom);
        rule(left, top + rows[0]!, left, bottom);
        if (!table.horizontalBorder) rule(left, top + rows[0]!, plot.x, top + rows[0]!);
      }
      const box = { x: left, y: top + rows[0]!, width: right - left, height: height - rows[0]! };
      return [together([...draw(kit, rectPath(box), { ...(table.fill && { fill: table.fill }) }, { box }), ...lines, ...text], { element: 'dataTable' })];
    },
  };
}
