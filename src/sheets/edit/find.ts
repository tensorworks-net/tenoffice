// Finding cells by what they say or how they look, and replacing in them.
import { chain } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { applyDelta } from '../../core/text/delta.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { anyWordOf } from '../../core/text/edit/words.ts';
import { inlineLength, isParagraph, isRichText, plainText, type RichText } from '../../core/text/text.ts';
import { formatOf, resolveFormat } from '../format.ts';
import { wildcards } from '../formula/functions/criteria.ts';
import type { Cell, CellFormat, Workbook } from '../model.ts';
import { formatValue } from '../number/format.ts';
import { cellName, parseCell } from '../refs.ts';
import { cellFrom, textOfCell } from './enter.ts';
import { changedFormat, restyle, type FormatChange } from './formats.ts';
import {
  cellRange, cutsWhole, isIn, isOneCell, nothing, putCells, select, selected, spillsOf, valuesOf, type CellChange, type EditContext,
  type Place, type SheetCommand, type SheetSelection,
} from './selection.ts';
import { withTables } from './table-cells.ts';

export interface CellQuery {
  readonly text?: string;                  // with * and ?, and ~ before one that is meant itself. Absent: any cell with the format
  readonly regex?: boolean;                // `text` is a regular expression
  readonly anyWord?: boolean;              // `text` is some words, of which any is looked for, with accents or without
  readonly matchCase?: boolean;
  readonly whole?: boolean;                // all of the cell, not a part
  readonly lookIn?: 'formulas' | 'values' | 'comments'; // what is typed, the default, or what is shown
  readonly format?: CellFormat;            // the cell has all of this
  readonly within?: 'sheet' | 'workbook';  // default: the sheet, or the selected cells if there are several
  readonly byColumn?: boolean;             // goes down the columns
}

export interface FoundCell extends Place { readonly sheet: number }

type Pattern = ReturnType<typeof wildcards>;

// Throws a SyntaxError if the regular expression is none.
export function patternOf({ text, regex, matchCase, whole = false, anyWord }: CellQuery): Pattern | undefined {
  if (!text) return undefined;
  if (anyWord) return new RegExp(anyWordOf(text) || '(?!)', 'gimu');
  if (regex) return new RegExp(whole ? `^(?:${text})$` : text, matchCase ? 'gmu' : 'gimu');
  return wildcards(text, whole, matchCase ? 'gsu' : 'gisu');
}

export function find(workbook: Workbook, selection: SheetSelection, query: CellQuery, context: EditContext = {}): FoundCell[] {
  const { index: own, ranges } = selected(workbook, selection), pattern = patternOf(query), found: FoundCell[] = [];
  const { within = 'sheet', lookIn = 'formulas', format, byColumn } = query, says = pattern && saysIt(pattern);
  if (!says && !format) return found;
  const isSome = within === 'sheet' && (ranges.length > 1 || !isOneCell(ranges[0]!)), values = valuesOf(workbook, context);
  const { date1904 = false } = workbook.calculation, { locale = 'en-US' } = context;
  workbook.sheets.forEach((sheet, index) => {
    if (within === 'sheet' ? index !== own : sheet.state === 'hidden' || sheet.state === 'veryHidden') return;
    const places: FoundCell[] = [], add = (row: number, column: number): void => {
      if (
        (!isSome || ranges.some((range) => isIn(range, row, column))) &&
        (!format || hasFormat(resolveFormat(workbook, formatOf(sheet, row, column)), format))
      ) places.push({ sheet: index, row, column });
    };
    if (lookIn === 'comments' && says) {
      const cells = new Set((sheet.comments ?? []).filter(({ text }) => says(plainText(text))).map(({ cell }) => cell));
      const inOrder = [...cells].flatMap((cell) => parseCell(cell) ?? []).sort((a, b) => a.row - b.row || a.column - b.column);
      for (const { row, column } of inOrder) add(row, column);
    } else {
      for (const [row, column, cell] of sheet.grid.cells()) {
        if (!says) add(row, column);
        else if (cell.value !== undefined || cell.formula !== undefined) {
          const text = lookIn === 'formulas' ? textOfCell(workbook, cell, locale)
            : isRichText(cell.value) ? plainText(cell.value)
            : formatValue(values.value(index, row, column), resolveFormat(workbook, cell.format).number, { locale, date1904 }).text;
          if (says(text)) add(row, column);
        }
      }
    }
    if (byColumn) places.sort((a, b) => a.column - b.column || a.row - b.row);
    for (const place of places) found.push(place); // there may be more than fit in one call
  });
  return found;
}

const saysIt = (pattern: Pattern) => (text: string): boolean => {
  if (pattern instanceof RegExp) pattern.lastIndex = 0;
  return pattern.test(text);
};

function hasFormat(format: object, wanted: object): boolean {
  return Object.entries(wanted).every(([key, value]) => {
    const own = entryOf(format as Record<string, unknown>, key);
    return typeof value === 'object' && value !== null && typeof own === 'object' && own !== null && !('type' in value) && key !== 'color'
      ? hasFormat(own, value)
      : equal(own, value);
  });
}

export interface Replacement {
  readonly text?: string;                  // for a regular expression with $1 and its like
  readonly format?: FormatChange;
}

