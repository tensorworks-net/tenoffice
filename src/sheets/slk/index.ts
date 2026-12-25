// SYLK, the format of Multiplan that every spreadsheet since has read: lines of records, each a letter with fields behind
// semicolons ('C;Y2;X1;K"text"'). Formulas are in R1C1. It holds values, formulas, number formats and a little of looks.
import type { Format, ReadOptions } from '../../core/document/document.ts';
import { DocumentError } from '../../core/error.ts';
import { decodeFile } from '../../core/package/encoding.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import { createWorkbook } from '../create.ts';
import { formatAt, internFormat, mergeFormat } from '../format.ts';
import { fromR1C1, toR1C1 } from '../formula/rewrite.ts';
import { GridBuilder, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Cell, CellFormat, CellValue, DefinedName, ErrorCode, Workbook } from '../model.ts';
import { cellName, rangeName } from '../refs.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
const TWIPS = 20;                          // to the point

// ---- reading ----

// A record's fields: a letter and what is behind it. A semicolon that belongs to the text is doubled.
function fieldsOf(line: string): [name: string, value: string][] {
  return line.replaceAll(';;', '\0').split(';').slice(1).map((field) => [field[0] ?? '', decodeText(field.slice(1).replaceAll('\0', ';'))]);
}

// ESC and two characters stand for one that is not ASCII. ESC N and a letter with an accent, as in T.61.
const ACCENTS: Readonly<Record<string, string>> = { A: '\u0300', B: '\u0301', C: '\u0302', D: '\u0303', H: '\u0308', J: '\u030a', K: '\u0327' };
const LETTERS: Readonly<Record<string, string>> = { a: 'Æ', c: 'ª', i: 'Ø', k: 'º', q: 'æ', s: 'ð', y: 'ø', '{': 'ß', l: 'Þ', '|': 'þ', '!': '¡', '#': '£', '%': '¥', "'": '§', '+': '«', '0': '°', '1': '±', '2': '²', '3': '³', '5': 'µ', '6': '¶', '7': '·', ';': '»', '<': '¼', '=': '½', '>': '¾', '?': '¿' };
const decodeText = (text: string): string => (!text.includes('\x1b') ? text : text
  .replace(/\x1bN([ABCDHJK])(.)/g, (_, accent: string, letter: string) => (letter + ACCENTS[accent]!).normalize('NFC'))
  .replace(/\x1bN(.)/g, (_, letter: string) => LETTERS[letter] ?? letter)
  .replace(/\x1b([ -/])([0-?])/g, (_, high: string, low: string) => String.fromCharCode(((high.charCodeAt(0) & 15) << 4) | (low.charCodeAt(0) & 15))));

const KINDS: Readonly<Record<string, (digits: number) => string | undefined>> = {
  F: (digits) => fixed('0', digits), E: (digits) => `${fixed('0', digits)}E+00`, $: (digits) => `$#,##${fixed('0', digits)}`, '%': (digits) => `${fixed('0', digits)}%`,
};
const isGeneral = (code: string | undefined): boolean => code === undefined || /^general$/i.test(code);
const fixed = (whole: string, digits: number): string => (digits > 0 ? `${whole}.${'0'.repeat(digits)}` : whole);
const ALIGN: Readonly<Record<string, NonNullable<CellFormat['align']>['horizontal']>> = { C: 'center', L: 'left', R: 'right', X: 'fill' };

