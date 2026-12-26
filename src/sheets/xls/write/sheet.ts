// A sheet as a stream of records.
import { entryOf } from '../../../core/entries.ts';
import { parseRange, parseRanges } from '../../refs.ts';
import type { Media } from '../../../core/document/document.ts';
import { Writer } from '../../../core/ole/biff/bytes.ts';
import type { CellFont, Sheet, SheetTable, Workbook } from '../../model.ts';
import { writeBackground } from '../bitmap.ts';
import type { HeaderPictureWriter } from '../header-pictures.ts';
import { writeHyperlink } from '../hyperlink.ts';
import { partName, renumberFont } from '../kept.ts';
import { MACRO_SHEET, RECORD, RecordWriter, WORKSHEET, writeBof } from '../../../core/ole/biff/records.ts';
import { writeLong } from '../../../core/ole/biff/text.ts';
import { CellWriter } from './cells.ts';
import { writeChartSheet } from './charts.ts';
import { writeConditions, writeValidations } from './conditions.ts';
import { writeFilter, writeTables } from './filters.ts';
import { writeSheetDrawings, type DrawingTarget } from './drawings.ts';
import type { Kept } from './kept.ts';
import type { Losses } from './losses.ts';
import type { PivotWriter } from './pivots.ts';
import { fits, isCell, writeRange, writeRanges } from './ranges.ts';
import type { StringTable } from './strings.ts';
import { writeFeatures, writeHeaderFooter, writePage, writeProtection, writeTab, writeView } from './view.ts';

// What the sheets of a workbook share.
export interface SheetTarget extends DrawingTarget {
  readonly strings: StringTable;
  readonly losses: Losses;
  readonly places: (readonly [at: number, position: number])[]; // numbers that are positions, to be moved by what comes in front
  readonly tableNumber: (table: SheetTable) => number;
  readonly kept: Kept;
  readonly pivots: PivotWriter;
  readonly headerPictures: HeaderPictureWriter;
}

const MOST_MERGES = 1026;

// How high a row is that says nothing, in points.
export const usualHeight = ({ size = 10 }: CellFont): number =>
  (size === 10 ? 12.75 : size === 11 ? 15 : Math.round(size * 1.3 * 4) / 4);

