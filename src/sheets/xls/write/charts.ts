// The stream of records that is a chart, with what stands around the chart itself: in a sheet or as a sheet of its own.
import type { Chart } from '../../../core/chart/model.ts';
import type { Frame } from '../../../core/drawing/model.ts';
import { writeInfo } from '../../../core/ole/chart/blocks.ts';
import { CHART_PAD } from '../../chart-print.ts';
import type { Sheet } from '../../model.ts';
import { PROPERTY_OF, writeNewer } from '../chart/write-looks.ts';
import { writeChart } from '../chart/write.ts';
import { CHART, RECORD, writeBof } from '../../../core/ole/biff/records.ts';
import { writeLong } from '../../../core/ole/biff/text.ts';
import type { HeaderPictureWriter } from '../header-pictures.ts';
import { writeChartShapes, type DrawingTarget } from './drawings.ts';
import type { SheetTarget } from './sheet.ts';
import { writeHeaderFooter, writePage, writeProtection, writeTab, writeView } from './view.ts';

const USUAL_STYLE = 2;
const PRINT_SIZE = { actual: 1, proportional: 2, full: 3 } as const;
const USUAL_SIZE = { width: 720, height: 450 };
const EMPTY: Chart = { plots: [{ id: '1', type: 'bar' }], series: [], axes: [] };

type Size = Pick<Frame, 'width' | 'height'> & Partial<Pick<Frame, 'x' | 'y'>>;

export function writeChartStream(
  target: DrawingTarget, chart: Chart, size: Size, index: number, sheet?: Sheet, isActive = false, headerPictures?: HeaderPictureWriter,
): void {
  const { records, palette } = target, page = sheet?.page ?? {};
  writeBof(records, CHART);
  if (sheet) writeTab(records, sheet, palette);
  headerPictures?.writeSheet(records, page.headerFooter?.pictures ?? {});
  writeInfo(records);
  writePage(records, sheet && page.landscape === undefined ? { ...page, landscape: true } : page);
  const mode = sheet ? page.chartSize ?? 'actual' : 'full';
  records.value(RECORD.PrintSize, PRINT_SIZE[mode]);
  writeHeaderFooter(records, page);
  if (sheet) writeProtection(records, sheet);
  if (chart.shapes?.length) writeChartShapes(target, chart.shapes, size, index);
  writeChart(target, chart, size, index, sheet && { x: size.x ?? 0, y: size.y ?? 0, pad: CHART_PAD });
  if (sheet) {
    writeView(records, sheet.view ?? {}, isActive, true);
    if (sheet.code) records.record(RECORD.CodeName, (out) => writeLong(out, sheet.code!));
  }
  writeNewer(records, PROPERTY_OF.chartSheet, { style: chart.style === USUAL_STYLE ? undefined : chart.style }, true);
  records.record(RECORD.EOF);
}

export function writeChartSheet(target: SheetTarget, sheet: Sheet, index: number, isActive: boolean): void {
  const found = sheet.drawings?.find(({ drawing }) => drawing.type === 'chart'), { drawing, anchor } = found ?? {};
  const size = anchor && 'width' in anchor && anchor.width && anchor.height ? anchor : drawing?.frame?.width ? drawing.frame
    : USUAL_SIZE;
  writeChartStream(target, drawing?.type === 'chart' ? drawing.chart : EMPTY, size, index, sheet, isActive, target.headerPictures);
}
