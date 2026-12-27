// Pasting what was copied: all of it, or only values, formulas or formats; turned, added to what is there, or as links to
// the source. Relative places in formulas move along.
import { applyAll, chain, type Op, type Path } from '../../core/document/op.ts';
import { newId } from '../../core/document/patch.ts';
import { newGuid } from '../../core/drawing/edit/ids.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import { formatOf, formatOver, internFormat, resolveFormat } from '../format.ts';
import { constantText } from '../formula/print.ts';
import { copier } from '../formula/rewrite.ts';
import { rewrite } from '../formula/tokens.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import type { Cell, CellComment, CellFormat, Sheet, Workbook } from '../model.ts';
import {
  areaName, bounds, cellName, contains, intersection, parseArea, parseRange, parseRanges, prefixName, rangeName, rangesName,
  type Place as FixedPlace,
} from '../refs.ts';
import { renameInFormula } from '../shift.ts';
import { cutConditions, cutLinks, rebased, removeComments, removePivots, unmerge } from './attached.ts';
import { countOf, keyOf, piecesOf, translated, wholeOf, type CellClip, type Piece } from './clip.ts';
import { changedFormat, restyle } from './formats.ts';
import { LineEdits } from './lines.ts';
import { joined, meeting } from './ranges.ts';
import {
  cellWith, contentOf, cutsWhole, heightOf, isCovered, isIn, isOneCell, isTooMuch, MOST, nothing, placesIn, putCells, select, selected,
  spillsOf, usedPart, wholesIn, widthOf, type CellChange, type Place, type SheetCommand, type SheetSelection,
} from './selection.ts';
import { followPaste, freeTableName, tablesOf } from './table-cells.ts';
import { seen } from './visible.ts';
import { USUAL_COLUMN } from '../widths.ts';

export interface Parts {
  readonly content?: 'formulas' | 'values';
  readonly format?: 'all' | 'number' | 'noBorders';
  readonly merges?: boolean;
  readonly conditions?: boolean;
  readonly validations?: boolean;
  readonly links?: boolean;
  readonly comments?: boolean;
  readonly tables?: boolean;
  readonly widths?: boolean | 'given';     // only those that are not the usual one
}

const ALL: Parts = {
  content: 'formulas', format: 'all', merges: true, conditions: true, validations: true, links: true, comments: true,
  tables: true,
};
// What goes along when cells are filled from others.
export const FILL: Parts = { content: 'formulas', format: 'all', merges: true, conditions: true, validations: true, widths: false };
const WHAT = {
  all: ALL,
  page: { content: 'values', format: 'all', merges: true, links: true, widths: 'given' }, // from and for other applications
  allWithWidths: { ...ALL, widths: true },
  allButBorders: { ...ALL, format: 'noBorders' },
  formulas: { content: 'formulas' },
  formulasAndNumbers: { content: 'formulas', format: 'number' },
  values: { content: 'values' },
  valuesAndNumbers: { content: 'values', format: 'number' },
  valuesAndFormats: { content: 'values', format: 'all', merges: true, conditions: true },
  formats: { format: 'all', merges: true, conditions: true },
  conditions: { conditions: true },
  validations: { validations: true },
  comments: { comments: true },
  widths: { widths: true },
} satisfies Readonly<Record<string, Parts>>;

export type PasteWhat = keyof typeof WHAT;

export interface PasteOptions {
  readonly what?: PasteWhat;               // default 'all'
  readonly operation?: '+' | '-' | '*' | '/'; // with what is there
  readonly skipBlanks?: boolean;           // where nothing was copied, what is there stays
  readonly transpose?: boolean;
  readonly link?: boolean;                 // formulas that refer to the source, instead of its contents
}

