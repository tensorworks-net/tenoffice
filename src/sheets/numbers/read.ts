// Reads documents of Apple Numbers. A sheet there is a canvas with any number of tables on it, each with its own columns. Here every table
// is a sheet, as it is when Numbers writes for Excel, and what else is on the canvas is on a sheet of its own.
import type { ReadOptions } from '../../core/document/document.ts';
import { DocumentError } from '../../core/error.ts';
import { drawingOf } from '../../core/iwa/drawing.ts';
import type { Message } from '../../core/iwa/message.ts';
import { Reading } from '../../core/iwa/reading.ts';
import { visible } from '../../core/iwa/shape-text.ts';
import { numberOf, paragraphsOf, STORAGE } from '../../core/iwa/story.ts';
import { IwaTable, TABLE_INFO, TABLE_MODEL } from '../../core/iwa/table.ts';
import { Allowance } from '../../core/limits.ts';
import { createWorkbook, sheetName, type NewSheet } from '../create.ts';
import { EMPTY_GRID } from '../grid.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import { prefixName } from '../refs.ts';
import { chartPlaces } from './charts.ts';
import { tableIdOf, type FormulaTable } from './formula.ts';
import { sheetOf } from './table.ts';

const DOCUMENT = 1, SHEET = 2;

interface Place { readonly name: string; readonly sheet: Message; readonly table?: IwaTable; readonly drawings: readonly number[] }

export function read(data: Uint8Array, options: ReadOptions = {}): Workbook {
  const reading = new Reading(data, options), { file } = reading, root = file.get(1, DOCUMENT), sheets = root?.references(1).flatMap((id) => file.get(id, SHEET) ?? []) ?? [];
  if (!sheets.length) throw new DocumentError('damaged', 'There are no sheets in this Numbers document');

  const places: Place[] = [], names: string[] = [], add = (wanted: string, place: Omit<Place, 'name'>): void => { const name = sheetName(wanted, names); names.push(name); places.push({ name, ...place }); };
  for (const sheet of sheets) {
    const title = sheet.text(1)?.trim() || 'Sheet', drawn = sheet.references(2), tables: IwaTable[] = [];
    for (const id of drawn) {
      const model = file.get(file.get(id, TABLE_INFO)?.reference(2), TABLE_MODEL);
      if (model) tables.push(new IwaTable(file, model));
    }
    const drawings = drawn.filter((id) => file.objects.get(id)?.type !== TABLE_INFO);
    for (const table of tables) add(tables.length === 1 || !table.name ? title : `${title.slice(0, Math.max(8, 28 - table.name.length))} - ${table.name}`, { sheet, table, drawings: [] });
    if (drawings.length || !tables.length) add(tables.length ? `${title.slice(0, 19)} - Drawings` : title, { sheet, drawings });
  }

  const known = new Map<string, FormulaTable>(), room = new Allowance('cells', options);
  for (const { name, table } of places) if (table) known.set(tableIdOf(table.model.text(1) ?? ''), areaOf(name, table));
  const made = places.map(({ name, sheet, table, drawings }): NewSheet => {
    const page = pageOf(file, sheet);
    if (table) return { ...sheetOf(reading, table, known, room), name, ...(page && { page }) };
    const shown = drawings.flatMap((id): SheetDrawing[] => {
      const drawing = drawingOf(reading, id, { places: (chart) => chartPlaces(file, chart, known) });
      if (!drawing?.frame) return [];
      const { frame: { x, y, width, height, ...turned } } = drawing;
      return [{ anchor: { x: Math.max(0, x), y: Math.max(0, y), width, height }, drawing: { ...drawing, frame: { x: 0, y: 0, width, height, ...turned } }, move: 'absolute' }];
    });
    return { name, grid: EMPTY_GRID, view: { gridLines: false }, ...(shown.length && { drawings: shown }), ...(page && { page }) };
  });
  for (const what of reading.missing) options.onWarning?.({ message: `Not read: ${what.charAt(0).toLowerCase()}${what.slice(1)}` });
  return createWorkbook({ sheets: made, media: reading.media });
}

const areaOf = (name: string, { rows, columns, headerRows, headerColumns, footerRows }: IwaTable): FormulaTable =>
  ({ sheet: prefixName({ sheet: name }), bodyTop: headerRows, bodyBottom: Math.max(headerRows, rows - footerRows - 1), bodyLeft: headerColumns, bodyRight: Math.max(headerColumns, columns - 1) });

function pageOf(file: Reading['file'], sheet: Message): NewSheet['page'] {
  const margins = sheet.message(10), fits = sheet.flag(6) ?? false, scale = sheet.float(7) ?? 1, [header, footer] = [18, 19].map((field) => lineOf(sheet.references(field).map((id) => file.get(id, STORAGE))));
  return {
    ...(sheet.flag(3) === false && { landscape: true }), ...(fits ? { fitWidth: 1, fitHeight: 0 } : scale > 0.1 && scale <= 4 && scale !== 1 && { scale }), ...(sheet.flag(11) && { firstPage: sheet.number(12) ?? 1 }), ...(header && { header }), ...(footer && { footer }),
    ...(margins && { margins: { top: margins.float(1) ?? 36, left: margins.float(2) ?? 36, bottom: margins.float(3) ?? 36, right: margins.float(4) ?? 36, header: sheet.float(13) ?? 18, footer: sheet.float(14) ?? 18 } }),
  };

  // What stands at the left, in the middle and at the right, in Excel's codes.
  function lineOf(parts: readonly (Message | undefined)[]): string {
    return parts.slice(0, 3).map((storage, i) => {
      const text = !storage ? '' : Array.from(paragraphsOf(storage), ({ pieces }) => pieces.map((piece) => {
        const number = numberOf(file, piece.attachment);
        return number ? { page: '&P', pages: '&N' }[number] : visible(piece.text).replaceAll('&', '&&');
      }).join('')).join('\n').trimEnd();
      return text && `&${'LCR'[i]}${text}`;
    }).join('');
  }
}
