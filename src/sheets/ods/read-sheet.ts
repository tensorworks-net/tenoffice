// A table of a spreadsheet: its columns, then its rows one by one as the file is read. Rows and cells that repeat are said
// once with a count, up to the edges of the sheet, so what is only formatted must not become cells where it goes on and on.
import type { OdfStyles } from '../../core/odf/styles.ts';
import { integer, length, type Mutable } from '../../core/odf/values.ts';
import { elements, own as ownText, type XmlElement } from '../../core/package/xml.ts';
import type { ReadOptions } from '../../core/document/document.ts';
import type { Allowance } from '../../core/limits.ts';
import { entryOf } from '../../core/entries.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { internFormat, resolveFormat } from '../format.ts';
import { partialReference } from '../formula/openformula.ts';
import { GridBuilder, MAX_COLUMNS, MAX_ROWS, type CellRange, type Grid } from '../grid.ts';
import type { Cell, CellFormat, ColumnInfo, RowInfo, Workbook } from '../model.ts';
import { builtinCode } from '../number/builtin.ts';
import { cellName, rangeName } from '../refs.ts';
import { append, type Stretch } from '../stretches.ts';
import { widthOfPoints } from '../widths.ts';
import { forecastNames } from '../formula/forecast-names.ts';
import { addInInputs } from './addins.ts';
import type { FormatReader } from './formats.ts';
import type { Books } from './books.ts';
import { linkOf } from './links.ts';
import { spreadBorders } from './merged-borders.ts';
import { USUAL_HEIGHT, USUAL_WIDTH } from './places.ts';
import { RangeCollector } from './ranges.ts';
import { plainOf, type TextReader } from './texts.ts';
import { readValue, type ValueKind } from './values.ts';

export interface SheetsInput {
  readonly styles: OdfStyles;
  readonly formats: FormatReader;
  readonly texts: TextReader;
  readonly books: Books;
  readonly date1904: boolean;
  readonly warn: NonNullable<ReadOptions['onWarning']>;
  readonly budget: { cells: number; isShort?: boolean }; // how many cells repetition may still make, in all sheets
  readonly room: Allowance;                // and how many there may be
}

const MOST_BLANKS = 100_000;               // cells that are only formatted, from one row of the file
const COUNTLESS = 10_000;                  // rows that nobody has filled one by one
const EDGE = 256;                          // as many columns or rows at least, and it is the rest of the sheet that is meant

const EMPTY: CellFormat = internFormat({});
const sameLook = (a: CellFormat | undefined, b: CellFormat | undefined): boolean => (a ?? EMPTY) === (b ?? EMPTY);

interface RowStyle { readonly height?: number; readonly isOptimal: boolean; readonly breaks: boolean }
interface Run<T> { readonly from: number; readonly to: number; readonly what: T } // columns, `to` inclusive

// Formats for dates and so on in cells without one
const KIND_CODES: Readonly<Record<NonNullable<ValueKind>, (value: number) => string>> = {
  date: (value) => builtinCode(value % 1 ? 22 : 14)!, time: (value) => (value >= 1 ? '[h]:mm:ss' : 'h:mm:ss'), percentage: () => '0.00%', currency: () => '#,##0.00',
};

const LEFT_OUT: Readonly<Record<string, string>> = {
  'table:detective': 'Arrows and circles that show where values come from, or are wrong, are left out',
  'table:cell-range-source': 'Links of cells to those of another file are left out; the cells are as they were last',
};

