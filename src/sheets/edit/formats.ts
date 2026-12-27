// How cells look: fonts, fills, number formats, styles. Whole rows and columns keep their format themselves, so that a
// million cells do not each have to have one.
import { chain, type Op } from '../../core/document/op.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { thereIs } from '../../core/error.ts';
import { isRichText, type RichText } from '../../core/text/text.ts';
import { BUILT_IN_STYLES } from '../built-in.ts';
import { APPLIES, formatAt, formatOf, formatOver, internFormat, mergeFormat, resolveFormat, styleFormat } from '../format.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import type { CellFormat, Sheet, Workbook } from '../model.ts';
import { generalText } from '../number/decimal.ts';
import { LineEdits, type Axis } from './lines.ts';
import { apart } from './ranges.ts';
import {
  cellWith, contentOf, heightOf, isIn, MOST, PLAIN, putCells, selected, widthOf, type CellChange, type SheetCommand, type SheetSelection,
} from './selection.ts';
import { seen } from './visible.ts';

// What to change about a format. A property that is null is taken away, so that the cell follows its style there.
type Nullable<T> = { readonly [K in keyof T]?: T[K] | null };
export type FormatChange = Omit<Nullable<CellFormat>, 'font' | 'borders' | 'align'> & {
  readonly font?: Nullable<NonNullable<CellFormat['font']>> | null;
  readonly borders?: Nullable<NonNullable<CellFormat['borders']>> | null;
  readonly align?: Nullable<NonNullable<CellFormat['align']>> | null;
};

export const formatCells = (workbook: Workbook, selection: SheetSelection, change: FormatChange): SheetCommand => {
  const { index, sheet, ranges } = seen(workbook, selection);
  return { ops: restyle(index, sheet, ranges, (format) => changedFormat(format, change), Object.keys(change.font ?? {})), selection };
};

// Bold, italic and so on, on or off for all as the active cell does not have it or does.
export function toggleText(workbook: Workbook, selection: SheetSelection, what: 'bold' | 'italic' | 'underline' | 'strike'): SheetCommand {
  const { sheet, active } = selected(workbook, selection), now = formatAt(workbook, sheet, active.row, active.column).font?.[what];
  const isOn = now === true || (typeof now === 'string' && now !== 'none'), isText = what === 'underline' || what === 'strike';
  return formatCells(workbook, selection, { font: { [what]: isText ? (isOn ? 'none' : 'single') : !isOn } });
}

// The sizes that Excel goes through; beyond them by tens, below them by ones.
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];

// Larger or smaller, all as large as the active cell is then.
export function resizeText(workbook: Workbook, selection: SheetSelection, direction: 1 | -1): SheetCommand {
  const { sheet, active } = selected(workbook, selection), size = formatAt(workbook, sheet, active.row, active.column).font?.size ?? 11;
  const next = direction > 0 ? SIZES.find((one) => one > size) ?? size + 10 : size > 72 ? Math.max(72, size - 10) : SIZES.findLast((one) => one < size) ?? size - 1;
  return formatCells(workbook, selection, { font: { size: Math.max(1, Math.min(409, next)) } });
}

// A named style: one that the workbook has, or one of Excel's, which it then gets. What it does not apply stays as it looks.
export function applyStyle(workbook: Workbook, selection: SheetSelection, name: string): SheetCommand {
  const { index, sheet, ranges } = seen(workbook, selection);
  if (!ranges.length) return { ops: [], selection };
  const made = Object.hasOwn(workbook.styles, name) || !Object.hasOwn(BUILT_IN_STYLES, name) ? undefined : entryOf(BUILT_IN_STYLES, name);
  if (made) {
    return chain(workbook, selection,
      () => ({ ops: [{ path: ['styles', name], set: made }], selection }), (book) => applyStyle(book, selection, name));
  }
  const { styles } = workbook, { applies } = thereIs(entryOf(styles, name), `style '${name}'`);
  const base = styleFormat(styles, name);
  return { ops: restyle(index, sheet, ranges, (format) => {
    if (!applies) return { style: name };
    const full: Record<string, unknown> = { ...resolveFormat(workbook, format) };
    for (const part of applies) {
      for (const key of APPLIES[part]) {
        if (base[key] === undefined) delete full[key];
        else full[key] = base[key];
      }
    }
    return { ...formatOver(base, full), style: name };
  }), selection };
}

// More or fewer decimals. In General it depends on how many there are to see in the active cell.
export function changeDecimals(workbook: Workbook, selection: SheetSelection, by: 1 | -1): SheetCommand {
  const { index, sheet, ranges, active } = seen(workbook, selection), value = sheet.grid.cell(active.row, active.column)?.value;
  const shown = typeof value === 'number' ? generalText(value)?.split('.')[1]?.length ?? 0 : 0;
  return { ops: restyle(index, sheet, ranges, (format) => {
    const { number = 'General' } = resolveFormat(workbook, format);
    return changedFormat(format, { number: number === 'General' ? withPlaces(Math.max(0, shown + by)) : withDecimals(number, by) });
  }), selection };
}

const withPlaces = (places: number): string => (places ? `0.${'0'.repeat(places)}` : '0');

