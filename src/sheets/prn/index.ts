// Text whose columns stand below each other, made even with spaces, as Excel and Lotus 1-2-3 "print" a sheet into a file (.prn).
// Where a column begins nobody says: it does behind every gap that goes through the lines.
import type { Format } from '../../core/document/document.ts';
import { Allowance } from '../../core/limits.ts';
import { decode, decodeFile } from '../../core/package/encoding.ts';
import { createWorkbook, namedByFile, sheetName } from '../create.ts';
import { fieldReader, readCsv, type CsvReadOptions } from '../csv/index.ts';
import { DELIMITERS, scanFields } from '../csv/fields.ts';
import { GridBuilder, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Workbook } from '../model.ts';

const WIDEST = 2 ** 15;                    // characters of a line that are looked at for columns: more than a cell can hold

// How many of so many lines may have something in a gap: titles above a table are longer than its columns, and so is some text in it.
const inWay = (lines: number): number => (lines < 4 ? 0 : Math.max(1, Math.floor(lines * 0.15)));
// A gap of one space may be chance in a few lines of words, and is if there is mostly nothing behind it.
const isCertain = (lines: number, across: number, most: number): boolean => lines >= 5 && (lines >= 7 || !across) && most >= lines / 2;

export type PrnReadOptions = Omit<CsvReadOptions, 'delimiter'>;

export function readPrn(data: Uint8Array | string, options: PrnReadOptions = {}): Workbook {
  const text = (typeof data === 'string' ? data : options.encoding === undefined ? decodeFile(data).text : decode(data, options.encoding)).replace(/^\ufeff|\0/g, '');
  // A form feed begins the next page of what was to be printed, and a DOS file may end with a sign for that
  const lines = text.replace(/\x1a\s*$/, '').split(/\r\n?|\n/).map((line) => line.replaceAll('\f', '').trimEnd());
  while (lines.length && !lines.at(-1)) lines.pop();
  const starts = columnsOf(lines), delimiter = delimiterOf(lines, starts.length);
  if (delimiter) return readCsv(text, { ...options, delimiter });

  const grid = new GridBuilder(new Allowance('cells', options)), read = fieldReader(options);
  lines.slice(0, MAX_ROWS).forEach((line, row) => {
    for (const { column, field } of fieldsOf(line, starts)) grid.cell(row, column, read(field));
  });
  if (lines.length > MAX_ROWS) options.onWarning?.({ message: `A sheet has no room for all of it: ${lines.length - MAX_ROWS} lines are missing` });
  starts.slice(0, -1).forEach((start, column) => grid.columns(column, 1, { width: Math.trunc((starts[column + 1]! - start + 5 / 7) * 256) / 256 }));
  return createWorkbook({ sheets: [{ name: sheetName(options.name ?? 'Sheet1'), grid: grid.build() }] });
}

// Where the columns begin.
function columnsOf(lines: readonly string[]): number[] {
  const width = Math.min(lines.reduce((most, line) => Math.max(most, line.length), 0), WIDEST);
  const filled = new Uint32Array(width + 1), ending = new Uint32Array(width + 1); // lines with something there, and that end there
  for (const line of lines) {
    ending[Math.min(line.length, width)]!++;
    for (let at = 0; at < line.length && at < width; at++) if (line.charCodeAt(at) !== 32) filled[at]!++;
  }
  const starts = [0];
  let reaching = lines.length - ending[0]!, gap = { length: 0, lines: 0, across: 0 }, start = -1, most = 0;
  // What was between two gaps is a column, if the gap before it is one.
  const close = (): void => {
    if (start > 0 && (gap.length > 1 || isCertain(gap.lines, gap.across, most)) && starts.length < MAX_COLUMNS) starts.push(start);
    start = -1;
    most = 0;
  };
  for (let at = 0, isFirst = true; at < width; reaching -= ending[++at]!) {
    const count = filled[at]!;
    if (count > inWay(reaching)) {
      if (start < 0) start = isFirst ? 0 : at;
      isFirst = false;
      most = Math.max(most, count);
      continue;
    }
    if (start >= 0) {
      close();
      gap = { length: 0, lines: reaching, across: 0 };
    }
    gap = { length: gap.length + 1, lines: Math.min(gap.lines, reaching), across: Math.max(gap.across, count) };
  }
  close();
  return starts;
}

// A line is cut where a column begins, if there is a space before it. What goes on across that is one text.
function* fieldsOf(line: string, starts: readonly number[]): Generator<{ column: number; field: string }> {
  for (let column = 0, next = 1; column < starts.length; column = next++) {
    while (next < starts.length && line.length > starts[next]! && line[starts[next]! - 1] !== ' ') next++;
    const field = line.slice(starts[column], starts[next]).trim();
    if (field) yield { column, field };
  }
}

// Some call a file .prn that has delimiters after all. Tabs say so; commas may also be in numbers, so they do only if there are no columns.
function delimiterOf(lines: readonly string[], columns: number): string | undefined {
  const sample = lines.slice(0, 100).filter(Boolean);
  if (!sample.length) return undefined;
  if (sample.filter((line) => line.includes('\t')).length > sample.length / 2) return '\t';
  if (columns > 1) return undefined;
  return DELIMITERS.find((delimiter) => {
    const counts: number[] = [];
    scanFields(sample.join('\n'), delimiter, (fields) => { counts.push(fields.length); });
    return counts[0]! > 1 && counts.every((count) => count === counts[0]);
  });
}

export const prn: Format<Workbook> = {
  id: 'prn',
  extensions: ['prn'],
  type: 'text/plain',
  read: (data, options) => readPrn(data, namedByFile<PrnReadOptions>(options)),
};
