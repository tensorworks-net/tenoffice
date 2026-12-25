// What new sheets are made of, as plain data: rows of values with tables among them, for `createWorkbook`.
//
//   rows: [
//     [{ value: 'Orders', format: { style: 'Title' } }],
//     ['As of', { date: '2027-02-26' }],
//     [],
//     { table: 'Orders', columns: ['Item', 'Price', { name: 'With tax', formula: '[@Price]*1.2', total: 'sum' }], rows: [['Chair', 340], ['Table', 2150]] },
//   ]
//
// Text is text, also if it begins with '='. How a cell looks comes from its column, its row and itself, the last first.
import type { Hyperlink } from '../core/text/properties.ts';
import { isRichText, richText, type RichText } from '../core/text/text.ts';
import { toSerial } from './formula/dates.ts';
import { copier } from './formula/rewrite.ts';
import { rewrite } from './formula/tokens.ts';
import { internFormat, mergeFormat } from './format.ts';
import { GridBuilder, MAX_COLUMNS, MAX_ROWS } from './grid.ts';
import type { Cell, CellComment, CellFormat, CellValue, ColumnInfo, RowInfo, SheetTable } from './model.ts';
import { nameProblem } from './names.ts';
import { cellName, rangeName } from './refs.ts';
import { fullReference, totalIn, type TotalFunction } from './tables.ts';

// A `Date` is taken for the day and time that its `toString` says. null leaves a gap, as nothing at all does.
export type CellContent = CellValue | Date | NewCell | null | undefined;

export interface NewCell extends Omit<Cell, 'value' | 'formula'> {
  readonly value?: CellValue | Date;
  readonly date?: string; // instead of a value: '2027-02-26' or '2027-02-26T09:30'
  readonly time?: string; // or only '09:30'
  // A function for one that names cells of its own row, whose number it gets: (row) => `B${row}*C${row}`.
  readonly formula?: string | ((row: number) => string);
  readonly name?: string; // for formulas in the whole workbook to call the cell by
  readonly span?: number; // columns that are merged into it: what comes next in the row is after them
  readonly rowSpan?: number; // rows: those below have to leave a gap for it
  readonly link?: string | Hyperlink; // 'https://…', or a place in the workbook: '#Orders!A1'
  readonly note?: string | RichText;
}

export type RowContent = readonly CellContent[] | NewRow | NewTable;

export interface NewRow extends RowInfo {
  readonly cells: readonly CellContent[];  // a `format` is for these alone, and for the gaps among them
}

export interface NewColumn extends ColumnInfo {
  readonly count?: number;                 // of columns that are like this
}

// A table takes a row for its header, one for each of its rows, and one for totals if a column has any.
export interface NewTable {
  readonly table: string; // its name, as formulas call it
  readonly columns: readonly (string | NewTableColumn)[];
  readonly rows: Iterable<readonly CellContent[]>; // columns with a formula can be left out, at the end or with null
  // 'TableStyleLight1' to 'TableStyleDark11', one of the workbook's, or '' for none. Default 'TableStyleMedium2'.
  readonly style?: string | SheetTable['style'];
  readonly filter?: boolean; // buttons in the header. Default true. `filterColumn` of `sheets/edit` shows only some rows
}
export interface NewTableColumn {
  readonly name: string;
  readonly formula?: string;               // of all its cells: '[@Quantity]*[@Price]'. Relative places are as in the first row
  readonly total?: TotalFunction | { readonly label: string } | { readonly formula: string };
  readonly format?: CellFormat;            // of all but the header, which is aligned like the others
  readonly headerFormat?: CellFormat;
}

export type TableToBe = Omit<SheetTable, 'id'>; // the workbook numbers them

// ---- dates ----

const DATE = 'm/d/yyyy', TIME = 'h:mm', BOTH = 'm/d/yyyy h:mm';
const DAY = /^(\d{4})-(\d\d)-(\d\d)$/, CLOCK = /^(\d\d?):(\d\d)(?::(\d\d(?:\.\d+)?))?$/;