export class SheetReader {
  readonly validations = new Map<string, RangeCollector>();
  readonly conditions = new Map<string, RangeCollector>(); // by the cell style that has them
  readonly merges: string[] = [];
  readonly #merged = new Int32Array(MAX_COLUMNS).fill(-1); // the last row that a merged cell has in each column
  readonly linked = new Map<string, RangeCollector>(); // by the cell style that has a link
  readonly links: { readonly range: string; readonly link: Hyperlink }[] = [];
  readonly held: { readonly element: XmlElement; readonly row: number; readonly column: number }[] = []; // notes and drawings in cells
  readonly rowBreaks: number[] = [];
  readonly columnBreaks: number[] = [];
  headerRows: [number, number] | undefined;
  headerColumns: [number, number] | undefined;
  readonly #input: SheetsInput;
  readonly #where: string;
  readonly #grid: GridBuilder;
  readonly #rows: Stretch<RowInfo>[] = [];
  readonly #columns: Stretch<Mutable<ColumnInfo>>[] = [];
  readonly #styles: Pick<Workbook, 'styles'>;
  readonly #below: { readonly row: number; readonly runs: readonly Run<CellFormat>[] }[] = []; // formats from a row to the end of the sheet
  readonly #kinds = new Map<string, CellFormat>();
  #edge = 0;                               // how many columns the file speaks of
  #row = 0;
  #folded: readonly XmlElement[] = [];      // groups that are closed, around the last row

  constructor(table: XmlElement, input: SheetsInput) {
    this.#input = input;
    this.#grid = new GridBuilder(input.room);
    this.#styles = input.formats;
    this.#where = table.attributes['table:name'] ?? '';
    this.#readColumns(table, 0, false, false);
  }

  // ---- columns ----

  #readColumns(parent: XmlElement, level: number, isHidden: boolean, isHeader: boolean): void {
    for (const element of elements(parent)) {
      const { name, attributes } = element, at = this.#edge;
      if (name === 'table:table-column') {
        const count = Math.min(Math.max(integer(attributes['table:number-columns-repeated']) ?? 1, 1), MAX_COLUMNS - at);
        if (count <= 0) return;
        const style = this.#input.styles.attributes(this.#input.styles.find('table-column', attributes['table:style-name']), 'style:table-column-properties', 'table-column'), width = length(style['style:column-width']);
        const format = this.#input.formats.of(attributes['table:default-cell-style-name']), visibility = attributes['table:visibility'];
        const info: ColumnInfo = {
          ...(width !== undefined && { width: widthOfPoints(width) }), ...(style['style:use-optimal-column-width'] === 'true' && { bestFit: true }),
          ...((isHidden || visibility === 'collapse' || visibility === 'filter') && { hidden: true }), ...(level > 0 && { level }), ...(format && format !== EMPTY && { format }),
        };
        append(this.#columns, { at, count, info });
        if (style['fo:break-before'] === 'page') this.columnBreaks.push(...breaks(at, count));
        this.#edge += count;
        if (isHeader) this.headerColumns = [this.headerColumns?.[0] ?? at, at + count - 1];
      } else if (name === 'table:table-column-group') this.#readColumns(element, level + 1, isHidden || attributes['table:display'] === 'false', isHeader);
      else if (name === 'table:table-header-columns') this.#readColumns(element, level, isHidden, true);
      else if (name === 'table:table-columns') this.#readColumns(element, level, isHidden, isHeader);
      if (name === 'table:table-column-group' && attributes['table:display'] === 'false') this.#collapsed.add(this.#edge);
    }
  }
  readonly #collapsed = new Set<number>(); // columns after a closed group

