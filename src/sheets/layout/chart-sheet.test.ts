import { expect, test } from 'vitest';
import type { Drawing } from '../../core/drawing/model.ts';
import { chartPage, chartSheetHit, chartWindowOf, paintChartSheet } from './chart-sheet.ts';
import { environment, workbookOf } from './testing.ts';

const drawing: Drawing = { id: '1', type: 'shape', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } } };
const workbook = workbookOf({
  type: 'chartsheet', drawings: [{ anchor: { x: 0, y: 0, width: 10, height: 10 }, drawing }],
  page: { paper: 1, margins: { left: 36, right: 36, top: 36, bottom: 36, header: 0, footer: 0 } },
});
const [sheet] = workbook.sheets;

test('a chart sheet is printed across the paper', () => {
  expect(chartPage(sheet!).box).toEqual({ x: 36, y: 36, width: 720, height: 540 });
});

test('a chart sheet is as large as the window, and in its middle', () => {
  const { rect, zoom } = chartWindowOf(sheet!, { width: 732, height: 282 });
  expect(zoom).toBe(0.5);
  expect(rect).toEqual({ x: 186, y: 6, width: 360, height: 270 });
});

test('its drawing fills it, and is found under the pointer', () => {
  const window = chartWindowOf(sheet!, { width: 732, height: 282 });
  expect(paintChartSheet(workbook, 0, window, environment)).toHaveLength(1);
  expect(chartSheetHit(workbook, 0, window, 540, 270, environment)?.type).toBe('drawing');
  expect(chartSheetHit(workbook, 0, window, 100, 100, environment)).toBeUndefined();
});
