// The clipboard between applications: what was copied as text with tabs and as a page with a table, and back into cells.
import { applyAll, chain } from '../../core/document/op.ts';
import { scanFields } from '../csv/fields.ts';
import { writeCsv } from '../csv/index.ts';
import { createSheet } from '../create.ts';
import { internFormat, mergeFormat } from '../format.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { readHtml } from '../html/read.ts';
import { writeHtml } from '../html/write.ts';
import { tableFormats } from '../layout/styles/tables.ts';
import type { Workbook } from '../model.ts';
import { bounds, parseRange, rangeName } from '../refs.ts';
import { copy, type CellClip } from './clip.ts';
import { cellFrom } from './enter.ts';
import { paste, type PasteWhat } from './paste.ts';
import { cutsArray, heightOf, nothing, putCells, select, selected, widthOf, type CellChange, type EditContext, type SheetCommand, type SheetSelection } from './selection.ts';
import { followPaste } from './table-cells.ts';

export const clipText = (clip: CellClip, { locale = 'en-US' }: Pick<EditContext, 'locale'> = {}): string => writeCsv(alone(clip), { delimiter: '\t', locale, mark: false });

export const clipHtml = (clip: CellClip, { locale = 'en-US' }: Pick<EditContext, 'locale'> = {}): string => writeHtml(alone(clip), { locale });

// A workbook with nothing in it but what was copied, as it looks: values, and what a table gives to its cells.
function alone(clip: CellClip): Workbook {
  const sheet = clip.workbook.sheets[clip.sheet]!, looks = tableFormats(clip.workbook, sheet), empty: Workbook = { ...clip.workbook, sheets: [createSheet(sheet.name, '1')], names: [] };
  let source = clip;
  if (looks) {
    const cells = sheet.grid.edited({ cells: Array.from(sheet.grid.cells(), ([row, column, cell]) => {
      const under = looks(row, column);
      return [row, column, under ? { ...cell, format: internFormat(mergeFormat(under, cell.format ?? {})) } : cell] as const;
    }) });
    source = { ...clip, workbook: { ...clip.workbook, sheets: clip.workbook.sheets.with(clip.sheet, { ...sheet, grid: cells }) } };
  }
  const { ops } = paste(empty, { path: ['sheets', 0], ranges: 'A1', active: 'A1' }, source, { what: 'page' });
  return applyAll(empty, ops);
}

export interface PasteTextOptions extends Pick<EditContext, 'locale'> {
  readonly delimiter?: string;             // default: a tab
}

// Each field as if someone typed it into its cell. The text goes in as often as it fits into the selection.
export function pasteText(workbook: Workbook, selection: SheetSelection, text: string, { locale, delimiter = '\t' }: PasteTextOptions = {}): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection), records: string[][] = [];
  scanFields(text, delimiter, (fields) => { records.push(fields); });
  const height = records.length, width = Math.max(0, ...records.map((fields) => fields.length));
  if (!height || !width) return nothing(selection);
  const areas = ranges.map((range) => {
    const isFit = heightOf(range) % height === 0 && widthOf(range) % width === 0 && heightOf(range) < MAX_ROWS && widthOf(range) < MAX_COLUMNS;
    return isFit ? range : { ...range, bottom: range.top + height - 1, right: range.left + width - 1 };
  });
  if (areas.some(({ bottom, right }) => bottom >= MAX_ROWS || right >= MAX_COLUMNS) || cutsArray(sheet, areas)) return nothing(selection);
  const cells = areas.flatMap(({ top, left, bottom, right }) => {
    const found: CellChange[] = [];
    for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) found.push([row, column, cellFrom(workbook, sheet, row, column, records[(row - top) % height]![(column - left) % width] ?? '', locale)]);
    return found;
  });
  return chain(workbook, select(index, areas),
    () => ({ ops: putCells(index, sheet, cells), selection: select(index, areas) }),
    (book, now) => ({ ops: areas.flatMap((area) => followPaste(book, index, area)), selection: now }));
}

// The tables of a page, and the text between them. Pages come from anywhere, so formulas in them are not taken over.
export function pasteHtml(workbook: Workbook, selection: SheetSelection, page: string, { locale, what = 'page' }: Pick<EditContext, 'locale'> & { readonly what?: PasteWhat } = {}): SheetCommand {
  const source = readHtml(page, { ...(locale && { locale }) }), sheet = source.sheets[0]!, area = bounds([...(sheet.grid.used ? [sheet.grid.used] : []), ...(sheet.merges ?? []).flatMap((merge) => parseRange(merge) ?? [])]);
  const clip = area && copy(source, { path: ['sheets', 0], ranges: rangeName({ ...area, top: 0, left: 0 }), active: 'A1' });
  return clip ? paste(workbook, selection, clip, { what }) : nothing(selection);
}
