// A sheet that is a chart has no cells, panes or headings: the chart is there in the shape it is printed in, in the
// middle of the window.
import { hitTest } from '../../core/drawing/paint/hit.ts';
import type { Rect, Scene } from '../../core/paint/scene.ts';
import type { Sheet, Workbook } from '../model.ts';
import { drawingEnvironment, drawingsRect, paintDrawings } from './drawings.ts';
import type { SheetEnvironment } from './environment.ts';
import type { SheetHit } from './hit.ts';
import type { WindowSize } from './panes.ts';
import { pageSize, type PageSize } from './print/setup.ts';

export const isChartSheet = ({ type }: Pick<Sheet, 'type'>): boolean => type === 'chartsheet';

// Its page, which lies on its side unless the sheet says otherwise, and the room for the chart on it.
export function chartPage({ page }: Pick<Sheet, 'page'>, locale?: string): { readonly size: PageSize; readonly box: Rect } {
  const size = pageSize(page, locale, page?.landscape !== false), { margins, width, height } = size;
  const inner = { width: Math.max(1, width - margins.left - margins.right), height: Math.max(1, height - margins.top - margins.bottom) };
  return { size, box: { x: margins.left, y: margins.top, ...inner } };
}

export interface ChartSheetWindow {
  readonly rect: Rect;                     // of the chart, in the window
  readonly zoom: number;
}

const GAP = 6;

// Without a zoom it is as large as there is room for.
export function chartWindowOf(sheet: Sheet, { width, height, zoom }: WindowSize, { locale }: Pick<SheetEnvironment, 'locale'> = {}): ChartSheetWindow {
  const { box } = chartPage(sheet, locale);
  const scale = zoom ?? Math.max(0.1, Math.min((width - 2 * GAP) / box.width, (height - 2 * GAP) / box.height));
  const size = { width: box.width * scale, height: box.height * scale };
  return { rect: { x: Math.max(GAP, (width - size.width) / 2), y: Math.max(GAP, (height - size.height) / 2), ...size }, zoom: scale };
}

const placed = (sheet: Sheet, { rect, zoom }: ChartSheetWindow) => drawingsRect(sheet, { x: 0, y: 0, width: rect.width / zoom, height: rect.height / zoom });

// From the corner of `rect`, before it is zoomed.
export const paintChartSheet = (workbook: Workbook, index: number, window: ChartSheetWindow, environment: SheetEnvironment): Scene =>
  paintDrawings(workbook, index, placed(workbook.sheets[index]!, window), undefined, environment);

export function chartSheetHit(
  workbook: Workbook, index: number, window: ChartSheetWindow, x: number, y: number, environment: SheetEnvironment,
): SheetHit | undefined {
  const { rect, zoom } = window, drawn = drawingEnvironment(workbook, environment);
  for (const { item, frame } of placed(workbook.sheets[index]!, window).toReversed()) {
    const hits = hitTest([{ ...item.drawing, frame }], (x - rect.x) / zoom, (y - rect.y) / zoom, drawn, 3 / zoom);
    if (hits.length) return { type: 'drawing', item, hits: hits.map((hit, i) => (i ? hit : { ...hit, drawing: item.drawing })) };
  }
  return undefined;
}
