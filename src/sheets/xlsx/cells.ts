// The cells of a sheet (x:sheetData), which are most of a large file: read as the text goes by, into a grid, and written as
// text. Everything else in the sheet comes back as elements.
import { entryOf } from '../../core/entries.ts';
import type { Allowance } from '../../core/limits.ts';
import {
  child, elements, escapeAttribute, escapeText, own, scanXml, weightOf, type XmlElement, type XmlNode,
} from '../../core/package/xml.ts';
import { isEmpty, isRichText, plainText, type RichText } from '../../core/text/text.ts';
import { CALCULATE_ARRAY, CALCULATE_CELL, cellMark, markOf } from '../cell-mark.ts';
import { internFormat } from '../format.ts';
import { toSerial } from '../formula/dates.ts';
import { forecastNames } from '../formula/forecast-names.ts';
import { DUMMY } from '../formula/readable.ts';
import { copier } from '../formula/rewrite.ts';
import type { Grid, GridBuilder } from '../grid.ts';
import type { Cell, CellFont, CellFormat, CellPicture, CellValue, DataTable, ErrorCode, RowInfo } from '../model.ts';
import { cellName, columnName, parseCell } from '../refs.ts';
import { escape, flag, isYes, needsSpace, number, readFields, refs, unescape, writeFields, type Fields } from './fields.ts';
import { needsArrayEntry, readFormula, writeReadable } from './formula.ts';
import { backup, forecastMarker, recover, savedForecast } from './formula-backup.ts';
import { QuickCell } from './quick-cell.ts';
import { readPhonetics, readText } from './strings.ts';
import { LONGEST_TEXT, visibleText } from '../text-limit.ts';
import { recoverText, type Original, type TextBackups } from './text-backup.ts';

// Where the cells of a sheet go to. The numbers in cells are places in these lists.
export interface CellSink {
  readonly grid: GridBuilder;
  readonly strings: readonly CellValue[];
  readonly originals?: ReadonlyMap<string, Original>;
  readonly phonetics?: ReadonlyMap<number, string>;            // how some of the strings are pronounced, as XML
  readonly formats: readonly (CellFormat | undefined)[];
  readonly fontOf: (id: number) => CellFont | undefined;       // of the readings above characters
  readonly dynamic?: ReadonlySet<number>;                      // the cell metadata that say a formula spills, from 1
  readonly keepsMetadata?: boolean;                            // cells say which metadata is theirs, for the part is kept
  readonly errors?: ReadonlyMap<number, ErrorCode>;            // the value metadata that say which error it really is, from 1
  readonly pictures?: ReadonlyMap<number, CellPicture>;        // and those that say which picture a cell shows
  readonly date1904?: boolean;
  readonly fromExcel?: boolean;
}

// And where they come from.
export interface CellSource {
  readonly grid: Grid;
  readonly backups: TextBackups;
  formatIndex(format: CellFormat | undefined): number;
  stringIndex(value: string | RichText, phonetics?: string, format?: CellFormat): number; // `format` is the cell's
  dynamicIndex(): number;                                      // the cell metadata for formulas that spill, from 1
  readonly keepsMetadata?: boolean;
  // The `vm` of a cell for its newer error or its picture. `mark` is the one it had in its file.
  valueIndex?(value: ErrorCode | CellPicture | undefined, mark: number | undefined, hasFormula: boolean): number | undefined;
  onUnreadable(formula: string): void;                         // told of a formula that Excel does not read
  onLongText(length: number, retained?: boolean): void;        // told of text beyond Excel's cell limit
  readonly macros?: boolean;                                   // a macro sheet, whose cells have functions of its own
  readonly fromOdf?: boolean;
  readonly customCalendar?: boolean;
  readonly date1904?: boolean;
  readonly tables?: ReadonlySet<string>;                       // the names of all, see `tableNames`
  tableAt(row: number, column: number): string | undefined;    // the name of the table there, for [@Column] in formulas
}

const PLAIN = internFormat({});            // of a cell that does not look as its row or column says

const level = { ...number, read: (text: string) => number.read(text) || undefined };
const ROW: Fields<RowInfo> = {
  height: ['ht', number],
  custom: ['customHeight', flag],
  hidden: ['hidden', flag],
  level: ['outlineLevel', level],
  collapsed: ['collapsed', flag],
  thickTop: ['thickTop', flag],
  thickBottom: ['thickBot', flag],
};
// What a row says that means nothing here: where it is, and hints for drawing it.
const ROW_HINTS = new Set(['r', 'spans', 'x14ac:dyDescent', 'ph', 'xr:uid']);

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Attributes = Record<string, string>;
interface Building { readonly name: string; readonly attributes: Attributes; readonly children: XmlNode[] }