export function readSlk(data: Uint8Array | string, options: ReadOptions = {}): Workbook {
  const text = typeof data === 'string' ? data : decodeFile(data).text;
  if (!/^\s*(?:ID|[A-Z]{1,2};)/.test(text)) throw new DocumentError('damaged', 'This is not a SYLK file');
  const cells = new Map<number, Mutable<Cell>>(), codes: string[] = [], fonts: CellFormat[] = [], names: DefinedName[] = [], grid = new GridBuilder();
  let row = 0, column = 0, usual: CellFormat | undefined, date1904 = false, isProtected = false;
  const cellAt = (at: number, across: number): Mutable<Cell> => {
    const key = at * MAX_COLUMNS + across;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = {}));
    return cell;
  };
  const place = (name: string, value: string): boolean => {
    const number = Math.floor(Number(value)) - 1;
    if (name === 'Y' && number >= 0 && number < MAX_ROWS) row = number;
    else if (name === 'X' && number >= 0 && number < MAX_COLUMNS) column = number;
    return name === 'X' || name === 'Y';
  };

  const readCell = (fields: readonly [string, string][]): void => {
    for (const [name, value] of fields) place(name, value);
    const cell = cellAt(row, column);
    let other: { row: number; column: number } | undefined, isShared = false;
    for (const [name, value] of fields) {
      if (name === 'K') { const read = readValue(value); if (read !== undefined) cell.value = read; }
      else if (name === 'E' || name === 'M') cell.formula = fromR1C1(value, { row, column });
      else if (name === 'S') isShared = true;
      else if (name === 'R' || name === 'C') other = { row, column, ...other, [name === 'R' ? 'row' : 'column']: Number(value) - 1 };
      if (name === 'M') cell.array = cellName(row, column);
    }
    if (cell.array && other) cell.array = rangeName({ top: row, left: column, bottom: other.row, right: other.column });
    const from = isShared && other ? cells.get(other.row * MAX_COLUMNS + other.column)?.formula : undefined;
    if (from !== undefined) cell.formula = fromR1C1(toR1C1(from, other!), { row, column });
  };

  const readFormat = (fields: readonly [string, string][]): void => {
    let format: CellFormat = {}, number: string | undefined, forRow: number | undefined, forColumn: number | undefined, isPlaced = false, height: number | undefined;
    for (const [name, value] of fields) {
      if (place(name, value)) isPlaced = true;
      else if (name === 'P') number = codes[Number(value)];
      else if (name === 'F' || name === 'D') {
        const [, kind = '', digits = '0', align = ''] = /^(.?)(\d*)(.?)/.exec(value) ?? [], code = KINDS[kind]?.(Number(digits)), horizontal = ALIGN[align];
        if (horizontal) format = { ...format, align: { horizontal } };
        if (name === 'F') number ??= code;
        else usual = code === undefined ? format : { ...format, number: code };
      } else if (name === 'S') format = mergeFormat(format, readStyle(value, fonts));
      else if (name === 'M') height = Number(value) / TWIPS;
      else if (name === 'R') forRow = Number(value) - 1;
      else if (name === 'C') forColumn = Number(value) - 1;
      else if (name === 'W') {
        const [from = 1, to = 1, width = 0] = value.split(' ').map(Number);
        if (from >= 1 && to >= from) grid.columns(from - 1, to - from + 1, width > 0 ? { width, custom: true } : { hidden: true });
      }
    }
    if (!isGeneral(number)) format = { ...format, number: number! };
    const shared = Object.keys(format).length ? internFormat(format) : undefined;
    if (forRow !== undefined && forRow >= 0 && (shared || height !== undefined)) grid.rows(forRow, 1, { ...(height ? { height, custom: true } : height === 0 && { hidden: true }), ...(shared && { format: shared }) });
    else if (forColumn !== undefined && forColumn >= 0 && shared) grid.columns(forColumn, 1, { format: shared });
    else if (isPlaced && shared) cellAt(row, column).format = shared;
  };

  for (const line of text.split(/\r\n?|\n/)) {
    const record = /^[A-Z]+/.exec(line)?.[0], fields = record ? fieldsOf(line) : [];
    if (record === 'C') readCell(fields);
    else if (record === 'F') readFormat(fields);
    else if (record === 'P') {
      const [first] = fields;
      if (first?.[0] === 'P') codes.push(first[1]);
      else if (first?.[0] === 'F' || first?.[0] === 'E') fonts.push(readFont(fields));
    } else if (record === 'NN') {
      const name = fields.find(([letter]) => letter === 'N')?.[1], formula = fields.find(([letter]) => letter === 'E')?.[1];
      if (name && formula) names.push({ name, formula: fromR1C1(formula, { row: 0, column: 0 }) });
    } else if (record === 'O') {
      for (const [name, value] of fields) {
        if (name === 'V' && value === '4') date1904 = true;
        else if (name === 'P') isProtected = true;
      }
    } else if (record === 'E') break;
  }
  for (const [key, cell] of cells) grid.cell(Math.floor(key / MAX_COLUMNS), key % MAX_COLUMNS, usual && !cell.format && cell.value !== undefined && Object.keys(usual).length ? { ...cell, format: internFormat(usual) } : cell);
  const workbook = createWorkbook({ sheets: [{ name: 'Sheet1', grid: grid.build(), ...(isProtected && { protection: { allowed: [] } }) }] });
  return { ...workbook, names, calculation: { ...(date1904 && { date1904 }) } };
}

function readValue(text: string): CellValue | undefined {
  if (text[0] === '"') return text.slice(1, text.endsWith('"') && text.length > 1 ? -1 : undefined).replaceAll('\x1b :', '\n');
  if (/^(?:TRUE|FALSE)$/i.test(text)) return text.toUpperCase() === 'TRUE';
  if (text[0] === '#') return { error: text as ErrorCode };
  const number = Number(text);
  return text.trim() === '' ? undefined : number === number ? number : text;
}

