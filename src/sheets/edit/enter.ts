// What is typed into cells, and what a cell has to say when someone goes on typing in it.
import { chain } from '../../core/document/op.ts';
import { isRichText, plainText, type RichText } from '../../core/text/text.ts';
import { formatOf, internFormat, mergeFormat, resolveFormat } from '../format.ts';
import { numberText } from '../formula/coerce.ts';
import { copier } from '../formula/rewrite.ts';
import { isForSeveral } from '../formula/several.ts';
import { mergeAt } from '../layout/merges.ts';
import type { Cell, CellFormat, CellValue, Scalar, Sheet, Workbook } from '../model.ts';
import { isDateCode } from '../number/code.ts';
import { formatValue } from '../number/format.ts';
import { parseInput, type CellInput } from '../number/input.ts';
import { localCode } from '../number/builtin.ts';
import { separatorsOf } from '../number/locale.ts';
import { intersection, rangeName, sameName } from '../refs.ts';
import { meets } from './attached.ts';
import { formatFor, readFormula, toLocal } from './formulas.ts';
import { setLink } from './links.ts';
import {
  cellRange, cellWith, contentOf, cutsWhole, nothing, placesIn, putCells, selected, type CellChange, type EditContext,
  type Place, type SheetCommand, type SheetSelection,
} from './selection.ts';
import { followEntry, followTables, tablesOf, withTables } from './table-cells.ts';
import { seen } from './visible.ts';

export interface EnterOptions extends EditContext {
  readonly all?: boolean;                  // into all cells that are selected: Ctrl+Enter
  readonly array?: boolean;                // one array formula for the selected range: Ctrl+Shift+Enter
  readonly links?: boolean;                // web and mail addresses become links
  readonly tables?: boolean;               // default true: a table grows with what is typed beside it, and fills its columns with formulas
}

// Enters text as if it was typed: a number, date, formula… in the active cell. Throws a FormulaError, which says why and where, if
// a formula cannot be read. Nothing happens if only a part of an array formula would change.
export function enterText(workbook: Workbook, selection: SheetSelection, text: string, options: EnterOptions = {}): SheetCommand {
  const { index, sheet, ranges, active: chosen } = selected(workbook, selection), active = cellAround(sheet, chosen);
  const { locale, calculation, all = false, array = false, tables = true } = options;
  const target = array ? ranges.slice(0, 1) : all ? seen(workbook, selection).ranges : [cellRange(active)];
  if (!target.length || cutsWhole(sheet, target)) return nothing(selection);
  // A number has more digits than can be seen, and rich text its formatting: left as they were, they stay.
  const old = sheet.grid.cell(active.row, active.column);
  const isKept = old?.formula === undefined && (typeof old?.value === 'number' || isRichText(old?.value));
  if (!all && !array && old && isKept && textOfCell(workbook, old, locale) === text) return nothing(selection);
  const { number } = resolveFormat(workbook, formatOf(sheet, active.row, active.column)), date1904 = workbook.calculation.date1904 === true;
  let input: CellInput = parseInput(text, { ...(locale && { locale }), date1904, ...(number !== undefined && { number }) });
  if (input.formula !== undefined) input = { ...input, formula: readFormula(input.formula, workbook, locale) };
  const { formula } = input;
  if (array) {
    const area = target[0]!, { top, left } = area;
    if (formula === undefined || tablesOf(sheet).some(({ range }) => intersection(range, area)) ||
      sheet.merges?.some((merge) => meets(merge, area))) return nothing(selection);
    // Only the first cell holds the formula, even if it is above the part of a whole column that was in use.
    const content = { formula, array: rangeName(area) };
    const cells: CellChange[] = [[top, left, cellWith(sheet, top, left, content, formatOf(sheet, top, left))]];
    for (const [row, column] of sheet.grid.cells(area)) {
      if (row !== top || column !== left) cells.push([row, column, cellWith(sheet, row, column, {}, formatOf(sheet, row, column))]);
    }
    return { ops: putCells(index, sheet, cells), selection };
  }
  const suggested = formula === undefined ? input.number : formatFor(formula, codesOf(workbook, sheet));
  const dynamic = formula !== undefined && calculation !== undefined && isForSeveral(formula, index, calculation);
  const at = formula === undefined ? undefined : copier(formula);
  const cells = (all ? placesIn(sheet, target) : [[active.row, active.column] as const]).map(([row, column]): CellChange => {
    const content = at ? { formula: at(row - active.row, column - active.column), ...(dynamic && { dynamic }) }
      : input.value === undefined ? {}
      : { value: input.value };
    return [row, column, cellWith(sheet, row, column, content, formatFrom(workbook, formatOf(sheet, row, column), input, suggested))];
  });
  return chain(workbook, selection,
    () => ({ ops: putCells(index, sheet, cells), selection }),
    (book) => ({ ops: tables && !all ? followEntry(book, index, active) : followTables(book, index), selection }),
    (book) => {
      const { value } = input, isLink = options.links && typeof value === 'string' && ADDRESS.test(value);
      return isLink ? setLink(book, selection, linkFor(value)) : nothing(selection);
    });
}