// Into the selected cells: once from the first of them on, or as often as it fits in if it does so exactly. Nothing happens
// if it does not fit in the sheet, would lie over itself, or would change a part of an array formula or get under merged
// cells.
export function paste(workbook: Workbook, selection: SheetSelection, clip: CellClip, options: PasteOptions = {}): SheetCommand {
  const { transpose = false } = options, whole = wholeOf(clip);
  const size = transpose ? [countOf(clip.columns), countOf(clip.rows)] as const : [countOf(clip.rows), countOf(clip.columns)] as const;
  if (transpose && whole) return nothing(selection);
  const parts: Parts = WHAT[options.what ?? 'all'], isOne = size[0] === 1 && size[1] === 1;
  const { index, sheet, ranges, active } = (isOne ? seen : selected)(workbook, selection), landing = landingOf(sheet, ranges, size, parts);
  if (!landing || landing.areas.some(({ top, left }) => (whole === 'columns' && top > 0) || (whole === 'rows' && left > 0))) {
    return nothing(selection);
  }
  // One cell may go into whole columns, which then have its format themselves.
  const { areas, covered } = landing;
  const places = isOne ? placesIn(sheet, areas).map(([row, column]) => ({ row, column })) : areas.flatMap((area) => placesFor(area, size));
  if (!places.length) return nothing(selection); // only cells under a merged one
  const spread = isOne && parts.format === 'all', cellParts: Parts = spread ? { ...(parts.content && { content: parts.content }) } : parts;
  const result = chain(workbook, selection,
    () => ({ ops: [...unmerge(index, sheet, covered), ...(parts.content ? removePivots(index, sheet, areas) : [])], selection }),
    () => ({
      ops: spread ? restyle(index, sheet, areas, () => cellFormat(workbook, clip, clip.rows[0]![0], clip.columns[0]![0])) : [],
      selection,
    }),
    () => ({ ops: linesFor(index, sheet, clip, places, parts, whole), selection }),
    (book) => {
      const cells = new Map<number, CellChange>();
      for (const place of places) {
        for (const cell of pastedCells(book, index, clip, place, cellParts, options)) cells.set(keyOf(cell[0], cell[1]), cell);
      }
      return { ops: putCells(index, book.sheets[index]!, cells.values()), selection };
    },
    (book) => ({ ops: attach(book, index, clip, places, areas, parts, transpose, isOne), selection }),
    (book) => ({ ops: parts.content ? areas.flatMap((area) => followPaste(book, index, area)) : [], selection }));
  return isOne ? result : {
    ops: result.ops,
    selection: select(index, areas, areas.some((area) => isIn(area, active.row, active.column)) ? active : undefined),
  };
}

// Where something of a size goes, and the merged cells that have to come apart for its content. Undefined if it cannot go there.
export function landingOf(
  sheet: Sheet, ranges: readonly CellRange[], size: readonly [height: number, width: number],
  { content, merges }: Pick<Parts, 'content' | 'merges'>,
): { readonly areas: readonly CellRange[]; readonly covered: readonly CellRange[] } | undefined {
  const areas = ranges.map((range) => targetOf(sheet, range, size)), isOne = size[0] === 1 && size[1] === 1;
  if (
    (!isOne && areas.some((area) => heightOf(area) > size[0] || widthOf(area) > size[1]) && isTooMuch(areas)) || // as it is repeated
    areas.some((range) => range.bottom >= MAX_ROWS || range.right >= MAX_COLUMNS) || (content && cutsWhole(sheet, areas)) ||
    (!isOne && areas.some((range, i) => areas.some((other, j) => j < i && intersection(other, range))))
  ) return undefined;
  const covered = content && !merges && !isOne
    ? (sheet.merges ?? []).flatMap((merge) => parseRange(merge) ?? []).filter((merge) => areas.some((area) => intersection(area, merge)))
    : [];
  return covered.every((merge) => areas.some((area) => contains(area, merge))) ? { areas, covered } : undefined;
}