export function writeSheet(target: SheetTarget, sheet: Sheet, index: number): void {
  const { records, workbook, palette, places, styles, links, losses, tableNumber, kept, pivots, headerPictures } = target;
  const { out } = records;
  const { page = {}, view = {}, defaults = {}, outline = {}, merges = [], links: hyperlinks = [], code, type, id } = sheet;
  if (type === 'chartsheet') return writeChartSheet(target, sheet, index, index === (workbook.activeSheet ?? 0));
  const table = new RecordWriter(), cells = new CellWriter({ ...target, records: table }, sheet, index);
  const blocks = cells.writeRows(), { used } = cells;
  const own = new CellWriter(target, sheet, index), rules = { records, links, styles, losses };
  writeBof(records, type === 'macro' ? MACRO_SHEET : WORKSHEET);
  const start = out.length + 4;
  records.record(RECORD.Index,
    (out) => out.u32(0).u32(used?.top ?? 0).u32(used ? used.bottom + 1 : 0).zeros(4 + blocks.length * 4));
  writeCalculation(records, workbook.calculation);
  records.value(RECORD.PrintRowCol, page.headings ? 1 : 0);
  records.value(RECORD.PrintGrid, page.gridLines ? 1 : 0);
  records.value(RECORD.GridSet, 1);
  const [rowLevels, columnLevels] = cells.levels, gutter = (levels: number): number => (levels ? levels + 1 : 0);
  records.record(RECORD.Guts, (out) => out.u32(0).u16(gutter(rowLevels)).u16(gutter(columnLevels)));
  records.record(RECORD.DefaultRowHeight, (out) => {
    out.u16((defaults.rowHeight === undefined ? 0 : 1) | (defaults.zeroHeight ? 2 : 0))
      .u16(Math.round((defaults.rowHeight ?? usualHeight(styles.normal)) * 20));
  });
  records.value(RECORD.WsBool,
    0x401 | (type === 'dialog' ? 0x10 : 0) | (outline.summaryBelow === false ? 0 : 0x40)
      | (outline.summaryRight === false ? 0 : 0x80)
      | (page.fitWidth !== undefined || page.fitHeight !== undefined ? 0x100 : 0));
  writePage(records, page);
  writeHeaderFooter(records, page);
  const background = sheet.background === undefined ? undefined : entryOf(workbook.media, sheet.background);
  if (background && !writeBitmap(records, background)) losses.add('background');
  writeProtection(records, sheet);
  const columnsAt = out.length;
  records.value(RECORD.DefColWidth, defaults.baseColumnWidth ?? 8);
  own.writeColumns();
  kept.write(records, 'scenarios', id);
  writeFilter(rules, sheet);
  records.record(RECORD.Dimensions,
    (out) => out.u32(used?.top ?? 0).u32(used ? used.bottom + 1 : 0).u16(used?.left ?? 0).u16(used ? used.right + 1 : 0).u16(0));
  const cellsAt = out.length;
  out.bytes(table.out.done);
  places.push([start + 12, columnsAt], ...blocks.map((at, i) => [start + 16 + i * 4, cellsAt + at] as const));

  writeSheetDrawings(target, sheet, index, () => headerPictures.writeSheet(records, page.headerFooter?.pictures ?? {}));
  pivots.writeTables(records, sheet);
  kept.write(records, 'consolidation', id);
  writeView(records, view, index === (workbook.activeSheet ?? 0), false);
  kept.write(records, 'views', id);
  if (defaults.columnWidth !== undefined) records.value(RECORD.DxGCol, Math.round(defaults.columnWidth * 256));
  const merged = parseRanges(merges.join(' ')).filter((range) => fits(range) && !isCell(range));
  for (let i = 0; i < merged.length; i += MOST_MERGES) {
    records.record(RECORD.MergeCells, (out) => writeRanges(out, merged.slice(i, i + MOST_MERGES)));
  }
  kept.write(records, 'queries', id);
  const sounds = kept.get(partName('phonetics', id));
  if (sounds) records.out.bytes(renumberFont(sounds, (font) => styles.font(font, true)));
  writeConditions(rules, sheet, index);
  for (const { range: text, link } of hyperlinks) {
    const range = parseRange(text);
    if (!range || !fits(range)) continue;
    records.record(RECORD.HLink, (out) => writeHyperlink(writeRange(out, range), link));
    if (link.tooltip) {
      records.record(RECORD.HLinkTooltip,
        (out) => writeRange(out.u16(RECORD.HLinkTooltip), range).utf16(link.tooltip!.slice(0, 255)).u16(0));
    }
  }
  writeValidations(rules, sheet, index);
  if (code) records.record(RECORD.CodeName, (out) => writeLong(out, code));
  kept.write(records, 'web', id);
  writeTab(records, sheet, palette);
  writeFeatures(records, sheet);
  writeTables(rules, sheet, index, tableNumber);
  records.record(RECORD.EOF);
}

function writeBitmap(records: RecordWriter, media: Media): boolean {
  const out = new Writer(), isWritten = writeBackground(out, media);
  if (isWritten) records.pieces(RECORD.BkHim, out.done);
  return isWritten;
}

// What the model has once for the workbook, every sheet says.
export function writeCalculation(
  records: RecordWriter, { mode = 'automatic', maxIterations = 100, iterate, maxChange = 0.001 }: Workbook['calculation'],
): void {
  records.value(RECORD.CalcMode, mode === 'manual' ? 0 : mode === 'automatic' ? 1 : 0xffff);
  records.value(RECORD.CalcCount, maxIterations);
  records.value(RECORD.CalcRefMode, 1);
  records.value(RECORD.CalcIter, iterate ? 1 : 0);
  records.record(RECORD.CalcDelta, (out) => out.f64(maxChange));
  records.value(RECORD.CalcSaveRecalc, 1);
}