const ADDRESS = /^(?:(?:https?:\/\/|ftp:\/\/|www\.)[^\s]+|(?:mailto:)?[^\s@:/]+@[^\s@/]+\.[^\s@/]{2,})$/i;
const linkFor = (text: string): { readonly url: string } =>
  ({ url: text.startsWith('www.') ? `http://${text}` : /^[a-z]+:/i.test(text) ? text : `mailto:${text}` });

// A value as it is, with a number format for cells that have none: today's date, the choice from a list, a box that is ticked.
export function enterValue(workbook: Workbook, selection: SheetSelection, value: CellValue, number?: string): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), { row, column } = cellAround(sheet, active);
  if (cutsWhole(sheet, [cellRange({ row, column })])) return nothing(selection);
  const plain = isRichText(value) && isPlain(value) ? plainText(value) : value;
  const format = formatFrom(workbook, formatOf(sheet, row, column), { ...(!isRichText(plain) && { value: plain }) }, number);
  return withTables(
    workbook, index,
    { ops: putCells(index, sheet, [[row, column, cellWith(sheet, row, column, { value: plain }, format)]]), selection },
  );
}

const isPlain = ({ blocks }: RichText): boolean => blocks.every((block) => block.type === 'paragraph' && 'content' in block &&
  block.content.every((inline) => inline.text !== undefined && !Object.keys(inline.props).length));

// Ticks and unticks the boxes that are selected: all are as the first one then is.
export function toggleBoxes(workbook: Workbook, selection: SheetSelection): SheetCommand {
  const { index, sheet, ranges } = seen(workbook, selection);
  const boxes = ranges.flatMap((range) => [...sheet.grid.cells(range)])
    .filter(([, , cell]) => cell.formula === undefined && resolveFormat(workbook, cell.format).checkbox);
  const value = boxes[0]?.[2].value !== true;
  return {
    ops: putCells(index, sheet, boxes.map(([row, column, { format }]) => [row, column, { value, ...(format && { format }) }])),
    selection,
  };
}

// What a cell becomes if some text is typed into it. A formula that cannot be read stays text.
export function cellFrom(workbook: Workbook, sheet: Sheet, row: number, column: number, text: string, locale = 'en-US'): Cell | null {
  const own = formatOf(sheet, row, column), { number } = resolveFormat(workbook, own);
  const input = parseInput(text, { locale, date1904: workbook.calculation.date1904 === true, ...(number !== undefined && { number }) });
  if (input.formula === undefined) {
    return cellWith(
      sheet, row, column, input.value === undefined ? {} : { value: input.value },
      input.value === undefined ? own : formatFrom(workbook, own, input, input.number),
    );
  }
  try {
    const formula = readFormula(input.formula, workbook, locale);
    return cellWith(sheet, row, column, { formula }, formatFrom(workbook, own, input, formatFor(formula, codesOf(workbook, sheet))));
  } catch {
    return cellWith(sheet, row, column, { value: text }, own);
  }
}

