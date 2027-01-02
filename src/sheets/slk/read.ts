// Reads SYLK, a line after the other. Where a record names no row or column, that of the last one counts.
import type { OpenOptions } from '../../core/document/files.ts';
import { Allowance } from '../../core/limits.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { decodeFile } from '../../core/package/encoding.ts';
import { createWorkbook, namedByFile, sheetName } from '../create.ts';
import { readCsv } from '../csv/index.ts';
import { internFormat, mergeFormat, NORMAL } from '../format.ts';
import { fromR1C1, toR1C1 } from '../formula/rewrite.ts';
import { GridBuilder, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Cell, CellFont, CellFormat, CellValue, ColumnInfo, DefinedName, ErrorCode, RowInfo, Sheet, Workbook } from '../model.ts';
import { cellName, rangeName } from '../refs.ts';
import { ALIGN, BESIDE, BLACK, COLOR_BASE, TWIPS, USUAL_WIDTH } from './common.ts';
import { decodeText } from './text.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Fields = readonly (readonly [letter: string, value: string])[];

export function readSlk(data: Uint8Array | string, options: OpenOptions = {}): Workbook {
  const text = typeof data === 'string' ? data : decodeFile(data).text;
  const { name } = namedByFile(options);
  // Excel opens a tab-delimited table here too. Its first column can be called ID.
  if (!/^\s*ID *(?=;|[\r\n]|$)/.test(text)) return readCsv(text, { ...options, name, delimiter: '\t' });
  const reader = new Reader(new Allowance('cells', options));
  for (const line of text.split(/\r\n?|\n/)) {
    const record = /^[A-Z]+/.exec(line)?.[0];
    if (record === 'E') break;
    if (record) reader.record(record, fieldsOf(line));
  }
  return reader.workbook(name);
}

// A record's fields: a letter and what is behind it.
const fieldsOf = (line: string): Fields =>
  line
    .replaceAll(';;', '\0')
    .split(';')
    .slice(1)
    .map((field) => [field[0] ?? '', decodeText(field.slice(1).replaceAll('\0', ';'))]);

const fixed = (whole: string, digits: number): string => (digits > 0 ? `${whole}.${'0'.repeat(digits)}` : whole);
const KINDS: Readonly<Record<string, (digits: number) => string | undefined>> = {
  'F': (digits) => fixed('0', digits),
  'E': (digits) => `${fixed('0', digits)}E+00`,
  '$': (digits) => `$#,##${fixed('0', digits)}`,
  '%': (digits) => `${fixed('0', digits)}%`,
};
const PLAIN: CellFormat = internFormat({});
const isGeneral = (code: string | undefined): boolean => code === undefined || /^general$/i.test(code);

class Reader {
  readonly #grid: GridBuilder;
  readonly #cells = new Map<number, Mutable<Cell>>();
  readonly #ofRows = new Map<number, RowInfo>(); // with formats for cells that say nothing of their own, as those of columns
  readonly #ofColumns = new Map<number, CellFormat>();
  readonly #widths: (readonly [at: number, count: number, info: ColumnInfo])[] = [];
  readonly #defaults: Mutable<NonNullable<Sheet['defaults']>> = {};
  readonly #codes: string[] = [];
  readonly #fonts: CellFormat[] = [];
  readonly #names: DefinedName[] = [];
  #row = 0;
  #column = 0;
  #usual: CellFormat | undefined;
  #date1904 = false;
  #isProtected = false;

  constructor(room: Allowance) { this.#grid = new GridBuilder(room); }

  record(name: string, fields: Fields): void {
    const [first] = fields, field = (letter: string): string | undefined => fields.find(([one]) => one === letter)?.[1];
    if (name === 'C') this.#readCell(fields);
    else if (name === 'F') this.#readFormat(fields);
    else if (name === 'P' && first?.[0] === 'P') this.#codes.push(first[1]);
    else if (name === 'P' && (first?.[0] === 'F' || first?.[0] === 'E')) this.#fonts.push(readFont(fields));
    else if (name === 'NN') {
      const own = field('N'), formula = field('E');
      if (own && formula) this.#names.push({ name: own, formula: fromR1C1(formula, { row: 0, column: 0 }) });
    } else if (name === 'O') {
      if (fields.some(([letter, value]) => letter === 'V' && value === '4')) this.#date1904 = true;
      if (field('P') !== undefined) this.#isProtected = true;
    }
  }

  #cellAt(row: number, column: number): Mutable<Cell> {
    const key = row * MAX_COLUMNS + column;
    let cell = this.#cells.get(key);
    if (!cell) this.#cells.set(key, (cell = {}));
    return cell;
  }