// Replaces in cells that were found with `query`: the text is then as if it was typed. Array formulas, what formulas have spilled and
// comments stay as they are.
export function replace(
  workbook: Workbook, selection: SheetSelection, found: readonly FoundCell[], query: CellQuery,
  { text, format }: Replacement, { locale }: EditContext = {},
): SheetCommand {
  const pattern = patternOf(query), bySheet = Map.groupBy(found, ({ sheet }) => sheet);
  const insert = text === undefined || query.regex ? text : text.replaceAll('$', '$$$$');
  return chain(workbook, selection, ...[...bySheet].flatMap(([index, cells]) => [
    (book: Workbook) => {
      if (!pattern || insert === undefined || query.lookIn === 'comments') return nothing(selection);
      const sheet = book.sheets[index]!, spills = spillsOf(sheet), changes = cells.flatMap(({ row, column }): CellChange[] => {
        const cell = sheet.grid.cell(row, column);
        const isResult = cell?.formula === undefined && spills.some(({ area }) => isIn(area, row, column));
        if (!cell || isResult || cutsWhole(sheet, [cellRange({ row, column })])) return [];
        if ((cell.array !== undefined && !cell.dynamic) || cell.table) return [];
        if (isRichText(cell.value)) return [[row, column, { ...cell, value: replacedIn(cell.value, pattern, insert) }]];
        const old = textOfCell(book, cell, locale), now = pattern instanceof RegExp ? old.replace(pattern, insert) : replaceLong(old, pattern, text!);
        return now === old ? [] : [[row, column, keepSpill(cell, cellFrom(book, sheet, row, column, now, locale))]];
      });
      return withTables(book, index, { ops: putCells(index, sheet, changes), selection });
    },
    (book: Workbook) => ({
      ops: format ? restyle(index, book.sheets[index]!, cells.map(cellRange), (own) => changedFormat(own, format)) : [],
      selection,
    }),
  ]));
}

export function replaceAll(
  workbook: Workbook, selection: SheetSelection, query: CellQuery, replacement: Replacement, context: EditContext = {},
): SheetCommand & { readonly count: number } {
  const found = find(workbook, selection, query, context);
  return { ...replace(workbook, selection, found, query, replacement, context), count: found.length };
}

// The next cell after the active one, or before it, going round at the end. Within selected cells, only the active one changes.
export function findNext(
  workbook: Workbook, selection: SheetSelection, query: CellQuery, direction: 1 | -1 = 1, context: EditContext = {},
): SheetSelection | undefined {
  const { index, active, ranges } = selected(workbook, selection), all = find(workbook, selection, query, context);
  const place = ({ sheet, row, column }: FoundCell): number[] => (query.byColumn ? [sheet, column, row] : [sheet, row, column]);
  const here = place({ sheet: index, ...active }), order = (cell: FoundCell): number => place(cell).map((at, i) => at - here[i]!).find((by) => by !== 0) ?? 0;
  const next = direction > 0 ? all.find((cell) => order(cell) > 0) ?? all[0] : all.findLast((cell) => order(cell) < 0) ?? all.at(-1);
  if (!next) return undefined;
  const name = cellName(next.row, next.column), isWithin = next.sheet === index && (ranges.length > 1 || !isOneCell(ranges[0]!));
  return isWithin && ranges.some((range) => isIn(range, next.row, next.column)) ? { ...selection, active: name } : select(next.sheet, name);
}

const keepSpill = ({ dynamic }: Cell, cell: Cell | null): Cell | null =>
  (dynamic && cell?.formula !== undefined ? { ...cell, dynamic } : cell);

// Keeps the look of what is around. The new letters are as the first of the old ones.
function replaceLong(text: string, pattern: Exclude<Pattern, RegExp>, replacement: string): string {
  let at = 0, result = '';
  for (const match of pattern.matches(text)) {
    result += text.slice(at, match.index) + replacement;
    at = match.index + match[0].length;
  }
  return result + text.slice(at);
}

function replacedIn(value: RichText, pattern: Pattern, insert: string): RichText {
  const text = plainText(value);
  const once = pattern instanceof RegExp ? new RegExp(pattern.source, pattern.flags.replace('g', '')) : undefined;
  const matches = pattern instanceof RegExp ? [...text.matchAll(pattern)] : [...pattern.matches(text)];
  // The last match first, so that the others stay where they are.
  return matches.filter((match) => match[0]).reverse().reduce((now, match) => {
    const all = match[0], replaced = once ? all.replace(once, insert) : insert.replaceAll('$$', '$'), before = match.index ? [{ retain: match.index }] : [];
    const there = replaced ? [{ insert: replaced, props: propsAt(value, match.index) }] : [];
    return applyDelta(now, [...before, ...there, { delete: all.length }]);
  }, value);
}

function propsAt({ blocks }: RichText, offset: number): CharacterProps {
  let left = offset;
  for (const block of blocks) {
    if (!isParagraph(block)) continue;
    for (const inline of block.content) {
      const length = inlineLength(inline);
      if (left < length) return inline.props;
      left -= length;
    }
    left--;                                // the mark
  }
  return {};
}
