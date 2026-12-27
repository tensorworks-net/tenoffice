import { expect, test } from 'vitest';
import type { Drawing } from '../../core/drawing/model.ts';
import { chartPage, chartSheetHit, chartWindowOf, paintChartSheet } from './chart-sheet.ts';
import { pages } from './print/pages.ts';
import { type Paper, SCREEN } from './sizes.ts';
import { environment, leaves, workbookOf } from './testing.ts';

const drawing: Drawing = { id: '1', type: 'shape', geometry: { preset: 'rect' }, fill: { type: 'solid', color: { rgb: 'FF0000' } } };
const workbook = workbookOf({
  type: 'chartsheet', drawings: [{ anchor: { x: 0, y: 0, width: 10, height: 10 }, drawing }],
  page: { paper: 1, margins: { left: 36, right: 36, top: 36, bottom: 36, header: 0, footer: 0 } },
});
const [sheet] = workbook.sheets;

test('a chart sheet is printed across the paper', () => {
  expect(chartPage(sheet!).box).toEqual({ x: 36, y: 36, width: 720, height: 540 });
});

test('a printed Excel chart sheet keeps its saved size and offset inside the margins', () => {
  // Measurements from Excel 2021. At 725 by 442 pt the right legend runs past the printable area.
  const page = { paper: 1, margins: { left: 54, right: 54, top: 72, bottom: 72, header: 0, footer: 0 } };
  const drawing: Drawing = { type: 'chart', id: '1', chart: { plots: [], axes: [], series: [] } };
  const at = (width: number, height: number, paper: Paper = { ...SCREEN, printer: 1 }) => {
    const anchor = { x: 30, y: 20, width, height };
    const workbook = workbookOf({ type: 'chartsheet', drawings: [{ anchor, drawing }], page });
    const [printed] = pages(workbook, {
      ...environment, paper, charts: (_, w, h) => [{ type: 'path', path: [['M', 0, 0], ['L', w, h]] }],
    });
    return leaves(printed!.scene)[0];
  };
  for (const [width, height] of [[725, 442], [400, 300]] as const) {
    expect(at(width, height)).toMatchObject({
      matrix: [1, 0, 0, 1, 84, 92], path: [['M', 0, 0], ['L', width, height]], clip: { x: 54, y: 72, width: 684, height: 468 },
    });
  }
  const full = { matrix: [1, 0, 0, 1, 54, 72], path: [['M', 0, 0], ['L', 684, 468]] };
  expect(at(0, 0)).toMatchObject(full);
  expect(at(400, 300, SCREEN)).toMatchObject(full);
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