  #place(letter: string, value: string): boolean {
    const number = Math.floor(Number(value)) - 1;
    if (letter === 'Y' && number >= 0 && number < MAX_ROWS) this.#row = number;
    else if (letter === 'X' && number >= 0 && number < MAX_COLUMNS) this.#column = number;
    return letter === 'X' || letter === 'Y';
  }

  #readCell(fields: Fields): void {
    for (const [letter, value] of fields) this.#place(letter, value);
    const place = { row: this.#row, column: this.#column }, cell = this.#cellAt(place.row, place.column);
    let other: { row: number; column: number } | undefined, // where an array ends, or whose formula this has too
      isShared = false;
    for (const [letter, value] of fields) {
      if (letter === 'K') {
        const read = readValue(value);
        if (read !== undefined) cell.value = read;
      } else if (letter === 'E' || letter === 'M') cell.formula = fromR1C1(value, place);
      else if (letter === 'S') isShared = true;
      else if (letter === 'R') other = { ...place, ...other, row: Number(value) - 1 };
      else if (letter === 'C') other = { ...place, ...other, column: Number(value) - 1 };
      if (letter === 'M') cell.array = cellName(place.row, place.column);
    }
    if (!other) return;
    if (cell.array) cell.array = rangeName({ top: place.row, left: place.column, bottom: other.row, right: other.column });
    const from = isShared ? this.#cells.get(other.row * MAX_COLUMNS + other.column)?.formula : undefined;
    if (from !== undefined) cell.formula = fromR1C1(toR1C1(from, other), place);
  }

  // Of a cell, a row, a column, or of all that say nothing.
  #readFormat(fields: Fields): void {
    let format: CellFormat = {}, number: string | undefined, height: number | undefined;
    let forRow = -1, forColumn = -1, isPlaced = false, isUsual = false;
    for (const [letter, value] of fields) {
      if (this.#place(letter, value)) isPlaced = true;
      else if (letter === 'P') number = this.#codes[Number(value)];
      else if (letter === 'F' || letter === 'D') {
        const [, kind = '', digits = '0', align = '', width] = /^(.?)(\d*)(.?)(\d*)/.exec(value) ?? [],
          code = entryOf(KINDS, kind)?.(Number(digits)),
          horizontal = entryOf(ALIGN, align);
        if (horizontal) format = { ...format, align: { horizontal } };
        if (letter === 'F') number ??= code;
        else {
          this.#usual = code === undefined ? format : { ...format, number: code };
          if (Number(width) > 0 && Number(width) !== USUAL_WIDTH) this.#defaults.baseColumnWidth = Number(width);
          isUsual = true;
        }
      } else if (letter === 'S') format = mergeFormat(format, readStyle(value, this.#fonts));
      else if (letter === 'M') height = Number(value) / TWIPS;
      else if (letter === 'R') forRow = Number(value) - 1;
      else if (letter === 'C') forColumn = Number(value) - 1;
      else if (letter === 'W') {
        const [from = 1, to = 1, width = 0] = value.split(' ').map(Number);
        if (from >= 1 && to >= from)
          this.#widths.push([from - 1, to - from + 1, width > 0 ? { width: width + BESIDE, custom: true } : { hidden: true }]);
      }
    }
    if (isUsual && height) this.#defaults.rowHeight = height;
    if (!isGeneral(number)) format = { ...format, number: number! };
    const shared = Object.keys(format).length ? internFormat(format) : undefined;
    const isSaid = shared !== undefined || fields.some(([letter]) => letter === 'F' || letter === 'P');
    if (forRow >= 0 && (isSaid || height !== undefined)) {
      this.#ofRows.set(forRow, {
        ...this.#ofRows.get(forRow),
        ...(height ? { height, custom: true } : height === 0 && { hidden: true }),
        ...(isSaid && { format: shared ?? PLAIN }),
      });
    } else if (forColumn >= 0 && shared) {
      this.#ofColumns.set(forColumn, shared);
    } else if (isPlaced && isSaid)
      this.#cellAt(this.#row, this.#column).format = shared ?? PLAIN;
  }

  workbook(name = 'Sheet1'): Workbook {
    const grid = this.#grid, ofColumns = new Map(this.#ofColumns);
    for (const [row, { format, ...size }] of [...this.#ofRows].sort(([a], [b]) => a - b)) {
      const isWorthSaying = format && (format !== PLAIN || ofColumns.size); // a plain row, in columns that are not
      if (isWorthSaying || Object.keys(size).length) grid.rows(row, 1, { ...size, ...(isWorthSaying && { format }) });
    }
    for (const [key, { format, ...cell }] of this.#cells) {
      const row = Math.floor(key / MAX_COLUMNS), column = key % MAX_COLUMNS,
        around = this.#ofRows.get(row)?.format ?? ofColumns.get(column),
        own = format ?? around ?? (cell.value === undefined ? undefined : this.#usual);
      grid.cell(row, column, own && Object.keys(own).length ? { ...cell, format: internFormat(own) } : cell);
    }
    for (const [at, count, info] of this.#widths) {
      if (![...ofColumns.keys()].some((column) => column >= at && column < at + count)) grid.columns(at, count, info);
      else
        for (let column = at; column < Math.min(at + count, MAX_COLUMNS); column++) {
          const format = ofColumns.get(column);
          grid.columns(column, 1, { ...info, ...(format && { format }) });
          ofColumns.delete(column);
        }
    }
    for (const [column, format] of ofColumns) grid.columns(column, 1, { format });
    const workbook = createWorkbook({
      sheets: [
        {
          name: sheetName(name),
          grid: grid.build(),
          ...(Object.keys(this.#defaults).length && { defaults: this.#defaults }),
          ...(this.#isProtected && { protection: { allowed: [] } }),
        },
      ],
    });
    return {
      ...this.#withFont(workbook),
      names: this.#names,
      calculation: { ...(this.#date1904 && { date1904: true }) },
    };
  }

  // The first font of the list is that of cells that name none.
  #withFont(workbook: Workbook): Workbook {
    const first = this.#fonts[0]?.font, normal = workbook.styles[NORMAL]!, { font: usual = {} } = normal.format;
    if (!first) return workbook;
    const isBlack = !first.color || equal(first.color, { indexed: BLACK });
    const font = {
      ...(equal(first.font, usual.font) && usual),
      ...first,
      ...(isBlack && usual.color && { color: usual.color }),
    };
    const format = internFormat({ ...normal.format, font });
    return { ...workbook, styles: { ...workbook.styles, [NORMAL]: { ...normal, format } } };
  }
}

function readValue(text: string): CellValue | undefined {
  if (text[0] === '"') return text.slice(1, text.endsWith('"') && text.length > 1 ? -1 : undefined);
  if (/^(?:TRUE|FALSE)$/i.test(text)) return text.toUpperCase() === 'TRUE';
  if (text[0] === '#') return { error: text as ErrorCode };
  const number = Number(text);
  return text.trim() === '' ? undefined : number === number ? number : text;
}

// Letters for lines around the cell, bold and italic; M and a number for a font of the list.
function readStyle(value: string, fonts: readonly CellFormat[]): CellFormat {
  const font = /M(\d+)/.exec(value)?.[1],
    letters = value.replace(/M\d+/, ''),
    has = (letter: string): boolean => letters.includes(letter);
  const usual: CellFont = { color: { indexed: BLACK }, ...fonts[0]?.font },
    base = Object.entries(fonts[Number(font) - 1]?.font ?? {}).filter(
      ([name, value]) => !equal(value, usual[name as keyof CellFont]),
    );
  const line = { style: 'thin' } as const;
  const borders = {
    ...(has('T') && { top: line }),
    ...(has('B') && { bottom: line }),
    ...(has('L') && { left: line }),
    ...(has('R') && { right: line }),
  };
  // A font of the list is all there is to say: what the usual font has beside is not in it
  const isNamed = fonts[Number(font) - 1] !== undefined, named = fonts[Number(font) - 1]?.font;
  const without: CellFont = {
    ...(isNamed && usual.bold && !named?.bold && { bold: false }),
    ...(isNamed && usual.italic && !named?.italic && { italic: false }),
    ...(isNamed && usual.underline && !named?.underline && { underline: 'none' as const }),
  };
  const own: CellFont = { ...Object.fromEntries(base), ...without, ...(has('D') && { bold: true }), ...(has('I') && { italic: true }) };
  return {
    ...(Object.keys(own).length && { font: own }),
    ...(Object.keys(borders).length && { borders }),
    ...(has('S') && { fill: { type: 'pattern', pattern: 'gray125' } }),
  };
}

function readFont(fields: Fields): CellFormat {
  const value = (letter: string): string | undefined => fields.find(([name]) => name === letter)?.[1],
    name = fields[0]![1],
    style = value('S') ?? '';
  const size = Number(value('M')) / TWIPS, color = Number(value('L')) - COLOR_BASE;
  return {
    font: {
      ...(name && { font: { latin: name } }),
      ...(size > 0 && { size }),
      ...(style.includes('B') && { bold: true }),
      ...(style.includes('I') && { italic: true }),
      ...(style.includes('U') && { underline: 'single' as const }),
      ...(color >= BLACK && color < BLACK + 56 && { color: { indexed: color } }),
    },
  };
}