// The format a cell has when something is entered: with the number format that this suggests, if it has none.
function formatFrom(
  workbook: Workbook, own: CellFormat | undefined, { value, quotePrefix = false }: CellInput, suggested: string | undefined,
): CellFormat | undefined {
  const { number = 'General', align, quotePrefix: had = false } = resolveFormat(workbook, own);
  const change: CellFormat = {
    ...(suggested !== undefined && number === 'General' && { number: suggested }),
    ...(quotePrefix && { quotePrefix }),
    ...(typeof value === 'string' && value.includes('\n') && !align?.wrap && { align: { wrap: true } }),
  };
  const { quotePrefix: _, ...rest } = own ?? {}, base = had && !quotePrefix ? rest : own ?? {};
  const result = mergeFormat(base, change);
  return Object.keys(result).length ? internFormat(result) : undefined;
}

const codesOf = (workbook: Workbook, home: Sheet) => (row: number, column: number, name: string | undefined): string | undefined => {
  const sheet = name === undefined ? home : workbook.sheets.find((one) => sameName(one.name, name));
  const { number } = sheet ? resolveFormat(workbook, formatOf(sheet, row, column)) : {};
  return number === 'General' ? undefined : number;
};

// ---- and back ----

// What stands in the active cell while it is edited, and in the formula bar. Entered again it gives the same.
export function editableText(workbook: Workbook, selection: SheetSelection, { locale }: EditContext = {}): string {
  const { sheet, active } = selected(workbook, selection), { row, column } = cellAround(sheet, active), cell = sheet.grid.cell(row, column);
  return cell ? textOfCell(workbook, cell, locale) : '';
}

export function textOfCell(workbook: Workbook, cell: Cell, locale = 'en-US'): string {
  const { value, formula } = contentOf(cell), { number, quotePrefix } = resolveFormat(workbook, cell.format);
  if (formula !== undefined) return `=${toLocal(formula, locale)}`;
  if (value === undefined) return '';
  if (isRichText(value)) return plainText(value);
  if (typeof value === 'number') return editableNumber(value, number, locale, workbook.calculation.date1904 === true);
  return (quotePrefix ? "'" : '') + formatValue(value as Scalar).text;
}

function editableNumber(value: number, code: string | undefined, locale: string, date1904: boolean): string {
  const digits = (n: number): string => numberText(n).replace('.', separatorsOf(locale).decimal);
  if (isDateCode(code) && value >= 0) {
    const day = Math.floor(value), seconds = Math.round((value - day) * 86_400), time = seconds % 60 ? 'h:mm:ss AM/PM' : 'h:mm AM/PM';
    // Fractions of a second would be lost.
    if (Math.abs((value - day) * 86_400 - seconds) < 1e-3) {
      const shown = seconds === 0 && day > 0 ? localCode('m/d/yyyy', locale)
        : day === 0 && !date1904 ? time
        : `${localCode('m/d/yyyy', locale)} ${time}`;
      const { text, overflow } = formatValue(value, shown, { locale: 'en-US', date1904 });
      if (!overflow) return text;
    }
  }
  if (!code?.includes('%')) return digits(value);
  // Times 100 without what multiplying leaves behind.
  const [number, power = 0] = String(value).split('e');
  return `${digits(Number(`${number}e${Number(power) + 2}`))}%`;
}

// Where the text of a cell that is not finished belongs: the first cell, if it is merged with others.
export function cellAround(sheet: Sheet, { row, column }: Place): Place {
  const merge = mergeAt(sheet, row, column);
  return merge ? { row: merge.top, column: merge.left } : { row, column };
}