function targetOf(sheet: Sheet, range: CellRange, [height, width]: readonly [number, number]): CellRange {
  const { top, left } = range, tall = heightOf(range), wide = widthOf(range);
  if (tall % height || wide % width) return { top, left, bottom: top + height - 1, right: left + width - 1 };
  if (tall * wide <= MOST || (height === 1 && width === 1) || height === tall) return range;
  // Whole columns and rows are filled as far as the sheet is used.
  const { bottom, right } = usedPart(sheet, range) ?? { bottom: top, right: left };
  const upTo = (last: number, first: number, size: number): number => first + Math.ceil((last - first + 1) / size) * size - 1;
  return { top, left, bottom: Math.min(range.bottom, upTo(bottom, top, height)), right: Math.min(range.right, upTo(right, left, width)) };
}

function placesFor({ top, left, bottom, right }: CellRange, [height, width]: readonly [number, number]): Place[] {
  const places: Place[] = [];
  for (let row = top; row <= bottom; row += height) for (let column = left; column <= right; column += width) places.push({ row, column });
  return places;
}

// ---- cells ----

const isForeign = (workbook: Workbook, clip: CellClip): boolean => clip.workbook !== workbook && clip.workbook.styles !== workbook.styles;

// How a cell that was copied is to look here. In another workbook the styles it has may be missing or look differently.
function cellFormat(workbook: Workbook, clip: CellClip, row: number, column: number): CellFormat | undefined {
  const format = formatOf(clip.workbook.sheets[clip.sheet]!, row, column);
  return isForeign(workbook, clip) ? formatOver(resolveFormat(workbook, undefined), resolveFormat(clip.workbook, format)) : format;
}

const SYMBOLS = {
  '+': (a: number, b: number) => a + b, '-': (a: number, b: number) => a - b, '*': (a: number, b: number) => a * b,
  '/': (a: number, b: number) => a / b,
};

function* pastedCells(
  workbook: Workbook, index: number, clip: CellClip, at: Place, parts: Parts,
  { operation, skipBlanks, transpose = false, link }: PasteOptions,
): Generator<CellChange> {
  if (!parts.content && !parts.format) return;
  const from = clip.workbook.sheets[clip.sheet]!, target = workbook.sheets[index]!, isElsewhere = isForeign(workbook, clip);
  const formats = new Map<CellFormat | undefined, CellFormat | undefined>();
  const copiers = new Map<string, (rows: number, columns: number) => string>();
  const formatFor = (row: number, column: number): CellFormat | undefined => {
    const format = formatOf(from, row, column);
    if (!formats.has(format)) formats.set(format, cellFormat(workbook, clip, row, column));
    return formats.get(format);
  };
  const adjusted = (formula: string, rows: number, columns: number): string => {
    let write = copiers.get(formula);
    if (!write) copiers.set(formula, (write = copier(formula)));
    return write(rows, columns);
  };
  const results = parts.content && clip.filled.some(({ isWhole }) => parts.content === 'values' || link || !isWhole)
    ? clip.results : undefined;
  for (const piece of piecesOf(clip)) {
    for (const [row, column] of placesOf(piece, from, target, at, transpose, results)) {
      const down = piece.row + row - piece.range.top, across = piece.column + column - piece.range.left;
      const to = transpose ? { row: at.row + across, column: at.column + down } : { row: at.row + down, column: at.column + across };
      const source = from.grid.cell(row, column), old = target.grid.cell(to.row, to.column);
      const result = clip.results.get(keyOf(row, column)) ?? source?.value;
      const isBlank = result === undefined && source?.formula === undefined;
      const isUnder = parts.content && parts.merges && (skipBlanks || link || operation) && isCovered(from, row, column);
      if (skipBlanks && isBlank && !isUnder) continue;
      let content = contentOf(old);
      if (isUnder) content = {};
      else if (parts.content) {
        const area = clip.filled.find(({ range }) => isIn(range, row, column));
        if (link) {
          content = { formula: `${clip.sheet === index && !isElsewhere ? '' : prefixName({ sheet: from.name })}${cellName(row, column)}` };
        } else if (parts.content === 'values' || (area && !area.isWhole)) content = result === undefined ? {} : { value: result };
        else if (area && source?.formula === undefined && !source?.table) content = {}; // filled by a formula that is copied too
        else if (source?.formula !== undefined) {
          const formula = transpose
            ? turned(source.formula, { row, column }, to)
            : adjusted(source.formula, to.row - row, to.column - column);
          // Where it spills to is found out there.
          const isArray = source.array !== undefined && !source.dynamic;
          const array = isArray && area ? rangeName(translated(clip, area.range, at, transpose)[0]!) : undefined;
          content = { formula, ...(source.dynamic && { dynamic: true }), ...(array && { array }) };
        } else content = contentOf(source);
        if (operation) content = combined(contentOf(old), content, operation);
      }
      const own = formatFor(row, column), had = formatOf(target, to.row, to.column);
      const format = parts.format === 'all' ? own : parts.format === 'noBorders' ? changedFormat(own, { borders: had?.borders ?? null })
        : parts.format === 'number'
          ? changedFormat(had, { number: resolveFormat(clip.workbook, formatOf(from, row, column)).number ?? null })
          : had;
      yield [to.row, to.column, cellWith(target, to.row, to.column, content, format && internFormat(format))];
    }
  }
}

