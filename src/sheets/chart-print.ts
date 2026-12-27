// The size of a chart on its own sheet in XLS. Excel sets its rectangle in whole
// screen pixels even on paper. Its record includes ten pixels beyond the chart.
import type { Rect } from '../core/paint/scene.ts';
import { fromPixels, pixels } from '../core/units.ts';
import { pageSize } from './layout/print/setup.ts';
import type { PageSetup } from './model.ts';

export const CHART_PAD = pixels(10);

// Space left inside the margins on the long and short sides. Excel 2021,
// measured on six papers at three margin settings in each orientation.
const room = (paper?: number): readonly [number, number] => {
  switch (paper) {
    case 7: return [9, 11];                // Executive
    case 9: return [12, 17];               // A4
    case 11: return [12, 15];              // A5
    case 13: return [11, 15];              // B5
    default: return [13, 14];              // Letter, Legal
  }
};

const rounded = (points: number): number => pixels(Math.round(fromPixels(points)));

// Relative to the top left margin. Modern spreadsheets store this rectangle directly.
export function printedChart(anchor: Rect, page?: PageSetup, locale?: string): Rect {
  if (!page?.chartSize || anchor.width <= 0 || anchor.height <= 0) return anchor;
  const across = page.landscape !== false, { width, height, margins } = pageSize(page, locale, across);
  const [long, short] = room(page.paper);
  const w = Math.max(1, rounded(width - margins.left - margins.right) - pixels(across ? long : short));
  const h = Math.max(1, rounded(height - margins.top - margins.bottom) - pixels(across ? short : long));
  if (page.chartSize === 'full') return { x: 0, y: 0, width: w, height: h };
  if (page.chartSize === 'actual') return {
    x: rounded(anchor.x), y: rounded(anchor.y),
    width: Math.min(w, rounded(anchor.width)), height: Math.min(h, rounded(anchor.height)),
  };
  const sourceWidth = anchor.width + CHART_PAD, sourceHeight = anchor.height + CHART_PAD;
  const scale = Math.min((w + CHART_PAD) / sourceWidth, (h + CHART_PAD) / sourceHeight);
  const fitWidth = Math.max(1, rounded(sourceWidth * scale) - CHART_PAD), fitHeight = Math.max(1, rounded(sourceHeight * scale) - CHART_PAD);
  return { x: rounded((w - fitWidth) / 2), y: rounded((h - fitHeight) / 2), width: fitWidth, height: fitHeight };
}