// The number that a workbook has for a day, a time or both: '2027-02-26', '09:30', '2027-02-26T09:30', or a `Date` as this
// computer's clock shows it.
export function dateNumber(date: string | Date, date1904 = false): number {
  if (typeof date !== 'string') {
    if (Number.isNaN(date.getTime())) throw new RangeError('This date is not valid');
    const time = date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000;
    return toSerial(date.getFullYear(), date.getMonth() + 1, date.getDate(), date1904) + time / 86_400;
  }
  const [day = '', clock] = date.includes(':') && !date.includes('-') ? ['', date] : date.split(/[T ]/);
  const days = DAY.exec(day), times = CLOCK.exec(clock ?? '');
  if ((!days && !times) || (day && !days) || (clock !== undefined && !times))
    throw new RangeError(`'${date}' is no date like '2027-02-26' or '2027-02-26T09:30'`);
  const [, year, month, number] = days ?? [], [, hours, minutes, seconds = 0] = times ?? [];
  // A `Date` takes February 30 for March 2.
  const isDay = !days || new Date(Date.UTC(Number(year), Number(month) - 1, Number(number))).toISOString().startsWith(day);
  const isTime = !times || (Number(minutes) < 60 && Number(seconds) < 60 && (!days || Number(hours) < 24));
  if (!isDay || !isTime) throw new RangeError(`There is no '${date}'`);
  return (days ? toSerial(Number(year), Number(month), Number(number), date1904) : 0)
    + (times ? (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) / 86_400 : 0);
}

// ---- one sheet ----

export interface Place { readonly row: number; readonly column: number }