// All places of a piece; of whole rows and columns, and where it has more than can be gone through, only those with a cell on
// either side, and of one that goes to the end of the sheet those before the last cell there is.
function* placesOf(
  { range, row: down, column: across }: Piece, from: Sheet, target: Sheet, at: Place, transpose: boolean,
  results: CellClip['results'] | undefined,
): Generator<readonly [number, number]> {
  const { top, left, bottom, right } = range, rows = at.row + down - top, columns = at.column + across - left;
  if (bottom - top + 1 < MAX_ROWS && right - left + 1 < MAX_COLUMNS) {
    const here = from.grid.used, there = target.grid.used;
    const lastRow = bottom < MAX_ROWS - 1 || transpose || results?.size ? bottom : Math.max(here?.bottom ?? 0, (there?.bottom ?? 0) - rows);
    const lastColumn = right < MAX_COLUMNS - 1 || transpose || results?.size ? right : Math.max(here?.right ?? 0, (there?.right ?? 0) - columns);
    const used = { top, left, bottom: Math.min(bottom, lastRow), right: Math.min(right, lastColumn) };
    if (heightOf(used) * widthOf(used) <= MOST) {
      for (let row = top; row <= used.bottom; row++) for (let column = left; column <= used.right; column++) yield [row, column];
      return;
    }
  }
  const seen = new Set<number>();
  for (const [row, column] of from.grid.cells(range)) {
    seen.add(keyOf(row, column));
    yield [row, column];
  }
  // Calculated results may be the only contents of these cells.
  if (results) for (const key of results.keys()) {
    const row = Math.floor(key / MAX_COLUMNS), column = key % MAX_COLUMNS;
    if (seen.has(key) || !isIn(range, row, column)) continue;
    seen.add(key);
    yield [row, column];
  }
  const [height, width] = transpose ? [right - left, bottom - top] : [bottom - top, right - left];
  const first = transpose ? { row: at.row + across, column: at.column + down } : { row: at.row + down, column: at.column + across };
  for (const [r, c] of target.grid.cells({ top: first.row, left: first.column, bottom: first.row + height, right: first.column + width })) {
    const [row, column] = transpose ? [top + c - first.column, left + r - first.row] : [top + r - first.row, left + c - first.column];
    if (!seen.has(keyOf(row, column))) yield [row, column];
  }
}

// What is there and what comes, as one: numbers are computed, with formulas it becomes a formula.
function combined(old: Omit<Cell, 'format'>, content: Omit<Cell, 'format'>, operation: keyof typeof SYMBOLS): Omit<Cell, 'format'> {
  const a = old.value ?? 0, b = content.value ?? 0;
  if (old.formula === undefined && content.formula === undefined) {
    if (typeof a !== 'number' || typeof b !== 'number') return old;
    return { value: operation === '/' && b === 0 ? { error: '#DIV/0!' } : SYMBOLS[operation](a, b) };
  }
  const text = ({ formula }: Omit<Cell, 'format'>, value: typeof a): string =>
    (formula !== undefined ? `(${formula})` : isRichText(value) ? constantText(plainText(value)) : constantText(value));
  return { formula: `${text(old, a)}${operation}${text(content, b)}` };
}

