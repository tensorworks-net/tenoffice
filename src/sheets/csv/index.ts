// Comma-separated values and its kin. The file says nothing of itself: neither its encoding, nor its delimiter, nor what
// is a number; all of that is found out, unless the options say it.
import type { Format, ReadOptions, WriteOptions } from '../../core/document/document.ts';
import { Allowance } from '../../core/limits.ts';
import { decode, decodeFile } from '../../core/package/encoding.ts';
import { joined } from '../../core/text/joined.ts';
import { plainText, isRichText } from '../../core/text/text.ts';
import { createWorkbook, namedByFile, sheetName } from '../create.ts';
import { formatAt, internFormat } from '../format.ts';
import { GridBuilder, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Cell, CellValue, Workbook } from '../model.ts';
import { formatValue, parseInput } from '../number/index.ts';
import { separatorsOf } from '../number/locale.ts';
import { findDelimiter, quoted, scanFields } from './fields.ts';

export interface CsvReadOptions extends ReadOptions {
  readonly delimiter?: string;
  readonly encoding?: string; // a name that TextDecoder knows
  readonly locale?: string; // how numbers and dates are written. Default 'en-US'
  // Fields mean what they would if they were typed (the default), only numbers mean something, or all is text.
  readonly types?: 'typed' | 'numbers' | 'text';
  readonly formulas?: boolean; // what begins with = is a formula. Default false: a file may come from anyone
  readonly name?: string; // of the sheet
}

export interface CsvWriteOptions extends WriteOptions {
  readonly sheet?: number; // default: the active one
  readonly delimiter?: string;
  // As formats show them (the default; General then has all digits), or numbers without their format.
  readonly values?: 'shown' | 'full';
  readonly locale?: string;
  readonly mark?: boolean; // a byte order mark, by which Excel knows UTF-8. Default: if there is more than ASCII
  readonly lineEnd?: string;
  // Text that Excel would take for a formula (it begins with = + - or @) gets an apostrophe in front, for files whose cells come
  // from strangers and that others open: `=HYPERLINK(…)` tells a server what is in the cells beside it. It is not the default,
  // because every other program that reads the file finds the apostrophe in the text.
  readonly guarded?: boolean;
}

export function readCsv(data: Uint8Array | string, options: CsvReadOptions = {}, usual = ','): Workbook {
  const decoded =
    typeof data === 'string' ? data : options.encoding === undefined ? decodeFile(data).text : decode(data, options.encoding);
  const text = decoded.replace(/^\ufeff|\0/g, '');
  const said = /^sep=(.)\r?\n/i.exec(text), body = said ? text.slice(said[0].length) : text; // Excel's own way to say it
  const delimiter =
      options.delimiter ??
      said?.[1] ??
      findDelimiter(body, usual === ',' && separatorsOf(options.locale ?? 'en-US').decimal === ',' ? ';' : usual),
    grid = new GridBuilder(new Allowance('cells', options)),
    read = fieldReader(options);
  let row = 0, lost = 0;
  scanFields(body, delimiter, (fields) => {
    if (row >= MAX_ROWS) { lost++; return; }
    if (fields.length > MAX_COLUMNS) lost++;
    for (let column = 0; column < fields.length; column++)
      if (fields[column]) grid.cell(row, column, read(fields[column]!.replace(/\r\n?/g, '\n')));
    row++;
  });
  if (lost) options.onWarning?.({ message: `A sheet has no room for all of it: something of ${lost} lines is missing` });
  return createWorkbook({ sheets: [{ name: sheetName(options.name ?? 'Sheet1'), grid: grid.build() }] });
}

const INTEGER = /^-?(?:0|[1-9]\d{0,14})$/, DECIMAL = /^-?(?:0|[1-9]\d{0,14})?\.(\d+)$/;
// Numbers that people do not mean as such: a code with zeros in front, a card's number with more digits than are kept.
const CODE = /^[+-]?0\d|^[+-]?\d{16,}$/;

export function fieldReader({ types = 'typed', locale = 'en-US', formulas = false }: CsvReadOptions): (field: string) => Cell {
  const isPoint = parseInput('1.5', { locale }).value === 1.5;
  return (field) => {
    if (types === 'text') return { value: field };
    if (INTEGER.test(field)) return { value: Number(field) + 0 }; // no -0
    const decimals = isPoint ? DECIMAL.exec(field)?.[1] : undefined;
    if (decimals !== undefined && field.length < 17) return withDigits(Number(field) + 0, decimals, field);
    if (CODE.test(field) && !/[/:.,\s-]/.test(field.slice(1))) return { value: field };
    const exact = /^="((?:[^"]|"")*)"$/.exec(field)?.[1]; // what Excel is told so that a field stays text
    if (exact !== undefined) return { value: exact.replaceAll('""', '"') };
    const trimmed = field.trim(), first = trimmed[0];
    if (first === '=' || first === '@' || first === "'" || !first)
      return formulas && first === '=' && trimmed.length > 1 ? { formula: trimmed.slice(1) } : { value: field };
    const { value, number, formula } = parseInput(trimmed, { locale });
    if (
      formula !== undefined ||
      value === undefined ||
      typeof value === 'string' ||
      (types === 'numbers' && (typeof value !== 'number' || (number !== undefined && /[dmyhs]/i.test(number))))
    )
      return { value: field };
    return { value, ...(number && { format: internFormat({ number }) }) };
  };
}

