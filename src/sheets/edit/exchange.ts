// The clipboard between applications: what was copied as text with tabs, and back into cells. For pages see clipboard/.
import { applyAll, chain } from '../../core/document/op.ts';
import { scanFields } from '../csv/fields.ts';
import { writeCsv } from '../csv/index.ts';
import { createSheet } from '../create.ts';
import { internFormat, mergeFormat } from '../format.ts';
import { tableFormats } from '../layout/styles/tables.ts';
import type { Workbook } from '../model.ts';
import { unmerge } from './attached.ts';
import type { CellClip } from './clip.ts';
import { cellFrom } from './enter.ts';
import { landingOf, paste } from './paste.ts';
import {
  heightOf, nothing, placesIn, putCells, select, selected, widthOf, type CellChange, type EditContext, type SheetCommand,
  type SheetSelection,
} from './selection.ts';
import { followPaste } from './table-cells.ts';

export const clipText = (clip: CellClip, { locale = 'en-US' }: Pick<EditContext, 'locale'> = {}): string =>
  writeCsv(alone(clip), { delimiter: '\t', locale, mark: false });

// A workbook with nothing in it but what was copied, as it looks: values, and what a table gives to its cells.
export function alone(clip: CellClip): Workbook {
  const sheet = clip.workbook.sheets[clip.sheet]!, looks = tableFormats(clip.workbook, sheet);
  const empty: Workbook = { ...clip.workbook, sheets: [createSheet(sheet.name, '1')], names: [] };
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
export function pasteText(
  workbook: Workbook, selection: SheetSelection, text: string, { locale, delimiter = '\t' }: PasteTextOptions = {},
): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection), records: string[][] = [];
  scanFields(text, delimiter, (fields) => { records.push(fields); });
  const height = records.length, width = records.reduce((most, fields) => Math.max(most, fields.length), 0);
  if (!height || !width) return nothing(selection);
  const landing = landingOf(sheet, ranges, [height, width], { content: 'values' });
  if (!landing) return nothing(selection);
  const { areas, covered } = landing, cells = areas.flatMap((area) => {
    const places = height * width === 1
      ? placesIn(sheet, [area])
      : Array.from(
        { length: heightOf(area) * widthOf(area) },
        (_, i) => [area.top + Math.floor(i / widthOf(area)), area.left + (i % widthOf(area))] as const,
      );
    return places.map(([row, column]): CellChange => [
      row, column,
      cellFrom(workbook, sheet, row, column, records[(row - area.top) % height]![(column - area.left) % width] ?? '', locale),
    ]);
  });
  return chain(workbook, select(index, areas),
    () => ({ ops: [...unmerge(index, sheet, covered), ...putCells(index, sheet, cells)], selection: select(index, areas) }),
    (book, now) => ({ ops: areas.flatMap((area) => followPaste(book, index, area)), selection: now }));
}