// A formula of a cell that goes from one place to another with rows and columns exchanged: what was two rows above is now
// two columns to the left.
function turned(formula: string, from: Place, to: Place): string {
  return rewrite(formula, ({ type, text }) => {
    const area = type === 'area' ? parseArea(text) : undefined;
    if (!area) return text;
    let isOutside = false;
    const turn = ({ row, column, fixedRow, fixedColumn }: FixedPlace): FixedPlace => {
      const place = { row: fixedColumn ? column : to.row + column - from.column, column: fixedRow ? row : to.column + row - from.row };
      if (fixedRow && fixedColumn) return { row, column, fixedRow, fixedColumn };
      if (place.row < 0 || place.column < 0 || place.row >= MAX_ROWS || place.column >= MAX_COLUMNS) isOutside = true;
      return { ...place, ...(fixedColumn && { fixedRow: true }), ...(fixedRow && { fixedColumn: true }) };
    };
    if (area.whole) return text;
    const place = { from: turn(area.from), ...(area.to && { to: turn(area.to) }), ...(area.sheet && { sheet: area.sheet }) };
    return isOutside ? '#REF!' : areaName(place);
  });
}

// ---- rows and columns ----

// What a page needs, without saying so, only makes columns wider that nobody has given a width.
function isNarrower({ grid, defaults }: Sheet, at: number, width: number): boolean {
  const own = grid.column(at);
  return !own?.custom && (own?.width ?? defaults?.columnWidth ?? USUAL_COLUMN) < width;
}

// Widths are pasted when asked for, and with whole columns, as heights are with whole rows.
function linesFor(index: number, target: Sheet, clip: CellClip, places: readonly Place[], parts: Parts, whole: 'rows' | 'columns' | undefined): Op[] {
  const { grid } = clip.workbook.sheets[clip.sheet]!, widths = new LineEdits('columns'), heights = new LineEdits('rows');
  const isAll = whole !== undefined && parts.content === 'formulas' && parts.format === 'all';
  const sizes = parts.widths !== false;    // filling leaves them
  if (parts.widths || (isAll && whole === 'columns')) {
    // One cell may be repeated across whole rows. Say a column's width once, even if several rows ask for it.
    const changes = new Map<number, object>();
    for (const at of places) {
      let to = at.column;
      for (const [first, last] of clip.columns) {
        for (let column = first; column <= last && to < MAX_COLUMNS; column++, to++) {
          const { width, custom, format } = grid.column(column) ?? {}, size = sizes && { width: width ?? null, custom: custom ?? null };
          if (parts.widths === 'given' && (width === undefined || (!custom && !isNarrower(target, to, width)))) continue;
          changes.set(to, { ...size, ...(isAll && { format: format ?? null }) });
        }
      }
    }
    for (const [to, change] of [...changes].sort(([a], [b]) => a - b)) widths.add(to, 1, change);
  }
  if (isAll && whole === 'rows') for (const at of places.toSorted((a, b) => a.row - b.row)) {
    let to = at.row;
    for (const [first, last] of clip.rows) {
      for (let row = first; row <= last; row++, to++) {
        const { height, custom, format } = grid.row(row) ?? {}, size = sizes && { height: height ?? null, custom: custom ?? null };
        heights.add(to, 1, { ...size, format: format ?? null });
      }
    }
  }
  return [...widths.ops(index), ...heights.ops(index)];
}

// ---- what is attached to cells ----