const PART = /"[^"]*"|\\.|\[[^\]]{0,255}\]|_.|\*.|E[+-][0#?]+|\.[0#?]*|[0#?](?:[0#?,]*[0#?])?|;|[^]/gi;

export function withDecimals(code: string, by: number): string {
  if (/[ymdhs]|\//i.test(code.replace(/"[^"]*"|\\.|\[[^\]]{0,255}\]|_.|\*./g, ''))) return code;
  const parts = code.match(PART) ?? [];
  let isDone = false;
  return parts.map((part, i) => {
    if (part === ';') isDone = false;
    if (isDone) return part;
    if (part.startsWith('.')) {
      isDone = true;
      return part.length - 1 + by > 0 ? `.${by > 0 ? part.slice(1) + '0'.repeat(by) : part.slice(1, by)}` : '';
    }
    if (!/^[0#?]/.test(part) || parts[i + 1]?.startsWith('.')) return part;
    isDone = true;
    return by > 0 ? `${part}.${'0'.repeat(by)}` : part;
  }).join('');
}

// ---- what there is ----

// The properties, with all that styles say, that all selected cells have in common. What is missing differs.
export function commonFormat(workbook: Workbook, selection: SheetSelection): CellFormat {
  const { sheet, ranges } = selected(workbook, selection);
  let common: CellFormat | undefined;
  for (const format of formatsIn(sheet, ranges)) {
    const full = resolveFormat(workbook, format);
    common = common ? shared(common, full) : full;
  }
  return common ?? {};
}

// Rows or columns that have something of their own.
interface FormattedLines {
  readonly at: number;
  readonly count: number;
  readonly info: { readonly format?: CellFormat };
}

function formatsIn(sheet: Sheet, ranges: readonly CellRange[]): Set<CellFormat | undefined> {
  const found = new Set<CellFormat | undefined>(), { grid } = sheet;
  for (const range of ranges) {
    let blank = (range.bottom - range.top + 1) * (range.right - range.left + 1);
    for (const [, , { format }] of grid.cells(range)) {
      found.add(format);
      blank--;
    }
    if (!blank) continue;
    let rows = range.bottom - range.top + 1, columns = range.right - range.left + 1;
    const inLines = (list: Iterable<FormattedLines>, first: number, last: number): number => {
      let count = 0;
      for (const { at, count: size, info } of list) {
        const inside = Math.min(at + size - 1, last) - Math.max(at, first) + 1;
        if (inside <= 0 || !info.format) continue;
        found.add(info.format);
        count += inside;
      }
      return count;
    };
    rows -= inLines(grid.rowInfos, range.top, range.bottom);
    if (rows) columns -= inLines(grid.columnInfos, range.left, range.right);
    if (rows && columns) found.add(undefined);
  }
  return found;
}

function shared<T extends object>(a: T, b: T): T {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(a)) {
    const other = entryOf(b as Record<string, unknown>, key);
    if (equal(value, other)) setEntry(result, key, value);
    else if ((key === 'font' || key === 'borders' || key === 'align') && value && other) {
      result[key] = shared(value as object, other as object);
    }
  }
  return result as T;
}

// ---- changing formats ----

const PARTS = ['font', 'borders', 'align'] as const;

export function changedFormat(format: CellFormat | undefined, change: FormatChange): CellFormat | undefined {
  const isSet = ([, value]: [string, unknown]): boolean => value !== null && value !== undefined;
  const said: Record<string, unknown> = Object.fromEntries(Object.entries(change).filter(isSet));
  for (const part of PARTS) if (said[part]) said[part] = Object.fromEntries(Object.entries(said[part] as object).filter(isSet));
  const result: Record<string, unknown> = { ...mergeFormat(format ?? {}, said) };
  for (const [key, value] of Object.entries(change)) if (value === null) delete result[key];
  for (const part of PARTS) {
    const own = { ...(result[part] as Record<string, unknown> | undefined) };
    for (const [key, value] of Object.entries(change[part] ?? {})) if (value === null) delete own[key];
    if (Object.keys(own).length) result[part] = own;
    else delete result[part];
  }
  return Object.keys(result).length ? result : undefined;
}

// Gives all cells of some ranges another format. Ranges that go over most of the sheet are changed as columns or rows. As
// a cell that is not there looks like its row or else its column, some then have to be made: those that a row and a
// column cross in, and those beside the range, that are to stay as they are.
export function restyle(
  index: number, sheet: Sheet, ranges: readonly CellRange[],
  change: (format: CellFormat | undefined) => CellFormat | undefined, fontKeys: readonly string[] = [],
): Op[] {
  const known = new Map<CellFormat | undefined, CellFormat | undefined>(), { grid } = sheet;
  const lines: Record<Axis, [at: number, count: number, change: object][]> = { rows: [], columns: [] };
  const cells = new Map<number, CellChange>();
  const next = (format: CellFormat | undefined): CellFormat | undefined => {
    if (!known.has(format)) {
      const result = change(format);
      known.set(
        format,
        result === undefined || Object.keys(result).length === 0 ? undefined : equal(result, format) ? format : internFormat(result),
      );
    }
    return known.get(format);
  };
  const put = (row: number, column: number, format: CellFormat | undefined): void => {
    const cell = grid.cell(row, column), content = contentOf(cell);
    const value = fontKeys.length && isRichText(content.value) ? { ...content, value: withoutFont(content.value, fontKeys) } : content;
    // Its row or column may be about to change, so what it looks like is said even if that is how they look now.
    cells.set(row * MAX_COLUMNS + column, [row, column, cellWith(sheet, row, column, value, format) ?? (format ? { format } : null)]);
  };
  const areas = apart(ranges);
  // The range goes from `start` to `end` in each of the lines; `format` is that of a line, `across` that of one that crosses it.
  const inLines = (axis: 'rows' | 'columns', range: CellRange, isAll = false): void => {
    const { top, left, bottom, right } = range, [first, last, start, end] = axis === 'rows' ? [top, bottom, left, right] : [left, right, top, bottom];
    const others = areas.filter((area) => area !== range); // which say themselves how their cells look
    const isRows = axis === 'rows', own = isRows ? grid.rowInfos : grid.columnInfos, crossing = isRows ? grid.columnInfos : grid.rowInfos;
    const makePut = (line: number, cross: number, format: CellFormat | undefined): void => {
      const [row, column] = isRows ? [line, cross] : [cross, line];
      if (!grid.cell(row, column) && !others.some((area) => isIn(area, row, column))) put(row, column, format ?? PLAIN);
    };
    for (const { from, to, format } of stretches(own, first, last)) {
      const now = next(format);
      if (now !== format) lines[axis].push([from, to - from + 1, { format: now ?? null }]);
      for (const { from: a, to: b, format: across } of isAll ? [] : stretches(crossing, 0, (isRows ? MAX_COLUMNS : MAX_ROWS) - 1)) {
        for (let cross = a; cross <= b; cross++) {
          const isWithin = cross >= start && cross <= end;
          if (isWithin && !across) { cross = end; continue; } // these look like the line
          // A row's format is above that of a column.
          const seen = isRows ? format ?? across : across ?? format, after = isWithin ? next(seen) : seen;
          const without = isRows ? now ?? across : across ?? now;
          if (after !== without) for (let line = from; line <= to; line++) makePut(line, cross, after);
        }
      }
    }
  };
  for (const range of areas) {
    const { top, left, bottom, right } = range, tall = heightOf(range), wide = widthOf(range);
    // As columns, rows or cells, whichever is the fewest cells: those beside it, that have to say how they looked before, or its own. If
    // they are too many for a browser even so, as under a filter that hides a thousand rows, nothing is done rather than a part of it.
    const asColumns = (MAX_ROWS - tall) * wide, asRows = (MAX_COLUMNS - wide) * tall, fewest = Math.min(asColumns, asRows, tall * wide);
    if (fewest > MOST) return [];
    if (fewest === asColumns) {
      const isAll = asRows === 0;
      inLines('columns', range, isAll);
      if (isAll) {
        for (const { from, to, format } of stretches(grid.rowInfos, 0, bottom)) {
          if (format && next(format) !== format) lines.rows.push([from, to - from + 1, { format: next(format) ?? null }]);
        }
      }
    } else if (fewest === asRows) inLines('rows', range);
    else {
      for (let row = top; row <= bottom; row++) {
        for (let column = left; column <= right; column++) {
          const format = grid.cell(row, column) ? undefined : formatOf(sheet, row, column);
          if (next(format) !== format) put(row, column, next(format));
        }
      }
    }
    for (const [row, column, { format }] of grid.cells(range)) put(row, column, next(format));
  }
  const lineOps = (['columns', 'rows'] as const).flatMap((axis) => {
    const edits = new LineEdits(axis);
    for (const edit of lines[axis].sort(([a], [b]) => a - b)) edits.add(...edit);
    return edits.ops(index);
  });
  return [...lineOps, ...putCells(index, sheet, cells.values())];
}

// Rows or columns from one to another, those with the same format together, with those that have none.
function* stretches(
  infos: Iterable<{ readonly at: number; readonly count: number; readonly info: { readonly format?: CellFormat } }>,
  first: number, last: number,
): Generator<{ readonly from: number; readonly to: number; readonly format: CellFormat | undefined }> {
  let from = first;
  for (const { at, count, info } of infos) {
    if (at + count <= from || !info.format) continue;
    if (at > last) break;
    if (at > from) yield { from, to: at - 1, format: undefined };
    yield { from: Math.max(at, from), to: Math.min(at + count - 1, last), format: info.format };
    from = at + count;
  }
  if (from <= last) yield { from, to: last, format: undefined };
}

// What a whole cell is given, its characters no longer say differently.
function withoutFont(text: RichText, keys: readonly string[]): RichText {
  const without = <T extends { readonly props: object }>(inline: T): T =>
    ({ ...inline, props: Object.fromEntries(Object.entries(inline.props).filter(([key]) => !keys.includes(key))) });
  return { ...text, blocks: text.blocks.map((block) => ('content' in block ? { ...block, content: block.content.map(without) } : block)) };
}