// These give as many values as there are, for the cells beside them.
const SPILLS =
  /^(?:_xl(?:fn|ws)\.)*(?:CHOOSECOLS|CHOOSEROWS|DROP|EXPAND|FILTER|GROUPBY|HSTACK|MAKEARRAY|PIVOTBY|RANDARRAY|SEQUENCE|SORT|SORTBY|TAKE|TEXTSPLIT|TOCOL|TOROW|UNIQUE|VSTACK|WRAPCOLS|WRAPROWS)\(/i;

const plainFormula = (formula: string): string => formula.replace(/^\s*=/, '');

// Puts content on a sheet, and gathers what of it is not in cells.
export class SheetComposer {
  readonly grid = new GridBuilder();
  readonly merges: string[] = [];
  readonly links: { readonly range: string; readonly link: Hyperlink }[] = [];
  readonly comments: CellComment[] = [];
  readonly tables: TableToBe[] = [];
  readonly names: (Place & { readonly name: string })[] = [];
  readonly styles = new Set<string>(); // the names of those that are used
  readonly #date1904: boolean;
  #columns: (CellFormat | undefined)[] = [];
  #merged = new Map<CellFormat | undefined, Map<CellFormat | undefined, CellFormat | undefined>>();

  constructor(date1904 = false) {
    this.#date1904 = date1904;
  }

  // From the first column on. A number is a width, null leaves one as it is.
  columns(columns: readonly (number | NewColumn | null)[]): void {
    let at = 0;
    for (const column of columns) {
      const { count = 1, format: own, ...info }: NewColumn = typeof column === 'number' ? { width: column } : (column ?? {});
      checkRoom(0, at + count - 1);
      const format = this.#over(undefined, own);
      if (column !== null)
        this.grid.columns(at, count, { ...(info.width !== undefined && { custom: true }), ...info, ...(format && { format }) });
      for (let i = 0; i < count; i++) this.#columns[at++] = format;
    }
  }

  // Gives the row after them.
  rows(rows: Iterable<RowContent>, row = 0, column = 0): number {
    for (const content of rows) {
      checkRoom(row, column);
      if (isList(content)) this.#cells(content, row++, column);
      else if ('table' in content) row = this.table(content, row, column);
      else {
        const { cells, format, ...info } = content;
        if (Object.keys(info).length) this.grid.rows(row, 1, { ...(info.height !== undefined && { custom: true }), ...info });
        this.#cells(cells, row++, column, format);
      }
    }
    return row;
  }

  #cells(cells: readonly CellContent[], row: number, column: number, format?: CellFormat): void {
    for (let i = 0; i < cells.length; i++) column += this.cell(cells[i] ?? (format ? {} : undefined), row, column, format);
  }

  // Gives the row after it.
  table(
    { table: name, columns: given, rows, style = 'TableStyleMedium2', filter = true }: NewTable,
    top: number, left: number,
  ): number {
    if (nameProblem({ names: [], sheets: [] }, name)) throw new RangeError(`A table cannot be called '${name}'`);
    const list = given.map((column): NewTableColumn => (typeof column === 'string' ? { name: column } : column));
    const names = new Set(list.map((column) => column.name.toLowerCase()));
    if (!list.length || names.size < list.length || names.has(''))
      throw new RangeError(`The columns of table '${name}' need names, and each its own`);
    const formats = list.map(({ format }) => format && internFormat(format)),
      formulas = list.map(({ formula }) =>
        formula === undefined
          ? undefined
          : rewrite(plainFormula(formula), ({ type, text }) => (type === 'table' ? fullReference(text, name) : text)),
      );
    const copies = formulas.map((formula) => (formula === undefined ? undefined : copier(formula)));
    let row = top;
    list.forEach(({ name: column, format, headerFormat }, i) =>
      this.cell(
        { value: column, ...(headerFormat && { format: headerFormat }) },
        row,
        left + i,
        format?.align && { align: format.align },
      ),
    );
    row++;
    for (const cells of rows) {
      if (cells.length > list.length)
        throw new RangeError(`A row of table '${name}' has ${cells.length} cells, for ${list.length} columns`);
      for (let i = 0; i < list.length; i++) {
        const copied = copies[i]?.(row - top - 1, 0);
        this.cell(cells[i] ?? (copied === undefined ? undefined : { formula: copied }), row, left + i, formats[i]);
      }
      row++;
    }
    if (row === top + 1) row++; // there is always one
    checkRoom(row - 1, left);
    const columns = list.map(({ name: column, total }, i): SheetTable['columns'][number] => ({
      name: column,
      ...(formulas[i] !== undefined && { formula: formulas[i] }),
      ...(total !== undefined &&
        (typeof total === 'string'
          ? { totalsFunction: total }
          : 'label' in total
            ? { totalsLabel: total.label }
            : { totalsFunction: 'custom', totalsFormula: plainFormula(total.formula) })),
    }));
    const totals = list.some(({ total }) => total !== undefined),
      right = left + list.length - 1,
      body = { top, left, bottom: row - 1, right };
    if (totals) {
      columns.forEach((column, i) => this.cell(totalIn({ name }, column), row, left + i, formats[i]));
      row++;
    }
    this.tables.push({
      name,
      range: rangeName({ ...body, bottom: row - 1 }),
      ...(totals && { totals }),
      columns,
      ...(filter && { filter: { range: rangeName(body) } }),
      ...(style && { style: typeof style === 'string' ? { name: style, rowStripes: true } : style }),
    });
    return row;
  }

  // Gives how many columns it takes.
  cell(content: CellContent, row: number, column: number, format?: CellFormat): number {
    if (content === undefined || content === null) return 1;
    checkRoom(row, column);
    const outer = this.#over(this.#columns[column], format);
    if (!isNewCell(content)) {
      const { value, number } = this.#value(content);
      this.grid.cell(
        row, column,
        cellOf(
          { value },
          number !== undefined && outer?.number === undefined ? this.#over(outer, internFormat({ number })) : outer,
        ),
      );
      return 1;
    }
    const { value: given, date, time, formula, format: own, name, span = 1, rowSpan = 1, link, note, ...rest } = content;
    const said = given ?? date ?? time,
      { value, number } = said === undefined ? {} : given === undefined ? this.#day(said as string) : this.#value(given);
    const base = link !== undefined && own?.style === undefined ? this.#over(outer, HYPERLINK) : outer;
    let look = this.#over(base, own);
    if (number !== undefined && look?.number === undefined) look = this.#over(look, internFormat({ number }));
    const text = formula === undefined ? undefined : plainFormula(typeof formula === 'function' ? formula(row + 1) : formula);
    const isSpilling = text !== undefined && rest.dynamic === undefined && rest.array === undefined && SPILLS.test(text);
    this.grid.cell(
      row, column,
      cellOf(
        {
          ...rest,
          ...(value !== undefined && { value }),
          ...(text !== undefined && { formula: text }),
          ...(isSpilling && { dynamic: true, array: cellName(row, column) }),
        },
        look,
      ),
    );
    const at = cellName(row, column);
    if (name !== undefined) this.names.push({ name, row, column });
    if (link !== undefined)
      this.links.push({
        range: at,
        link: typeof link !== 'string' ? link : link.startsWith('#') ? { anchor: link.slice(1) } : { url: link },
      });
    if (note !== undefined)
      this.comments.push({ id: `${this.comments.length + 1}`, cell: at, text: typeof note === 'string' ? richText(note) : note });
    if (span > 1 || rowSpan > 1) {
      checkRoom(row + rowSpan - 1, column + span - 1);
      this.merges.push(rangeName({ top: row, left: column, bottom: row + rowSpan - 1, right: column + span - 1 }));
      // Their borders are those of the cells at the edges.
      if (look)
        for (let i = 0; i < rowSpan; i++)
          for (let j = 0; j < span; j++) if (i || j) this.grid.cell(row + i, column + j, { format: look });
    }
    return span;
  }

  #value(value: CellValue | Date): { readonly value: CellValue; readonly number?: string } {
    if (typeof value === 'number')
      return { value: Number.isFinite(value) ? value : { error: Number.isNaN(value) ? '#NUM!' : '#DIV/0!' } };
    return value instanceof Date ? this.#day(value) : { value };
  }

  #day(date: string | Date): { readonly value: number; readonly number: string } {
    const value = dateNumber(date, this.#date1904),
      isTime = typeof date === 'string' && !date.includes('-');
    return { value, number: isTime ? TIME : Number.isInteger(value) ? DATE : BOTH };
  }

  // One format over another, both shared ones or as they were given. The result is remembered, as most cells look like others.
  #over(base: CellFormat | undefined, over: CellFormat | undefined): CellFormat | undefined {
    if (!over) return base;
    over = internFormat(over);
    let known = this.#merged.get(base);
    if (!known) this.#merged.set(base, (known = new Map()));
    if (known.has(over)) return known.get(over);
    const result = saysNothing(over) ? base : internFormat(base ? mergeFormat(base, over) : over);
    known.set(over, result);
    if (over.style !== undefined) this.styles.add(over.style);
    return result;
  }
}

function checkRoom(row: number, column: number): void {
  if (row >= MAX_ROWS) throw new RangeError(`A sheet has no more than ${MAX_ROWS} rows`);
  if (column >= MAX_COLUMNS) throw new RangeError(`A sheet has no more than ${MAX_COLUMNS} columns`);
}

// `{}`, or `{ font: {} }`, as they come from code that puts formats together.
const saysNothing = (format: CellFormat): boolean =>
  Object.values(format).every((part) => part === undefined || (typeof part === 'object' && !Object.keys(part).length));

const HYPERLINK = internFormat({ style: 'Hyperlink' });

const isList = (content: RowContent): content is readonly CellContent[] => Array.isArray(content);
const isNewCell = (content: CellValue | Date | NewCell): content is NewCell =>
  typeof content === 'object' && !(content instanceof Date) && !('error' in content) && !isRichText(content);
const cellOf = (cell: Cell, format: CellFormat | undefined): Cell => (format ? { ...cell, format } : cell);