// '1.50' is shown as such, if a format can do that.
function withDigits(value: number, decimals: string, field: string): Cell {
  if (!decimals.endsWith('0')) return { value };
  const number = `0.${'0'.repeat(decimals.length)}`;
  return formatValue(value, number).text === field ? { value, format: internFormat({ number }) } : { value };
}

export function writeCsv(
  workbook: Workbook,
  {
    sheet = workbook.activeSheet ?? 0,
    delimiter = ',',
    values = 'shown',
    locale = 'en-US',
    mark,
    lineEnd = '\r\n',
    guarded = false,
  }: CsvWriteOptions = {},
): string {
  const from = workbook.sheets[sheet],
    lines: string[] = [];
  if (!from) return '';
  const { date1904 = false } = workbook.calculation;
  let last = 0; // all lines have as many fields
  for (const [, column, { value }] of from.grid.cells()) if (value !== undefined && column > last) last = column;
  const { bottom = 0 } = from.grid.used ?? {},
    isFilled = bottom * last < MOST_FIELDS,
    rest = (column: number): string => (isFilled ? delimiter.repeat(last - column) : '');
  const { decimal } = separatorsOf(locale), alone = last === 0;
  const fieldOf = (value: CellValue, at: number, across: number): string => {
    if (typeof value === 'number') {
      const code = values === 'full' ? undefined : formatAt(workbook, from, at, across).number;
      if (code !== undefined && code !== 'General') return quoted(formatValue(value, code, { locale, date1904 }).text, delimiter, alone);
      if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
      const kept = values === 'full' ? value : Number(value.toPrecision(15));
      // More than 15 digits in a row would be read as the number of a card or an account, which is text.
      const text = Math.abs(kept) < 1e15 ? String(kept) : kept.toExponential();
      return quoted(text.replace('e', 'E').replace('.', decimal), delimiter, alone);
    }
    const text =
      typeof value === 'string'
        ? value
        : isRichText(value)
          ? plainText(value)
          : formatValue(value, formatAt(workbook, from, at, across).number, { locale, date1904 }).text;
    return quoted(guarded && FORMULA.test(text) ? `'${text}` : text, delimiter, alone);
  };
  let row = 0,
    column = 0,
    line = '';
  for (const [at, across, { value }] of from.grid.cells()) {
    if (value === undefined) continue;
    for (; row < at; row++, column = 0, line = '') lines.push(line + rest(column));
    if (across > column) line += across === column + 1 ? delimiter : delimiter.repeat(across - column);
    column = across;
    line += fieldOf(value, at, across);
  }
  lines.push(line + rest(column));
  // Even a formatted number or two fields joined by the delimiter can look like Excel's sep= directive.
  const first = lines[0]!;
  if (/^sep=.$/i.test(first)) {
    const end = first.indexOf(delimiter);
    lines[0] = end < 0 ? `"${first}"` : `"${first.slice(0, end)}"${first.slice(end)}`;
  }
  const text = joined([...lines, ''], lineEnd);
  // eslint-disable-next-line no-control-regex
  return ((mark ?? /[^\0-\x7f]/.test(text)) ? '\ufeff' : '') + text;
}

const MOST_FIELDS = 2 ** 25;                // two cells in opposite corners of a sheet have 17 billion between them
// Excel looks behind spaces and knows the wide signs of East Asia. A number is no formula, though it may begin like one.
const FORMULA = /^\s*[=@＝＠]|^\s*[+\-＋－](?![\d.,()\s+/-]*$)|^[\t\r]/;

const kind = (id: string, type: string, usual: string): Format<Workbook> => ({
  id, extensions: [id, ...(id === 'tsv' ? ['tab', 'txt'] : [])], type,
  read: (data, options) => readCsv(data, namedByFile<CsvReadOptions>(options), usual),
  write: (workbook, options) => new TextEncoder().encode(writeCsv(workbook, { delimiter: usual, ...options })),
});
export const csv = kind('csv', 'text/csv', ',');
export const tsv = kind('tsv', 'text/tab-separated-values', '\t');