// Match every rule to the pieces it touches, then all their copies to the visible destination.
// A filter can leave thousands of separate pieces and destination ranges.
function copiedRules(
  rules: readonly { readonly ranges: string }[], clip: CellClip, places: readonly Place[], areas: readonly CellRange[],
  transpose: boolean, isOne: boolean,
): CellRange[][] {
  if (!rules.length) return [];
  const copies = rules.map((): CellRange[] => []), pieces = piecesOf(clip);
  const ranges = rules.flatMap(({ ranges }, item) => parseRanges(ranges).map((range) => ({ range, item })));
  const hits = meeting(ranges.map(({ range }) => range), pieces.map(({ range }) => range));
  const targets: CellRange[] = [], owners: number[] = [];
  for (const [i, { range, item }] of ranges.entries()) {
    if (!hits[i]!.length) continue;
    if (isOne) { copies[item] = [...areas]; continue; }
    const parts = hits[i]!.map((k) => pieces[k]!);
    for (const place of places) for (const target of translated(clip, range, place, transpose, parts)) {
      targets.push(target);
      owners.push(item);
    }
  }
  for (const [i, found] of meeting(targets, areas).entries()) {
    for (const at of found) copies[owners[i]!]!.push(intersection(targets[i]!, areas[at]!)!);
  }
  return copies.map(joined);
}

