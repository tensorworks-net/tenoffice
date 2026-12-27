// The stream of records that is a chart, in a sheet or as a sheet of its own.
import { savedByNewer } from '../../../core/ole/chart/newer.ts';
import { ChartReader, type SizedChart } from '../../../core/ole/chart/read.ts';
import { isBof, RECORD, type Records } from '../../../core/ole/biff/records.ts';
import type { Chart } from '../../../core/chart/model.ts';
import { fromPixels } from '../../../core/units.ts';
import { attempt, type Context } from './context.ts';
import { artColor, type DrawingNeeds } from './drawings.ts';
import type { ReadFormula } from './objects.ts';
import { drawingReader } from './old-objects.ts';
import { parseRanges } from '../../refs.ts';

const cellsOf = (formula: string): number =>
  parseRanges(formula.split(',').map((part) => part.replace(/^.*!/, '').replaceAll('$', '')).join(' '))
    .reduce((sum, { top, bottom, left, right }) => sum + (bottom - top + 1) * (right - left + 1), 0);

// Of the sheet that a chart is, though their numbers are among those of charts.
const OF_SHEET: ReadonlySet<number> = new Set([RECORD.SheetExt, RECORD.HFPicture]);

export interface ChartNeeds extends DrawingNeeds { readonly formula: ReadFormula }

// `records` is on its BOF, and afterwards on its EOF. What is not of the chart itself is given to `other`.
export function readChart(
  records: Records, context: Context, needs: ChartNeeds, other?: (records: Records) => void,
): SizedChart | undefined {
  const { font, code, pictures, palette, formula } = needs, scheme = artColor(palette);
  const reader = new ChartReader(context, {
    font, code, formula, cells: cellsOf, art: { pictures, scheme }, isNewer: savedByNewer(records),
  });
  const drawings = drawingReader(context, needs, formula, () => undefined);
  while (records.move() && records.type !== RECORD.EOF) {
    if (isBof(records.number)) records.leave();
    else if (!drawings.read(records)) {
      attempt(context, 'A record of a chart is damaged', undefined, () => {
        if (OF_SHEET.has(records.type) || !reader.read(records)) other?.(records);
      });
    }
  }
  return attempt(context, 'A chart is damaged', undefined, () => {
    const found = reader.finish(), shapes = found && drawings.shapes(found.width, found.height);
    if (context.biff < 5) context.warn('A chart of Excel 4 or earlier is shown without its series'); // whose records nobody has described
    if (!found) return undefined;
    const chart = context.biff === 5 && !other ? onSheet(found) : found.chart;
    return { ...found, chart: shapes?.length ? { ...chart, shapes } : chart };
  });
}

// Embedded Excel 5 charts. Excel 2021 converts the AxisParent rectangle in whole screen
// pixels, five in from the edge. The Chart record counts the last pixel as well.
function onSheet({ chart, width, height }: SizedChart): Chart {
  const { plotArea } = chart, layout = plotArea?.layout;
  if (!layout?.inner || !layout.xEdge || !layout.yEdge) return chart;
  const { x, y, width: w, height: h } = layout;
  const across = Math.round(fromPixels(width)), down = Math.round(fromPixels(height));
  if (across <= 10 || down <= 10 || x === undefined || y === undefined || !w || !h) return chart;
  const wide = Math.round(w * (across - 10)), high = Math.round(h * (down - 10));
  if (!wide || !high) return chart;
  const placed = {
    ...layout, x: (5 + Math.round(x * (across - 10))) / (across - 1), y: (5 + Math.round(y * (down - 10))) / (down - 1),
    width: wide / (across - 1), height: high / (down - 1),
  };
  return { ...chart, plotArea: { ...plotArea, layout: placed } };
}
