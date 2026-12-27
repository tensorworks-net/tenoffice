// What of a sheet is printed if nobody chose: from the first cell to the last that has something to see, a drawing's end
// included, and as far as text goes on over empty cells. And which pages have something on them, for LibreOffice leaves out the
// others: one cell at the very end of a sheet makes millions, and so a page is painted to find out only if there is no other way.
// A fill alone makes a sheet longer, but no page worth printing.
import { lyingBox } from '../../../core/drawing/geometry/reach.ts';
import type { Frame } from '../../../core/drawing/model.ts';
import { outlineOf, reachOf } from '../../../core/drawing/paint/reach.ts';
import { maxOf, minOf } from '../../../core/lists.ts';
import type { Rect, Scene } from '../../../core/paint/scene.ts';
import { isRichText, type RichText } from '../../../core/text/text.ts';
import { type CellRange, MAX_COLUMNS, MAX_ROWS, WHOLE_SHEET } from '../../grid.ts';
import type { Cell, CellFormat, CellValue, ConditionalRule, RowInfo, Sheet, SheetDrawing, Workbook } from '../../model.ts';
import { parseCell, parseRanges } from '../../refs.ts';
import { paintCells } from '../cells.ts';
import { drawingsIn, placedDrawings } from '../drawings.ts';
import { cellsOf, type SheetEnvironment } from '../environment.ts';
import { columnAt, rangeRect, type SheetGeometry } from '../geometry.ts';
import { charactersWidth, lineOf } from '../line.ts';
import type { Look } from '../look.ts';
import { neededWidth, placeText, sideOf } from '../place.ts';
import { RangeIndex } from '../ranges.ts';
import { PIXEL } from '../sizes.ts';
import { mergesOf } from '../merges.ts';
import { type AreaView, viewOf } from '../view.ts';
import type { Ends, PageStretch, ShownPages } from './breaks.ts';
import { EmptyCells } from './empty-cells.ts';
import { isEndless } from './setup.ts';

const GOES_ON: ReadonlySet<Look['horizontal']> = new Set(['general', 'left', 'center', 'right']); // over the cells beside it
const ON_EMPTY: ReadonlySet<ConditionalRule['type']> = new Set(['formula', 'cell', 'text', 'blanks', 'noErrors']); // rules that may hold there
const LONG = 1000;                         // characters
const BLOCK = 16;                          // rows Excel considers together for the width of a formatted row
type Block = [left: number, right: number, rows: number]; // stored columns and a bit for each row with cells
const LEANING = 16;                        // columns that slanted text may reach over
const isPrinted = ({ item: { printed } }: { readonly item: SheetDrawing }): boolean => printed !== false;
const NEARLY = 0.01;                       // points
const BARE = { pixel: 0, marks: false, gridLines: false, plain: true };

export const printsEmptyPages = ({ dialect }: Workbook, { emptyPages = dialect !== 'opendocument' }: SheetEnvironment): boolean => emptyPages;

export class SheetContents implements ShownPages, Ends {
  readonly #workbook: Workbook;
  readonly #index: number;
  readonly #sheet: Sheet;
  readonly #geometry: SheetGeometry;
  readonly #environment: SheetEnvironment;
  readonly #view: AreaView;
  readonly #rows = new Uint8Array(MAX_ROWS); // 1: there may be something in it
  readonly #columns = new Uint8Array(MAX_COLUMNS);
  readonly #added: CellRange[] = [];       // what makes the sheet longer, but for single cells
  readonly #surely: CellRange[] = [];
  readonly #lined: CellRange[] = [];       // columns that have lines where they have no cells
  readonly #perhaps: CellRange[] = [];
  readonly #sure: RangeIndex<undefined>;
  readonly #possible: RangeIndex<undefined>;
  readonly #shown = new Map<CellFormat | undefined, 'fill' | 'lines' | undefined>();
  readonly #looks = new Map<CellFormat | undefined, string>();
  readonly #lying = new Map<CellFormat | undefined, boolean>();
  #bottom = -1;
  #right = -1;