// Merges, conditions, links and so on, in the place of those that the target has. `areas` is where, all together.
export function attach(
  workbook: Workbook, index: number, clip: CellClip, places: readonly Place[], areas: readonly CellRange[], parts: Parts,
  transpose = false, isOne = false,
): Op[] {
  const source = clip.workbook.sheets[clip.sheet]!, isHere = clip.workbook.sheets[clip.sheet]?.id === workbook.sheets[index]!.id;
  const steps: ((sheet: Sheet, book: Workbook) => Op[])[] = [], list = (key: keyof Sheet & string): Path => ['sheets', index, key];
  // What one cell has all of them get together.
  const all = (range: CellRange): readonly CellRange[] => {
    if (isOne) return translated(clip, range, places[0]!).length ? areas : [];
    const parts = places.flatMap((place) => translated(clip, range, place, transpose));
    return meeting(parts, areas).flatMap((found, i) => found.map((area) => intersection(parts[i]!, areas[area]!)!));
  };
  const add = (key: keyof Sheet & string, items: (book: Workbook) => readonly unknown[]) => steps.push((sheet, book) => {
    const insert = items(book), at = (sheet[key] as readonly unknown[] | undefined)?.length ?? 0;
    return insert.length ? [{ path: list(key), at, remove: 0, insert }] : [];
  });
  if (parts.merges) {
    steps.push((sheet) => unmerge(index, sheet, areas));
    const inside = piecesOf(clip).map(({ range }) => range);
    // A paste of formats alone must not hide a value or formula, even where only the array's extent is stored.
    const target = workbook.sheets[index]!, lists = tablesOf(target);
    const arrays = source.merges?.length
      ? [...wholesIn(target).filter((area) => !isOneCell(area)), ...spillsOf(target).map(({ area }) => area)] : [];
    const canMerge = (copy: CellRange): boolean => {
      if (lists.some((list) => intersection(list.range, copy)) || arrays.some((area) => intersection(area, copy))) return false;
      for (const [row, column, { value, formula }] of target.grid.cells(copy)) {
        if ((row !== copy.top || column !== copy.left) && (value !== undefined || formula !== undefined)) return false;
      }
      return true;
    };
    add('merges', () => (source.merges ?? []).flatMap((merge) => {
      const range = parseRange(merge);
      if (!range || !inside.some((piece) => contains(piece, range))) return [];
      const isWhole = (copy: CellRange): boolean => heightOf(copy) * widthOf(copy) === heightOf(range) * widthOf(range);
      return all(range).filter((copy) => isWhole(copy) && canMerge(copy)).map(rangeName);
    }));
  }
  for (const key of ['conditions', 'validations'] as const) {
    if (!parts[key]) continue;
    const from: readonly { readonly ranges: string }[] = source[key] ?? [];
    const copies = copiedRules(from, clip, places, areas, transpose, isOne);
    // In the same sheet a condition reaches further than before; in another there is a new one like it.
    const isSame = (item: number): boolean => isHere && workbook.sheets[index]![key]?.[item] === from[item] && copies[item]!.length > 0;
    steps.push((sheet) => cutConditions(index, sheet, key, areas, undefined, (item) => isSame(item) ? copies[item] : undefined));
    add(key, () => from.flatMap((item, i) => {
      if (isSame(i) || !copies[i]!.length) return [];
      const start = bounds(parseRanges(item.ranges))!, to = bounds(copies[i]!)!;
      return [applyAll({ ...item, ranges: rangesName(copies[i]!) }, rebasedItem(item, key, to.top - start.top, to.left - start.left))];
    }));
  }
  if (parts.links) {
    steps.push((sheet) => cutLinks(index, sheet, areas));
    add('links', () => (source.links ?? []).flatMap((link) => {
      const range = parseRange(link.range);
      return range ? all(range).map((to) => ({ ...link, range: rangeName(to) })) : [];
    }));
  }
  if (parts.comments) {
    steps.push((sheet) => removeComments(index, sheet, areas));
    add('comments', () => copiedComments(source.comments ?? [], places, (range, place) => translated(clip, range, place, transpose)[0]));
  }
  if (parts.tables && !transpose && places.length === 1) {
    const inside = piecesOf(clip).map(({ range }) => range);
    const copied = tablesOf(source).filter(({ range }) => inside.some((piece) => contains(piece, range)));
    for (const { table, range } of copied) {
      const to = translated(clip, range, places[0]!)[0]!;
      steps.push((sheet, book) => {
        if (tablesOf(sheet).some((other) => intersection(other.range, to))) return [];
        const name = freeTableName(book, table.name);
        const renamed = (formula: string | undefined): string | undefined => formula && renameInFormula(formula, table.name, name);
        const columns = table.columns.map((column) => ({
          ...column, ...(column.formula && { formula: renamed(column.formula)! }),
          ...(column.totalsFormula && { totalsFormula: renamed(column.totalsFormula)! }),
        }));
        const { extra: _, ...rest } = table, bottom = to.bottom - (table.totals ? 1 : 0), cells: CellChange[] = [];
        for (const [row, column, cell] of sheet.grid.cells(to)) {
          if (cell.formula !== undefined && renamed(cell.formula) !== cell.formula) {
            cells.push([row, column, { ...cell, formula: renamed(cell.formula)! }]);
          }
        }
        return [
          {
            path: list('tables'), at: sheet.tables?.length ?? 0, remove: 0,
            insert: [{
              ...rest, id: newId('t'), name, range: rangeName(to), columns,
              ...(table.filter && { filter: { range: rangeName({ ...to, bottom }) } }),
            }],
          },
          ...putCells(index, sheet, cells),
        ];
      });
    }
  }
  let book = workbook;
  return steps.flatMap((step) => {
    const ops = step(book.sheets[index]!, book);
    book = applyAll(book, ops);
    return ops;
  });
}

// The operations on the item alone, for the formulas are found by where they are in a workbook.
const rebasedItem = (item: object, key: 'conditions' | 'validations', rows: number, columns: number): Op[] =>
  (rows || columns ? rebased(item, ['sheets', 0, key, 0], rows, columns).map((op) => ({ ...op, path: op.path.slice(4) }) as Op) : []);

function copiedComments(
  comments: readonly CellComment[], places: readonly Place[], move: (range: CellRange, place: Place) => CellRange | undefined,
): CellComment[] {
  return places.flatMap((place) => {
    const ids = new Map(comments.map(({ id }) => [id, newGuid()]));
    return comments.flatMap(({ box: _, ...comment }): CellComment[] => {
      const range = parseRange(comment.cell), to = range && move(range, place);
      return to
        ? [{
          ...comment, id: ids.get(comment.id)!, cell: cellName(to.top, to.left),
          ...(comment.parent !== undefined && { parent: ids.get(comment.parent) ?? comment.parent }),
        }]
        : [];
    });
  });
}