// Reads a sheet's text into the sink, and gives its root without x:sheetData. What is there beside the cells, merges by the million
// for instance, counts among the `elements` of the file.
export function readSheet(source: string | Iterable<string>, sink: CellSink, elements?: Allowance): XmlElement | undefined {
  let root: Building | undefined, current: Building | undefined; // the element that is built, if this is not in the data
  const stack: Building[] = [], cells = new CellReader(sink);
  scanXml(source, {
    open(name, attributes, count) {
      const element = { name, attributes, children: [] };
      if (current && !(name === 'x:sheetData' && current === root)) {
        if ((!stack.length && name === 'x:t') || elements?.take(weightOf(count)) !== false) current.children.push(element);
        stack.push(current);
        current = element;
      } else if (!root) root = current = element;
      else if (current) {
        current = undefined;
        cells.begin(root);
      } else if (name === 'x:is') cells.rich = current = element;
      else if (name === 'x:extLst') cells.extensions = current = element;
      else cells.open(name, attributes);
    },
    close(name) {
      if (current) current = stack.pop();
      else if (name !== 'x:sheetData') cells.close(name);
      else {
        cells.end();
        current = root;
      }
    },
    text(text) {
      if (current) current.children.push(text);
      else cells.text(text);
    },
    take: (text, at, namespace) => (current || namespace !== 'x' ? at : cells.take(text, at)),
  });
  return root;
}

class CellReader {
  rich: XmlElement | undefined; // the text of a cell that has it inside
  extensions: XmlElement | undefined;
  readonly #sink: CellSink;
  readonly #quick = new QuickCell();
  readonly #formattedColumns: (readonly [from: number, to: number])[] = [];
  #row = -1;
  #column = -1;
  #rowFormat: CellFormat | undefined;
  #run: { readonly at: number; count: number; readonly info: RowInfo; readonly key: string } | undefined; // rows with the same properties
  #cell: Attributes = {};
  #formula: Attributes | undefined;
  #source = '';
  #value: string | undefined;
  #inside: 'value' | 'formula' | undefined;
  #keepRows: 'all' | 'empty' | undefined; // even an empty row can differ from one not in the file in visibility or height
  readonly #shared = new Map<
    string,
    { readonly row: number; readonly column: number; readonly copy: (rows: number, columns: number) => string }
  >();
  readonly #waiting: { readonly row: number; readonly column: number; readonly group: string; readonly cell: Cell }[] = [];

  constructor(sink: CellSink) {
    this.#sink = sink;
  }

  // `sheet` has what stands before the cells.
  begin(sheet: XmlElement): void {
    if (isYes(child(sheet, 'x:sheetFormatPr')?.attributes['zeroHeight'])) this.#keepRows = 'all';
    for (const {
      attributes: { min, max, style = '0' },
    } of elements(child(sheet, 'x:cols'), 'x:col')) {
      const format = this.#sink.formats[Number(style)];
      if (format) this.#formattedColumns.push([Number(min) - 1, Number(max) - 1]);
      if (format?.font || format?.style) this.#keepRows ??= 'empty';
    }
  }

  end(): void {
    this.#closeRun();
    for (const { row, column, group, cell } of this.#waiting) {
      // whose formula is shared by one that came later
      const from = this.#shared.get(group);
      if (from) this.#sink.grid.cell(row, column, { ...cell, formula: own(from.copy(row - from.row, column - from.column)) });
    }
  }