  #formatOfColumn(column: number): CellFormat | undefined {
    return this.#columnRun(column)?.info.format;
  }
  #columnRun(column: number): Stretch<ColumnInfo> | undefined {
    let low = 0, high = this.#columns.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.#columns[middle]!.at <= column) low = middle;
      else high = middle - 1;
    }
    const found = this.#columns[low];
    return found && found.at <= column && column < found.at + found.count ? found : undefined;
  }

  // ---- rows ----

  // `parents` begins with the root of the file.
  row(element: XmlElement, parents: readonly XmlElement[]): void {
    const { attributes } = element, at = this.#row, count = Math.min(Math.max(integer(attributes['table:number-rows-repeated']) ?? 1, 1), MAX_ROWS - at);
    if (count <= 0) return;
    this.#row += count;
    let level = 0, isHidden = attributes['table:visibility'] === 'collapse' || attributes['table:visibility'] === 'filter', folded: XmlElement[] | undefined;
    for (let i = 4; i < parents.length; i++) {
      const parent = parents[i]!;
      if (parent.name === 'table:table-row-group') {
        level++;
        if (parent.attributes['table:display'] === 'false') (folded ??= []).push(parent);
      } else if (parent.name === 'table:table-header-rows') this.headerRows = [this.headerRows?.[0] ?? at, at + count - 1];
    }
    if (folded) isHidden = true;
    const isAfterFolded = this.#folded.length > 0 && this.#folded.some((group) => !folded?.includes(group));
    this.#folded = folded ?? NO_GROUPS;

    const { height, isOptimal, breaks: isBreak } = this.#rowStyle(attributes['table:style-name']), format = this.#readCells(element, at, count);
    const info: RowInfo = {
      ...(height !== undefined && { height, ...(!isOptimal && { custom: true }) }), ...(isHidden && { hidden: true }), ...(level > 0 && { level }), ...(format && { format }),
    };
    if (isBreak) this.rowBreaks.push(...breaks(at, count));
    if (isAfterFolded) append(this.#rows, { at, count: 1, info: { ...info, collapsed: true } });
    if (count > (isAfterFolded ? 1 : 0)) append(this.#rows, isAfterFolded ? { at: at + 1, count: count - 1, info } : { at, count, info });
  }

  readonly #rowStyles = new Map<string | undefined, RowStyle>();
  #rowStyle(name: string | undefined): RowStyle {
    let found = this.#rowStyles.get(name);
    if (!found) {
      const style = this.#input.styles.attributes(this.#input.styles.find('table-row', name), 'style:table-row-properties', 'table-row'), height = length(style['style:row-height']);
      this.#rowStyles.set(name, (found = { ...(height !== undefined && { height }), isOptimal: style['style:use-optimal-row-height'] === 'true', breaks: style['fo:break-before'] === 'page' }));
    }
    return found;
  }

  // Puts the cells of a row into the grid. What is only formatted up to the edge is the format of the row, which is returned.
  #readCells(row: XmlElement, at: number, count: number): CellFormat | undefined {
    const filled: Run<Cell>[] = [], blanks: Run<CellFormat>[] = [], { formats } = this.#input;
    const usual = formats.of(row.attributes['table:default-cell-style-name']);
    let column = 0;
    for (const element of row.children) {
      if (typeof element === 'string' || !('name' in element) || (element.name !== 'table:table-cell' && element.name !== 'table:covered-table-cell')) continue;
      const { attributes, children } = element, repeated = attributes['table:number-columns-repeated'], from = column;
      const to = Math.min(from + (repeated === undefined ? 1 : Math.max(integer(repeated) ?? 1, 1)), MAX_COLUMNS) - 1;
      if (to < from) break;
      column = to + 1;
      const name = attributes['table:style-name'], own = name === undefined ? usual : formats.of(name) ?? usual;
      if (name !== undefined && formats.hasConditions(name)) this.#collect(this.conditions, name, at, from, count, to - from + 1);
      if (name !== undefined && formats.link(name)) this.#collect(this.linked, name, at, from, count, to - from + 1);
      const validation = attributes['table:content-validation-name'];
      if (validation !== undefined) this.#collect(this.validations, validation, at, from, count, to - from + 1);
      const across = attributes['table:number-columns-spanned'], down = attributes['table:number-rows-spanned'];
      if ((across !== undefined || down !== undefined) && element.name === 'table:table-cell') this.#merge(at, from, integer(down) ?? 1, integer(across) ?? 1, count);

      const cell = children.length || attributes['office:value-type'] !== undefined || attributes['table:formula'] !== undefined || attributes['office:value'] !== undefined ? this.#readCell(element, at, from, own) : undefined;
      if (cell) filled.push({ from, to, what: cell });
      else if (own) blanks.push({ from, to, what: own });
    }
    const format = this.#formatOfRow(blanks, column);
    if (!filled.length && !blanks.length) return undefined;
    this.#put(filled, this.#blankCells(filled, blanks, format, column), at, count, format !== undefined);
    return format;
  }

  #collect(into: Map<string, RangeCollector>, name: string, row: number, column: number, rows: number, columns: number): void {
    let found = into.get(name);
    if (!found) into.set(name, (found = new RangeCollector()));
    found.add(row, column, rows, columns);
  }

  #merge(row: number, column: number, down: number, across: number, count: number): void {
    if ((down <= 1 && across <= 1) || count > MOST_BLANKS) return;
    for (let i = 0; i < count; i++) {
      const top = row + i, range: CellRange = { top, left: column, bottom: Math.min(top + Math.max(down, 1), MAX_ROWS) - 1, right: Math.min(column + Math.max(across, 1), MAX_COLUMNS) - 1 };
      if (this.#merged[column]! >= top) continue; // in the middle of another
      this.#merged.fill(range.bottom, column, range.right + 1);
      this.merges.push(rangeName(range));
    }
  }

  // The look that the rest of the row has, if it is not that of its columns.
  #formatOfRow(blanks: readonly Run<CellFormat>[], end: number): CellFormat | undefined {
    const last = blanks.at(-1);
    if (!last || last.to !== end - 1 || end < EDGE || last.to - last.from < EDGE / 2) return undefined;
    const runs = this.#columns.filter(({ at, count }) => at < end && at + count > last.from);
    return runs.length ? (runs.every(({ info }) => sameLook(info.format, last.what)) ? undefined : last.what) : last.what === EMPTY ? undefined : last.what;
  }

  // Formatted cells without content that must be there, for the look of their row or column is another.
  #blankCells(filled: readonly Run<Cell>[], blanks: readonly Run<CellFormat>[], format: CellFormat | undefined, end: number): Run<CellFormat>[] {
    const out: Run<CellFormat>[] = [];
    for (const { from, to, what } of blanks) {
      if (format) {
        if (what !== format) out.push({ from, to, what });
        continue;
      }
      for (let column = from; column <= to;) {
        const run = this.#columnRun(column), last = Math.min(to, run ? run.at + run.count - 1 : to);
        if (!sameLook(run?.info.format, what)) out.push({ from: column, to: last, what });
        column = last + 1;
      }
    }
    if (!format) return out;
    // Where nothing is said it is the column's look, which now has to be said
    const known = [...filled, ...blanks].sort((a, b) => a.from - b.from);
    for (let column = 0, i = 0; column < end;) {
      while (i < known.length && known[i]!.to < column) i++;
      const next = known[i];
      if (next && next.from <= column) { column = next.to + 1; continue; }
      const run = this.#columnRun(column), last = Math.min((next?.from ?? end) - 1, run ? run.at + run.count - 1 : end - 1);
      if (!sameLook(run?.info.format, format)) out.push({ from: column, to: last, what: run?.info.format ?? EMPTY });
      column = last + 1;
    }
    return out;
  }

  #put(filled: readonly Run<Cell>[], blanks: readonly Run<CellFormat>[], at: number, count: number, isFormatted: boolean): void {
    const size = (runs: readonly Run<unknown>[]): number => runs.reduce((sum, { from, to }) => sum + to - from + 1, 0);
    let shown = blanks;
    if (blanks.length && size(blanks) * count > MOST_BLANKS) {
      if (!isFormatted && (at + count >= MAX_ROWS - EDGE || count > 10_000)) this.#below.push({ row: at, runs: blanks });
      else this.#input.warn({ message: 'Too many cells are only formatted; the formats of some are left out', where: this.#where });
      shown = [];
    }
    const runs = [...filled.map(({ from, to, what }) => ({ from, to, cell: what })), ...shown.map(({ from, to, what }): { from: number; to: number; cell: Cell } => ({ from, to, cell: { format: what } }))].sort((a, b) => a.from - b.from);
    const cells = size(runs.map(({ from, to }) => ({ from, to, what: undefined })));
    let rows = count;
    const { budget } = this.#input, repeated = cells * count - runs.length;
    if (repeated > budget.cells) {
      if (!budget.isShort) this.#input.warn({ message: 'Cells repeat too often; not all of them are read', where: this.#where });
      budget.isShort = true;
      rows = Math.floor(budget.cells / cells);
      if (!rows) for (const run of runs) run.to = run.from;
    }
    if (rows) budget.cells -= cells * rows - runs.length;
    else rows = 1;
    for (let row = at; row < at + rows; row++) {
      for (const { from, to, cell } of runs) for (let column = from; column <= to; column++) this.#grid.cell(row, column, cell);
    }
  }

  // ---- cells ----

  #readCell(element: XmlElement, row: number, column: number, own: CellFormat | undefined): Cell | undefined {
    const { attributes, children } = element, { formats, texts, date1904 } = this.#input;
    let hasText = false;
    for (const node of children) {
      if (typeof node === 'string' || !('name' in node)) continue;
      if (node.name === 'text:p' || node.name === 'text:list' || node.name === 'text:h') hasText = true;
      else if (node.name === 'office:annotation' || node.name.startsWith('draw:') || node.name.startsWith('dr3d:')) this.held.push({ element: node, row, column });
      else {
        const message = entryOf(LEFT_OUT, node.name);
        if (message) this.#input.warn({ message, where: this.#where });
      }
    }
    let format = own ?? this.#formatOfColumn(column);
    const result: Mutable<Cell> = {}, formula = attributes['table:formula'];
    // With a broken address Excel uses the stored number, even when an
    // older Calc file displays zero as #REF! in the paragraph.
    const useNumber = formula && attributes['office:value-type'] === 'float' &&
      attributes['calcext:value-type'] !== 'error' && partialReference(formula);
    const stated = readValue(attributes, () => useNumber ? '' : plainOf(element), date1904);
    if (stated) {
      result.value = stated.value;
      if (stated.kind && typeof stated.value === 'number' && resolveFormat(this.#styles, format).number === undefined) format = this.#withCode(format, KIND_CODES[stated.kind](stated.value));
    }
    if (hasText) {
      const found = texts.read(element, resolveFormat(this.#styles, format).font), link = found?.link, said = attributes['office:string-value'];
      // What stands in the cell is the text in its number format; without one the value is not said again
      if (!stated && found && (found.value !== '' || attributes['office:value-type'] !== undefined)) result.value = said ?? found.value;
      if (link) this.links.push({ range: cellName(row, column), link: linkOf(link.href, link.title) });
    }
    if (!stated && result.value === undefined && attributes['office:value-type'] === 'string') result.value = attributes['office:string-value'] ?? '';
    if (formula !== undefined && !(useNumber && typeof result.value === 'number')) {
      const own = ownText(this.#input.books.formula(formula));
      // Saved as 1 and 0 by some, and shown as what they are by all that calculate
      if (typeof result.value === 'number' && (own === 'TRUE()' || own === 'FALSE()')) result.value = own === 'TRUE()';
      // An error that was typed in: LibreOffice has them only as formulas
      const literal = typeof result.value === 'object' && 'error' in result.value && result.value.error === own;
      const across = integer(attributes['table:number-matrix-columns-spanned']), down = integer(attributes['table:number-matrix-rows-spanned']);
      if (!literal || formula.includes('[')) result.formula = forecastNames(addInInputs(own, across !== undefined || down !== undefined), true);
      if (across !== undefined || down !== undefined) {
        result.array = rangeName({ top: row, left: column, bottom: Math.min(row + Math.max(down ?? 1, 1), MAX_ROWS) - 1, right: Math.min(column + Math.max(across ?? 1, 1), MAX_COLUMNS) - 1 });
        // A matrix made of omitted entries compares equal to both zero and empty text in Calc.
        if (/^\s*(?:(?:of|oooc|calc)\s*:\s*)?(?:==?\s*)?\{[;|\s]*\}\s*$/i.test(formula))
          this.#input.books.emptyArrays.add(this.#where + '!' + result.array);
      }
    }
    if (result.value === undefined && result.formula === undefined) return undefined;
    if (typeof result.value === 'string') result.value = texts.keep(result.value);
    if (format && format !== EMPTY) result.format = format;
    return result;
  }

  #withCode(format: CellFormat | undefined, number: string): CellFormat {
    const key = `${number} ${this.#ids.get(format ?? EMPTY) ?? (this.#ids.set(format ?? EMPTY, this.#ids.size), this.#ids.size - 1)}`;
    let found = this.#kinds.get(key);
    if (!found) this.#kinds.set(key, (found = internFormat({ ...format, number })));
    return found;
  }
  readonly #ids = new Map<CellFormat, number>();

  // ---- in the end ----

  finish(): { readonly grid: Grid; readonly defaults: { readonly rowHeight: number; readonly columnWidth: number } } {
    // The height of the longest stretch of rows is the usual one, and so is the width that columns have to the edge of the
    // sheet. A million rows were hardly each given their height by hand.
    const lastColumns = this.#columns.at(-1), long = this.#rows.filter(({ count, info }) => count >= EDGE && !info.hidden && (!info.custom || count >= COUNTLESS)).sort((a, b) => b.count - a.count)[0];
    const rowHeight = long?.info.height ?? USUAL_HEIGHT;
    const columnWidth = (lastColumns && this.#edge >= EDGE && !lastColumns.info.hidden ? lastColumns.info.width : undefined) ?? widthOfPoints(USUAL_WIDTH);
    for (const { row, runs } of this.#below) this.#formatColumns(row, runs);
    for (const { at, count, info } of this.#columns) {
      const { width, ...rest } = info, shown = width === undefined || width === columnWidth ? rest : { width, custom: true, ...rest };
      const put = (from: number, many: number, own: ColumnInfo): void => { for (const _ in own) return this.#grid.columns(from, many, own); };
      if (this.#collapsed.has(at)) {
        this.#grid.columns(at, 1, { ...shown, collapsed: true });
        if (count > 1) put(at + 1, count - 1, shown);
      } else put(at, count, shown);
    }
    for (const { at, count, info } of this.#rows) {
      const { height, custom, ...rest } = info, shown = height === undefined || (height === rowHeight && (!custom || count >= COUNTLESS)) ? rest : { height, ...(custom && { custom }), ...rest };
      for (const _ in shown) { this.#grid.rows(at, count, shown); break; }
    }
    let grid = this.#grid.build();
    // But those of them that have cells were
    const bottom = grid.used?.bottom ?? -1;
    for (const { at, count, info: { height, custom } } of this.#rows) {
      if (custom && height === rowHeight && count >= COUNTLESS && at <= bottom) grid = grid.edited({ rows: { height, custom }, at, count: Math.min(count, bottom + 1 - at) });
    }
    const edits = this.#aboveFormats.flatMap(({ bottom, from, to, format }) => {
      const cells: (readonly [number, number, Cell])[] = [];
      for (let row = 0; row < bottom; row++) {
        if (grid.row(row)?.format) continue;
        for (let column = from; column <= to; column++) if (!grid.cell(row, column)) cells.push([row, column, { format }]);
      }
      return cells;
    });
    return { grid: spreadBorders(edits.length ? grid.edited({ cells: edits }) : grid, this.merges, this.#styles), defaults: { rowHeight, columnWidth } };
  }

  // Formats that go from a row down to the end of the sheet become those of the columns; the cells above get the format that
  // their columns had.
  readonly #aboveFormats: { readonly bottom: number; readonly from: number; readonly to: number; readonly format: CellFormat }[] = [];
  #formatColumns(row: number, runs: readonly Run<CellFormat>[]): void {
    for (const { from, to, what } of runs) {
      if (row * (to - from + 1) > MOST_BLANKS) {
        this.#input.warn({ message: 'Too many cells are only formatted; the formats of some are left out', where: this.#where });
        continue;
      }
      const run = this.#columnRun(from), { format: before, ...info } = run?.info ?? {};
      this.#aboveFormats.push({ bottom: row, from, to, format: before ?? EMPTY });
      const next = { at: from, count: to - from + 1, info: { ...info, ...(what !== EMPTY && { format: what }) } }, i = run ? this.#columns.indexOf(run) : this.#columns.length;
      const parts = run ? [{ ...run, count: from - run.at }, next, { ...run, at: to + 1, count: run.at + run.count - to - 1 }] : [next];
      this.#columns.splice(i, run ? 1 : 0, ...parts.filter(({ count }) => count > 0));
    }
  }
}

const NO_GROUPS: readonly XmlElement[] = [];
// Pages begin before these, but not before the first. More than Excel can have are not meant.
const breaks = (at: number, count: number): number[] => Array.from({ length: Math.min(count, 1024) }, (_, i) => at + i).filter(Boolean);