  // `rows` measures those that it has to know the height of.
  constructor(workbook: Workbook, index: number, geometry: SheetGeometry, environment: SheetEnvironment, rows?: { measure(top: number, bottom: number): void; reach(from: number, place: number): void }) {
    this.#workbook = workbook;
    this.#index = index;
    this.#sheet = workbook.sheets[index]!;
    this.#geometry = geometry;
    this.#environment = environment;
    this.#view = viewOf(workbook, index, this.#sheet.grid.used ?? { top: 0, left: 0, bottom: 0, right: 0 }, environment);
    this.#addCells();
    this.#addMerges((merge) => { rows?.measure(merge.top, merge.bottom); });
    for (const { frame, item: { anchor } } of placedDrawings(this.#sheet, geometry).filter(isPrinted)) if (!('to' in anchor)) rows?.reach(0, frame.y + frame.height); // that end between cells
    for (const { item, frame } of placedDrawings(this.#sheet, geometry).filter(isPrinted)) this.#add(this.#perhaps, this.#cellsUnder(item, frame));
    for (const { cell } of (this.#sheet.sparklines ?? []).flatMap(({ lines }) => lines)) {
      const at = parseCell(cell);
      if (at) this.#add(this.#perhaps, { top: at.row, left: at.column, bottom: at.row, right: at.column });
    }
    this.#markStyles();
    [this.#sure, this.#possible] = [indexOf(this.#surely), indexOf(this.#perhaps)];
  }

  get range(): CellRange | undefined {
    return this.#bottom < 0 || this.#right < 0 ? undefined : { top: 0, left: 0, bottom: this.#bottom, right: this.#right };
  }

  hasRows(from: number, to: number): boolean {
    return this.#rows.subarray(from, to + 1).includes(1);
  }
  hasColumns(from: number, to: number): boolean {
    return this.#columns.subarray(from, to + 1).includes(1);
  }
  hasPage(page: CellRange): boolean {
    const { grid } = this.#sheet, geometry = this.#geometry;
    if (this.#sure.in(page).length || drawingsIn(this.#sheet, geometry, rangeRect(geometry, page)).some(isPrinted)) return true;
    for (const [row, column, cell] of grid.cells(page)) if (this.#isSeen(row, column, cell)) return true;
    for (const { left, right } of this.#lined) {
      for (let column = Math.max(left, page.left); column <= Math.min(right, page.right); column++) if (this.#hasGaps(column, page)) return true;
    }
    return this.#possible.in(page).length > 0 && hasMoreThanLines(paintCells(this.#workbook, this.#index, page, this.#environment, BARE, geometry));
  }

  bottomOf({ from: left, to: right }: PageStretch): number {
    return maxOf(this.#endsIn({ top: 0, left, bottom: this.#bottom, right }).map(({ bottom }) => bottom), 0);
  }
  rightOf({ from: top, to: bottom }: PageStretch): number {
    return maxOf(this.#endsIn({ top, left: 0, bottom, right: this.#right }).map(({ right }) => right), 0);
  }
  // What asks for pages in an area.
  #endsIn(area: CellRange): Pick<CellRange, 'bottom' | 'right'>[] {
    const { rows, columns } = this.#geometry, found: Pick<CellRange, 'bottom' | 'right'>[] = this.#added.filter((range) =>
      range.top <= area.bottom && range.bottom >= area.top && range.left <= area.right && range.right >= area.left);
    for (const [row, column, { value, formula, format }] of this.#sheet.grid.cells(area)) {
      if ((formula !== undefined || value !== undefined || this.#shows(format)) && rows.size(row) && columns.size(column)) found.push({ bottom: row, right: column });
    }
    return found;
  }

  // ---- collecting ----

  // Something that is there if there is a page for it.
  #mark(list: CellRange[], range: CellRange): void {
    list.push(range);
    this.#rows.fill(1, Math.max(0, range.top), range.bottom + 1);
    this.#columns.fill(1, Math.max(0, range.left), range.right + 1);
  }
  // Something that asks for pages.
  #add(list: CellRange[], range: CellRange): void {
    this.#mark(list, range);
    this.#added.push(range);
    this.#bottom = Math.max(this.#bottom, range.bottom);
    this.#right = Math.max(this.#right, range.right);
  }

  #addCells(): void {
    const { grid } = this.#sheet, { rows, columns } = this.#geometry, cells = cellsOf(this.#workbook, this.#environment), { isMerged } = this.#view;
    const empty = printsEmptyPages(this.#workbook, this.#environment) ? undefined : new EmptyCells((column) => this.#lookSeen(grid.column(column)?.format)), last = grid.used?.right ?? 0;
    const styled = empty ? [] : grid.rowInfos.filter(({ info }) => !info.hidden && info.format && this.#shows(info.format));
    const styledColumns = empty ? [] : grid.columnInfos.filter(({ at, info }) => at <= last && !info.hidden && info.format && this.#shows(info.format));
    const blocks = styled.length || styledColumns.length ? new Map<number, Block>() : undefined;
    const widths = Float64Array.from({ length: last + 1 }, (_, column) => columns.size(column));
    // A text waits for the cell after it. Between two that are not empty it goes nowhere, which is so for most of them.
    let text: string | RichText = '', textRow = -1, textColumn = -1, isHeld = false, fullRow = -1, fullColumn = -1, line = -1, height = 0;
    const place = (held: boolean): void => {
      if (textRow >= 0 && !(isHeld && held)) this.#addText(textRow, textColumn, text, last);
      textRow = -1;
    };
    grid.scan((row, column, given, format, formula) => {
      if (blocks) {
        const block = Math.floor(row / BLOCK), span = blocks.get(block), bit = 1 << (row % BLOCK);
        if (!span) blocks.set(block, [column, column, bit]);
        else {
          if (column < span[0]) span[0] = column;
          if (column > span[1]) span[1] = column;
          span[2] |= bit;
        }
      }
      const isFull = formula === undefined && given !== undefined && given !== '', width = widths[column]!;
      if (textRow >= 0) place(isFull && row === textRow && column === textColumn + 1);
      const follows = column === 0 || (fullRow === row && fullColumn === column - 1);
      if (isFull) [fullRow, fullColumn] = [row, column];
      if (row !== line) [line, height] = [row, rows.size(row)];
      const value = formula === undefined ? given : cells.value(this.#index, row, column), shows = this.#shows(format);
      const seen = height > 0 && width > 0 && (shows !== undefined || (value !== undefined && value !== '' && !isMerged(row, column))); // text is wherever it is in the merged cells
      if (seen) this.#rows[row] = this.#columns[column] = 1;
      if (empty && formula === undefined && !isFull && height > 0 && width > 0) empty.empty(row, column, this.#lookSeen(format));
      if (formula === undefined && (empty ? !seen || !isFull : !seen && given === undefined)) return; // a formula counts whatever it gives, and in Excel an empty text
      empty?.content(row, column);
      if (height && row > this.#bottom) this.#bottom = row;
      if (width && column > this.#right) this.#right = column;
      const spilled = formula !== undefined && grid.cell(row, column)?.dynamic ? cells.filled(this.#index, row, column) : undefined;
      if (spilled) this.#add(this.#perhaps, spilled);
      if (seen && (typeof value === 'string' || isRichText(value))) [text, textRow, textColumn, isHeld] = [value, row, column, follows && this.#lies(format)];
    });
    place(false);
    if (blocks) this.#addRows(styled, blocks);
    if (blocks && styledColumns.length) this.#addColumns(styledColumns, blocks, last);
    for (const [row, column] of empty?.ends() ?? []) {
      this.#bottom = Math.max(this.#bottom, row);
      this.#right = Math.max(this.#right, column);
    }
  }

  // A row fill or border reaches the last stored column in its block, except where cells have their own formats.
  // Only in columns within the block's span does it also extend the sheet downwards.
  #addRows(styled: Sheet['grid']['rowInfos'], blocks: ReadonlyMap<number, Block>): void {
    const { grid } = this.#sheet, { rows, columns } = this.#geometry;
    let part: CellRange | undefined;
    for (const { at, count } of styled) for (let row = at; row < at + count; row++) {
      const block = Math.floor(row / BLOCK), span = blocks.get(block);
      if (!span) {
        row = (block + 1) * BLOCK - 1;
        continue;
      }
      if (!rows.size(row)) continue;
      let end = columns.visible(span[1], -1);
      while (end !== undefined && grid.cell(row, end)) end = columns.visible(end - 1, -1);
      if (end === undefined) continue;
      this.#right = Math.max(this.#right, end);
      if (end < span[0]) continue;
      if (part && part.right === end && part.bottom + 1 === row) part = { ...part, bottom: row };
      else {
        if (part) this.#add(this.#perhaps, part);
        part = { top: row, bottom: row, left: 0, right: end };
      }
    }
    if (part) this.#add(this.#perhaps, part);
  }

  // In a block spanning a filled or bordered column, Excel prints down to the
  // last stored row that inherits the column's format. Crossing from row 16 to
  // 17 can therefore make a sheet shorter. Skip whole gaps between columns.
  #addColumns(styled: Sheet['grid']['columnInfos'], blocks: ReadonlyMap<number, Block>, last: number): void {
    const { grid } = this.#sheet, { rows } = this.#geometry;
    const previous = new Int16Array(last + 1);
    for (const { at, count } of styled) previous.fill(1, at, at + count);
    for (let c = 0, before = -1; c <= last; c++) {
      if (previous[c]) before = c;
      previous[c] = before;
    }
    for (const [block, [left, right, stored]] of blocks) {
      const top = block * BLOCK;
      for (let row = top + BLOCK - 1; row >= top && row > this.#bottom; row--) {
        const info = grid.row(row);
        if ((!info && !(stored & (1 << (row - top)))) || info?.format || !rows.size(row)) continue;
        let column = previous[right]!;
        while (column >= left && grid.cell(row, column)) column = previous[column - 1] ?? -1;
        if (column < left) continue;
        this.#add(this.#perhaps, { top: row, bottom: row, left: column, right: column });
        break;
      }
    }
  }

  // The text of a cell where it goes over others.
  #addText(row: number, column: number, value: string | RichText, last: number): void {
    const { look } = this.#view.at(row, column), line = { top: row, bottom: row };
    if (look.rotation !== 0) return this.#mark(this.#perhaps, { ...line, left: column - LEANING, right: column + LEANING });
    if (look.horizontal === 'centerContinuous') return this.#mark(this.#perhaps, { ...line, left: column, right: last });
    if (look.wrap || look.shrink || !GOES_ON.has(look.horizontal)) return;
    const [left, right] = this.#reachOf(row, column, value, look);
    if (left < right) this.#add(this.#surely, { ...line, left, right });
  }

  // The first and the last column that a text covers.
  #reachOf(row: number, column: number, text: string | RichText, look: Look): readonly [number, number] {
    const { looks, options, isEmpty, isMerged } = this.#view, { columns } = this.#geometry;
    // Excel counts pages before mirroring the columns or choosing the reading direction of unaligned text.
    const excel = printsEmptyPages(this.#workbook, this.#environment), rtl = !excel && this.#geometry.rtl;
    const side = excel && look.horizontal === 'general' ? 'left' : sideOf(this.#view.at(row, column));
    const isFree = (at: number): boolean => at >= 0 && at < MAX_COLUMNS && isEmpty(row, at) && !isMerged(row, at);
    const goesOn = side !== (rtl ? 'left' : 'right') && isFree(column + 1), goesBack = side !== (rtl ? 'right' : 'left') && isFree(column - 1);
    if (!goesOn && !goesBack) return [column, column];
    const covered = (width: number): readonly [number, number] => {
      const over = (width + look.indent + 2 * PIXEL - columns.size(column)) / (side === 'center' ? 2 : 1);
      let from = column, to = column;
      if (goesOn) while (columns.end(to) < columns.end(column) + over && isFree(to + 1)) to++;
      if (goesBack) while (columns.start(from) > columns.start(column) - over && isFree(from - 1)) from--;
      return [from, to];
    };
    if (typeof text !== 'string') return covered(neededWidth(this.#view.at(row, column), looks, options) - look.indent);
    // It is measured to the point only if the column that it ends in depends on that.
    const rough = charactersWidth(text, look, looks.fonts), least = covered(0.9 * rough), most = covered(1.1 * rough);
    const isClear = text.length > LONG || (least[0] === most[0] && least[1] === most[1]);
    return covered(isClear ? rough : lineOf(text, look, looks, options).width);
  }

  // Even an empty merge extends the printed area in Excel, with or without grid lines. For whole columns
  // and in OpenDocument count the fill or the text itself.
  #addMerges(measure: (merge: CellRange) => void): void {
    const { merges, grid } = this.#sheet, { rows, columns } = this.#geometry, { looks, options, at } = this.#view;
    if (!merges?.length) return;
    const excel = printsEmptyPages(this.#workbook, this.#environment);
    if (!excel && !grid.used) return;
    for (const { value: merge } of mergesOf({ merges }).in(excel ? WHOLE_SHEET : grid.used!)) {
      const { top, left } = merge;
      if ((excel && !isEndless(merge)) || this.#shows(grid.cell(top, left)?.format)) {
        const bottom = rows.visible(merge.bottom, -1), right = columns.visible(merge.right, -1);
        if (bottom !== undefined && bottom >= top && right !== undefined && right >= left) this.#add(this.#perhaps, { top, left, bottom, right });
      } else {
        // Down to where the text goes counts only for the last page.
        if (at(top, left).value === undefined) continue;
        if (merge.bottom > top && merge.bottom <= this.#bottom && merge.right <= this.#right) {
          this.#mark(this.#perhaps, merge);
          continue;
        }
        if (merge.bottom > top) measure(merge);
        const text = placeText(at(top, left), rangeRect(this.#geometry, merge), looks, options);
        if (text) this.#add(this.#surely, this.#cellsIn(text));
      }
    }
  }

  // What gives a look to cells that are not in the grid.
  #markStyles(): void {
    const { grid, tables = [], pivots = [], conditions = [] } = this.#sheet;
    const shown = ({ info }: { readonly info: Pick<RowInfo, 'hidden' | 'format'> }): boolean => !info.hidden && info.format !== undefined && this.#shows(info.format) === 'lines';
    for (const { at, count } of grid.rowInfos.filter(shown)) this.#mark(this.#surely, { ...WHOLE_SHEET, top: at, bottom: at + count - 1 });
    for (const { at, count } of grid.columnInfos.filter(shown)) this.#mark(this.#lined, { ...WHOLE_SHEET, left: at, right: at + count - 1 });
    const styled = [...tables, ...pivots].map(({ range }) => range);
    const judged = conditions.filter(({ rule }) => ON_EMPTY.has(rule.type)).map(({ ranges }) => ranges);
    for (const range of [...styled, ...judged].flatMap(parseRanges)) this.#mark(this.#perhaps, range);
  }

  // ---- cells ----

  #shows(format: CellFormat | undefined): 'fill' | 'lines' | undefined {
    if (!this.#shown.has(format)) {
      const { looks } = this.#view, { fill, borders } = looks.of(looks.resolved(format));
      this.#shown.set(format, borders ? 'lines' : fill && 'fill');
    }
    return this.#shown.get(format);
  }
  // Whether a text in it runs as most do: neither turned nor centered over several cells.
  #lies(format: CellFormat | undefined): boolean {
    let does = this.#lying.get(format);
    if (does === undefined) {
      const { rotation = 0, horizontal } = this.#view.looks.resolved(format).align ?? {};
      this.#lying.set(format, (does = rotation === 0 && horizontal !== 'centerContinuous'));
    }
    return does;
  }
  #lookSeen(format: CellFormat | undefined): string | undefined {
    return this.#shows(format) && this.#lookOf(format);
  }
  // The same for formats that look the same in an empty cell.
  #lookOf(format: CellFormat | undefined): string {
    let look = this.#looks.get(format);
    if (look === undefined) {
      const { fill, borders } = this.#view.looks.resolved(format);
      this.#looks.set(format, (look = JSON.stringify([fill, borders])));
    }
    return look;
  }
  #valueAt(row: number, column: number, { value, formula }: Cell): CellValue | undefined {
    return formula === undefined ? value : cellsOf(this.#workbook, this.#environment).value(this.#index, row, column);
  }
  #isSeen(row: number, column: number, cell: Cell): boolean {
    const { rows, columns } = this.#geometry;
    if (rows.size(row) === 0 || columns.size(column) === 0) return false;
    if (this.#shows(cell.format) === 'lines') return true;
    const value = this.#valueAt(row, column, cell);
    return value !== undefined && value !== '' && !this.#view.isMerged(row, column); // that text is wherever it is in the merged cells
  }
  #hasGaps(column: number, { top, bottom }: CellRange): boolean {
    const { grid } = this.#sheet, { rows, columns } = this.#geometry;
    for (let row = top; row <= bottom && columns.size(column); row++) if (rows.size(row) && !grid.cell(row, column) && !grid.row(row)?.format) return true;
    return false;
  }
  // Where a box on the sheet is.
  // For Excel a drawing is as large as it is seen, with its outline and its shadow, and has the cell that begins where it ends.
  #cellsUnder({ drawing }: SheetDrawing, frame: Frame): CellRange {
    if (this.#environment.paper?.printer === undefined) return this.#cellsIn(frame);
    const { theme } = this.#workbook, { right, bottom } = reachOf({ ...drawing, frame }, theme) ?? { right: outlineOf(drawing, theme), bottom: outlineOf(drawing, theme) };
    // reachOf measures effects from the box after a quarter turn. Starting from
    // the original frame instead cuts off the tip of a sideways arrow (tdf#135828).
    const box = lyingBox(frame);
    return this.#cellsIn({ x: frame.x + box.x, y: frame.y + box.y, width: box.width + right, height: box.height + bottom }, NEARLY);
  }
  #cellsIn({ x, y, width, height }: Rect, more = -NEARLY): CellRange {
    const { rows } = this.#geometry, ends = [columnAt(this.#geometry, x + NEARLY), columnAt(this.#geometry, x + width + more)];
    return { top: rows.at(y), left: minOf(ends), bottom: rows.at(y + height + more), right: maxOf(ends) };
  }
}

// Lines belong to the cells that have them. Those at the edge may be of the page before.
const hasMoreThanLines = (scene: Scene): boolean => scene.some((item) => (item.type === 'group' ? hasMoreThanLines(item.items) : item.type !== 'path'));

const indexOf = (ranges: readonly CellRange[]): RangeIndex<undefined> => new RangeIndex(ranges.map((range) => ({ range, value: undefined })));