  // A cell in its usual form, from the text itself. Gives where it ends, or the same place if there is none.
  take(source: string, at: number): number {
    const quick = this.#quick;
    if (!quick.read(source, at)) return at;
    const { strings, phonetics, formats } = this.#sink,
      { type, style, value, formula } = quick,
      cell: Mutable<Cell> = {};
    this.#row = quick.row - 1;
    this.#column = quick.column - 1;
    if (typeof value === 'string') cell.value = readValue(type, value, strings, this.#sink.date1904 ?? false)!;
    else if (value !== undefined) cell.value = type === 's' ? (strings[value] ?? '') : value;
    if (formula) cell.formula = readFormula(unescape(own(formula)), this.#sink.date1904, this.#sink.fromExcel);
    const extra = type === 's' ? phonetics?.get(Number(value)) : undefined;
    if (extra) cell.extra = extra;
    this.#add(cell, formats[style]);
    return quick.end;
  }

  open(name: string, attributes: Attributes): void {
    if (name === 'x:c') this.#openCell(attributes);
    else if (name === 'x:v') this.#inside = 'value';
    else if (name === 'x:f') {
      this.#inside = 'formula';
      this.#formula = attributes;
    } else if (name === 'x:row') this.#openRow(attributes);
  }

  close(name: string): void {
    if (name === 'x:c') this.#closeCell();
    else this.#inside = undefined;
  }

  text(text: string): void {
    if (this.#inside === 'value') this.#value = this.#value === undefined ? text : this.#value + text;
    else if (this.#inside === 'formula') this.#source += text;
  }

  #openRow(attributes: Attributes): void {
    const at = Number(attributes['r']);
    this.#row = at >= 1 ? at - 1 : this.#row + 1;
    this.#column = -1;
    let key = '';
    for (const name in attributes) if (!ROW_HINTS.has(name)) key += `${name}=${entryOf(attributes, name)} `;
    if (this.#run && (this.#run.key !== key || this.#run.at + this.#run.count !== this.#row)) this.#closeRun();
    if ((key || this.#keepRows) && !this.#run) {
      const format = isYes(attributes['customFormat']) ? (this.#sink.formats[Number(attributes['s'] ?? 0)] ?? PLAIN) : undefined;
      this.#run = {
        at: this.#row,
        count: 0, key,
        info: {
          ...readFields({ name: '', attributes, children: [] }, ROW),
          ...(format && (format !== PLAIN || this.#formattedColumns.length > 0) && { format }),
        },
      };
    }
    if (this.#run) this.#run.count++;
    this.#rowFormat = this.#run?.info.format;
  }

  #closeRun(): void {
    const run = this.#run;
    if (run && (this.#keepRows || !isEmpty(run.info))) this.#sink.grid.rows(run.at, run.count, run.info);
    this.#run = undefined;
  }

  #openCell(attributes: Attributes): void {
    this.#cell = attributes;
    this.#formula = this.#value = this.rich = this.extensions = undefined;
    this.#source = '';
    const place = attributes['r'] ?? '';
    let column = 0,
      row = 0;
    for (let i = 0; i < place.length; i++) {
      const code = place.charCodeAt(i) | 32;
      if (code >= 97 && code <= 122 && !row) column = column * 26 + code - 96;
      else if (code >= 48 && code <= 57 && column) row = row * 10 + (code & 15);
      else {
        // some programs write what is no place: 1_1
        column = row = 0;
        break;
      }
    }
    this.#column = column ? column - 1 : this.#column + 1;
    if (row) this.#row = row - 1; // the cell knows better than its row
  }

  #closeCell(): void {
    const { strings, phonetics, formats, date1904 = false, keepsMetadata, errors, pictures, fontOf } = this.#sink,
      { t: type, s: style = '0', cm, vm } = this.#cell;
    const cell: Mutable<Cell> = {};
    const error = type === 'e' && vm !== undefined ? errors?.get(Number(vm)) : undefined;
    const value = error ? { error } : this.rich ? readText(this.rich) : readValue(type, this.#value, strings, date1904);
    if (value !== undefined) cell.value = value;
    if (this.#formula) this.#readFormula(cell, this.#formula, this.#row, this.#column);
    else if (this.extensions && typeof value === 'string') cell.value = recoverText(this.extensions, value, this.#sink.originals);
    const picture = vm === undefined ? undefined : pictures?.get(Number(vm));
    if (picture) cell.picture = picture;
    if (isYes(this.#cell['ph'])) cell.phonetic = true;
    const mark = markOf(keepsMetadata && !cell.dynamic ? cm : undefined, keepsMetadata ? vm : undefined,
      (cell.formula !== undefined || cell.table !== undefined) && isYes(this.#formula?.['ca']),
      cell.array !== undefined && isYes(this.#formula?.['aca']));
    const extra =
      mark + (this.rich ? readPhonetics(this.rich, fontOf) : type === 's' ? (phonetics?.get(Number(this.#value)) ?? '') : '');
    if (extra) cell.extra = extra;
    this.#add(cell, formats[Number(style)], this.#formula !== undefined);
  }

  #add(cell: Mutable<Cell>, format: CellFormat | undefined, hasFormula = cell.formula !== undefined): void {
    const { grid } = this.#sink,
      row = this.#row,
      column = this.#column,
      hasValue = cell.value !== undefined;
    if (!hasValue && !hasFormula && grid.has(row, column)) return; // some programs write a cell again, without what is in it
    if (format) cell.format = format;
    else if (!hasValue && (this.#rowFormat || this.#formattedColumns.some(([from, to]) => column >= from && column <= to)))
      cell.format = PLAIN;
    grid.cell(row, column, cell);
    // For column heights a cell already marks this row as present. Keep only the empty rows before it.
    const run = this.#run;
    if (this.#keepRows === 'empty' && run && row === run.at + run.count - 1 && isEmpty(run.info) && grid.has(row, column)) {
      if (--run.count) this.#closeRun();
      else this.#run = undefined;
    }
  }

  #readFormula(cell: Mutable<Cell>, attributes: Attributes, row: number, column: number): void {
    const { t: type, ref, si = '' } = attributes, formula = unescape(own(this.#source));
    const read = (this.extensions && recover(this.extensions, formula))
      ?? (formula && readFormula(formula, this.#sink.date1904, this.#sink.fromExcel));
    const text = this.extensions && savedForecast(this.extensions, formula) ? forecastNames(read, true) : read;
    if (type === 'dataTable') cell.table = readDataTable(attributes);
    else if (type === 'shared') {
      if (text && ref !== undefined) this.#shared.set(si, { row, column, copy: copier(text) });
      const group = this.#shared.get(si);
      if (text) cell.formula = text;
      else if (group) cell.formula = own(group.copy(row - group.row, column - group.column));
      else this.#waiting.push({ row, column, group: si, cell });
    } else if (text) {
      cell.formula = text;
      if (type !== 'array') return;
      cell.array = ref ?? cellName(row, column);
      if (this.#sink.dynamic?.has(Number(this.#cell['cm']))) cell.dynamic = true;
    }
  }
}

function readValue(
  type: string | undefined, value: string | undefined, strings: readonly CellValue[], date1904: boolean,
): CellValue | undefined {
  if (type === 'str' || type === 'inlineStr') return own(unescape(value ?? ''));
  if (value === undefined || value === '') return undefined;
  if (type === undefined || type === 'n') {
    const number = Number(value);
    return number === number ? number : own(value);
  }
  if (type === 's') return strings[Number(value)] ?? '';
  if (type === 'b') return isYes(value);
  if (type === 'e') return { error: own(value) as ErrorCode };
  return type === 'd' ? readDate(value, date1904) : own(value);
}

function readDate(text: string, date1904: boolean): number | string {
  const [, year, month, day, hours = 0, minutes = 0, seconds = 0] =
    /^(?:(\d{1,6})-(\d{1,2})-(\d{1,2}))?(?:T?(\d+):(\d+)(?::([\d.]+))?)?Z?$/.exec(text.trim()) ?? [text];
  if (year === undefined && !hours && !minutes && !seconds) return own(text);
  return (
    (year === undefined ? 0 : toSerial(Number(year), Number(month), Number(day), date1904)) +
    (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) / 86400
  );
}

// For an input cell that was deleted the file has some place, and says so.
function readDataTable({ ref = '', r1 = '', r2 = '', dt2D, dtr, del1, del2 }: Attributes): DataTable {
  const first = isYes(del1) ? '#REF!' : r1, second = isYes(del2) ? '#REF!' : r2;
  if (isYes(dt2D)) return { range: ref, rowInput: first, columnInput: second };
  return { range: ref, ...(isYes(dtr) ? { rowInput: first } : { columnInput: first }) };
}

// ---- writing ----

// Errors that came later than the format are written as Excel does: for a formula the one that older programs show, else as
// they are. Those that Excel does not know at all would make it refuse the file.
const NO_PICTURE: CellValue = { error: '#VALUE!' }; // what programs show that know no pictures in cells
const CLASSIC: ReadonlySet<ErrorCode> = new Set([
  '#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#GETTING_DATA',
]);
const NEWER: ReadonlySet<ErrorCode> = new Set([
  '#SPILL!', '#CALC!', '#FIELD!', '#BLOCKED!', '#CONNECT!', '#BUSY!', '#UNKNOWN!', '#TIMEOUT!', '#PYTHON!',
]);

// The rows, one after the other, as they stand in x:sheetData.
export function* writeRows(source: CellSource): Generator<string> {
  const { grid } = source, rows = grid.rows(), heads: string[] = [], styles: string[] = ['"'];
  let stretch = rows.next(), writtenUntil = 0; // rows before it have been written
  const describe = ({ format, ...info }: RowInfo): string =>
    `${format ? ` s="${source.formatIndex(format)}" customFormat="1"` : ''}${Object.entries(writeFields(info, ROW))
      .map(([name, value]) => (value === undefined ? '' : ` ${name}="${value}"`))
      .join('')}`;
  // Rows that have properties but no cells, before one that has. Leaves the stretch that this one may be in.
  const writeEmpty = function* (until: number): Generator<string> {
    while (!stretch.done && stretch.value[0] < until) {
      const [at, count, properties] = stretch.value, from = Math.max(at, writtenUntil), to = Math.min(at + count, until);
      const attributes = from < to ? describe(properties) : '';
      for (let i = from; i < to; i++) yield `<row r="${i + 1}"${attributes}/>`;
      writtenUntil = Math.max(writtenUntil, to);
      if (at + count > until) return;
      stretch = rows.next();
    }
  };
  // Read plain constants from the column lists without making a Cell and
  // a coordinate tuple for every entry. Formulas and richer cells use the general writer.
  for (const { at, height, columns, cells } of grid.lists.chunks) for (let r = 0; r < height; r++) {
    const row = at + r, number = String(row + 1);
    let text = '';
    for (let i = 0; i < cells.length; i++) {
      const list = cells[i]!, value = list.values[r], column = columns[i]!;
      if (value === undefined) continue;
      if (!text) {
        if (!stretch.done) yield* writeEmpty(row);
        text = `<row r="${number}"${!stretch.done && stretch.value[0] <= row ? describe(stretch.value[2]) : ''}>`;
        writtenUntil = row + 1;
      }
      if (value !== null && typeof value === 'object') {
        text += writeCell(value, row, column, source);
        continue;
      }
      const formula = list.formulas?.[r], format = list.formats ? list.formats[r] : list.format;
      if (formula !== undefined || (typeof value === 'string' && value.length > LONGEST_TEXT) ||
        (typeof value === 'number' && !Number.isFinite(value))) {
        const cell: Mutable<Cell> = {};
        if (value !== null) cell.value = value;
        if (formula !== undefined) cell.formula = formula;
        if (format) cell.format = format;
        text += writeCell(cell, row, column, source);
        continue;
      }
      const style = source.formatIndex(format);
      text += (heads[column] ??= '<c r="' + columnName(column)) + number + (styles[style] ??= `" s="${style}"`);
      if (value === null) text += '/>';
      else if (typeof value === 'number') text += `><v>${value}</v></c>`;
      else if (typeof value === 'string') text += ` t="s"><v>${source.stringIndex(value, undefined, format)}</v></c>`;
      else text += value ? ' t="b"><v>1</v></c>' : ' t="b"><v>0</v></c>';
    }
    if (text) yield text + '</row>';
  }
  yield* writeEmpty(Infinity);
}

const spaceOf = (text: string): string => (needsSpace(text) ? ' xml:space="preserve"' : '');

const CM = / cm="(\d+)"/, VM = / vm="(\d+)"/;
const newerError = (value: CellValue | undefined): ErrorCode | undefined =>
  (typeof value === 'object' && !isRichText(value) && NEWER.has(value.error) ? value.error : undefined);

// The numbers of a cell in the metadata: of its formula, and of a value that is richer than what a cell can have. `always`:
// of a newer error even if no formula gave it.
export function marksOf(
  { value, formula, dynamic, picture, extra }: Cell,
  source: CellSource,
  always = false,
): { readonly cm?: number | undefined; readonly vm?: number | undefined } {
  const mark = cellMark(extra), error = newerError(value);
  if (!mark && !dynamic && !picture && error === undefined) return {};
  const kept = (attribute: RegExp): number | undefined => {
    const text = attribute.exec(mark)?.[1];
    return text === undefined ? undefined : Number(text);
  };
  const cm = source.keepsMetadata ? kept(CM) : undefined,
    vm = kept(VM),
    isRich = always || formula !== undefined || vm !== undefined;
  return {
    cm: dynamic && formula !== undefined ? source.dynamicIndex() : cm,
    vm: source.valueIndex
      ? source.valueIndex(picture ?? (isRich ? error : undefined), vm, formula !== undefined)
      : source.keepsMetadata
        ? vm
        : undefined,
  };
}

function writeCell(cell: Cell, row: number, column: number, source: CellSource): string {
  const { formula, array, table, format, phonetic, extra } = cell;
  let extension = '';
  let { value = cell.picture && NO_PICTURE } = cell, head = `<c r="${columnName(column)}${row + 1}"`, content = '';
  const style = source.formatIndex(format);
  if (style) head += ` s="${style}"`;
  const mark = cellMark(extra), always = mark.includes(CALCULATE_CELL) ? CALCULATE_CELL : '';
  if (table) content = `<f${writeDataTable(table)}${always}/>`;
  else if (formula !== undefined) {
    if (isRichText(value)) value = plainText(value);
    const visible = forecastNames(formula, false);
    let shown = writeReadable(visible, { ...source, table: source.tableAt(row, column) });
    if (shown !== formula && shown.startsWith(DUMMY + '(')) ({ shown, extension } = backup(formula, shown, value));
    else if ((source.fromOdf && forecastNames(visible, true) !== visible) ||
      (formula !== visible && forecastNames(visible, true) === formula)) extension = forecastMarker(shown);
    const text = escape(shown),
      filled = array ?? (cell.dynamic || (source.fromOdf && needsArrayEntry(formula)) ? cellName(row, column) : undefined);
    const whole = filled !== undefined && mark.includes(CALCULATE_ARRAY) ? CALCULATE_ARRAY : '';
    content = `<f${filled === undefined ? '' : ` t="array" ref="${escapeAttribute(refs.write(filled))}"`}${always}${whole}${spaceOf(text)}>${escapeText(text)}</f>`;
  }
  const text = typeof value === 'string' ? value : isRichText(value) ? plainText(value) : '';
  if (text.length > LONGEST_TEXT) {
    const saved = formula === undefined && !table && (typeof value === 'string' || isRichText(value))
      ? source.backups.save(value, text) : undefined;
    if (saved) extension = saved.extension;
    source.onLongText(text.length, !!saved);
    value = saved?.shown ?? visibleText(text);
  }
  const isRich = newerError(value) !== undefined && (formula !== undefined || mark.includes(' vm='));
  if (typeof value === 'number') {
    if (Number.isFinite(value)) content += `<v>${value}</v>`;
    else value = { error: '#NUM!' };
  }
  if (typeof value === 'string' && formula !== undefined) {
    head += ' t="str"';
    content += `<v${spaceOf(value)}>${escapeText(escape(value))}</v>`;
  } else if (typeof value === 'string' || isRichText(value)) {
    head += ' t="s"';
    content += `<v>${source.stringIndex(value, extra?.slice(mark.length) || undefined, format)}</v>`;
  } else if (typeof value === 'boolean') {
    head += ' t="b"';
    content += `<v>${value ? 1 : 0}</v>`;
  } else if (typeof value === 'object') {
    head += ' t="e"';
    content += `<v>${CLASSIC.has(value.error) || (!isRich && NEWER.has(value.error)) ? value.error : '#VALUE!'}</v>`;
  }
  const { cm, vm } = marksOf(cell, source);
  if (cm !== undefined) head += ` cm="${cm}"`;
  if (vm !== undefined) head += ` vm="${vm}"`;
  if (phonetic) head += ' ph="1"';
  return content ? `${head}>${content}${extension}</c>` : `${head}/>`;
}

function writeDataTable({ range, rowInput, columnInput }: DataTable): string {
  const start = ` t="dataTable" ref="${escapeAttribute(refs.write(range))}"`;
  const place = (number: 1 | 2, name = '#REF!'): string =>
    parseCell(name) ? ` r${number}="${escapeAttribute(name)}"` : ` del${number}="1" r${number}="A1"`;
  if (rowInput === undefined) return `${start}${place(1, columnInput)}`;
  if (columnInput === undefined) return `${start} dtr="1"${place(1, rowInput)}`;
  return `${start} dt2D="1" dtr="1"${place(1, rowInput)}${place(2, columnInput)}`;
}