// Letters for lines around the cell, bold and italic; M and a number for a font of the list.
function readStyle(value: string, fonts: readonly CellFormat[]): CellFormat {
  const font = /M(\d+)/.exec(value)?.[1], letters = value.replace(/M\d+/, ''), has = (letter: string): boolean => letters.includes(letter);
  const base = (font && fonts[Number(font) - 1]) || {}, line = { style: 'thin' } as const;
  const borders = { ...(has('T') && { top: line }), ...(has('B') && { bottom: line }), ...(has('L') && { left: line }), ...(has('R') && { right: line }) };
  const own = { ...base.font, ...(has('D') && { bold: true }), ...(has('I') && { italic: true }) };
  return { ...(Object.keys(own).length && { font: own }), ...(Object.keys(borders).length && { borders }), ...(has('S') && { fill: { type: 'pattern', pattern: 'gray125' } }) };
}

function readFont(fields: readonly [string, string][]): CellFormat {
  const value = (letter: string): string | undefined => fields.find(([name]) => name === letter)?.[1], name = fields[0]![1], size = Number(value('M')) / TWIPS, style = value('S') ?? '';
  return { font: { ...(name && { font: { latin: name } }), ...(size > 0 && { size }), ...(style.includes('B') && { bold: true }), ...(style.includes('I') && { italic: true }), ...(style.includes('U') && { underline: 'single' as const }) } };
}

// ---- writing ----

const encodeText = (text: string): string => text.replaceAll(';', ';;').replace(/\r\n?|\n/g, '\x1b :');

// The active sheet, for there is room for one.
export function writeSlk(workbook: Workbook, index = workbook.activeSheet ?? 0): string {
  const sheet = workbook.sheets[index], codes = ['General'], cells: string[] = [];
  const codeOf = (code: string): number => { const at = codes.indexOf(code); return at < 0 ? codes.push(code) - 1 : at; };
  let last = -1;
  for (const [row, column, cell] of sheet?.grid.cells() ?? []) {
    const { number = 'General', font, align } = formatAt(workbook, sheet!, row, column), place = `${row === last ? '' : `;Y${row + 1}`};X${column + 1}`;
    last = row;
    const horizontal = Object.keys(ALIGN).find((letter) => ALIGN[letter] === align?.horizontal) ?? 'G', style = (font?.bold ? 'D' : '') + (font?.italic ? 'I' : '');
    if (number !== 'General' || horizontal !== 'G' || style) cells.push(`F;P${codeOf(number)};FG0${horizontal}${style && `;S${style}`}${place}`);
    const { value, formula, array } = cell, text = isRichText(value) ? plainText(value) : value;
    const shown = text === undefined ? '' : typeof text === 'string' ? `;K"${encodeText(text)}"` : `;K${typeof text === 'object' ? text.error : typeof text === 'boolean' ? String(text).toUpperCase() : text}`;
    const source = formula === undefined ? '' : `;${array === undefined ? 'E' : 'M'}${encodeText(toR1C1(formula, { row, column }))}`;
    if (shown || source) cells.push(`C${place}${shown}${source}`);
  }
  const heights = [...(sheet?.grid.rows() ?? [])].flatMap(([at, count, { height, hidden }]) => (height === undefined && !hidden ? [] : Array.from({ length: Math.min(count, 10_000) }, (_, i) => `F;M${hidden ? 0 : Math.round(height! * TWIPS)};R${at + i + 1}`)));
  const widths = [...(sheet?.grid.columns() ?? [])].flatMap(([at, count, { width, hidden }]) => (width === undefined && !hidden ? [] : [`F;W${at + 1} ${at + count} ${hidden ? 0 : Math.round(width!)}`]));
  const used = sheet?.grid.used, names = workbook.names.filter((name) => !name.hidden && !name.name.startsWith('_xlnm.')).map(({ name, formula }) => `NN;N${encodeText(name)};E${encodeText(toR1C1(formula, { row: 0, column: 0 }))}`);
  return ['ID;PWXL;N;E', ...codes.map((code) => `P;P${encodeText(code)}`), ...(used ? [`B;Y${used.bottom + 1};X${used.right + 1};D0 0 ${used.bottom} ${used.right}`] : []),
    `O;V${workbook.calculation.date1904 ? 4 : 0}`, ...widths, ...heights, ...names, ...cells, 'E', ''].join('\r\n');
}

export const slk: Format<Workbook> = {
  id: 'slk', extensions: ['slk', 'sylk'], type: 'text/spreadsheet', read: (data, options) => readSlk(data, options), write: (workbook) => new TextEncoder().encode(writeSlk(workbook)),
};
