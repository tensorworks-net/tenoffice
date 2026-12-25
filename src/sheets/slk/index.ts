// SYLK, the format of Multiplan that every spreadsheet since has read: lines of records, each a letter with fields behind
// semicolons ('C;Y2;X1;K"text"'). Formulas are in R1C1. It holds values, formulas, number formats and a little of looks.
import type { Format, ReadOptions } from '../../core/document/document.ts';
import { parseRgb, resolveColor, type Rgba } from '../../core/color.ts';
import { INDEXED_COLORS } from '../../core/color-names.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { decodeFile } from '../../core/package/encoding.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import { createWorkbook } from '../create.ts';
import { readCsv } from '../csv/index.ts';
import { formatAt, internFormat, mergeFormat, NORMAL, resolveFormat } from '../format.ts';
import { fromR1C1, toR1C1 } from '../formula/rewrite.ts';
import { GridBuilder, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Cell, CellFont, CellFormat, CellValue, DefinedName, ColumnInfo, ErrorCode, Sheet, Workbook } from '../model.ts';
import { cellName, rangeName } from '../refs.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
const TWIPS = 20;                          // to the point
const USUAL_WIDTH = 8;                     // digits that go into a column about which nothing is said
const BESIDE = 0.7109375;                  // of a digit: the room beside the text, which widths in the model include

// ---- reading ----

// A record's fields: a letter and what is behind it. A semicolon that belongs to the text is doubled.
function fieldsOf(line: string): [name: string, value: string][] {
  return line
    .replaceAll(';;', '\0')
    .split(';')
    .slice(1)
    .map((field) => [field[0] ?? '', decodeText(field.slice(1).replaceAll('\0', ';'))]);
}

// ESC and two characters stand for one that is not ASCII. ESC N and a letter with an accent, as in T.61.
const ACCENTS: Readonly<Record<string, string>> = {
  A: '\u0300', B: '\u0301', C: '\u0302', D: '\u0303', H: '\u0308', J: '\u030a', K: '\u0327',
};
const LETTERS: Readonly<Record<string, string>> = {
  'a': 'Æ',
  'c': 'ª',
  'i': 'Ø',
  'k': 'º',
  'q': 'æ',
  's': 'ð',
  'y': 'ø',
  '{': 'ß',
  'l': 'Þ',
  '|': 'þ',
  '!': '¡',
  '#': '£',
  '%': '¥',
  "'": '§',
  '+': '«',
  '0': '°',
  '1': '±',
  '2': '²',
  '3': '³',
  '5': 'µ',
  '6': '¶',
  '7': '·',
  ';': '»',
  '<': '¼',
  '=': '½',
  '>': '¾',
  '?': '¿',
};
const decodeText = (text: string): string =>
  !text.includes('\x1b')
    ? text
    : text
        .replace(/\x1bN([ABCDHJK])(.)/g, (_, accent: string, letter: string) =>
          (letter + entryOf(ACCENTS, accent)!).normalize('NFC'),
        )
        .replace(/\x1bN(.)/g, (_, letter: string) => entryOf(LETTERS, letter) ?? letter)
        .replace(/\x1b([ -/])([0-?])/g, (_, high: string, low: string) =>
          String.fromCharCode(((high.charCodeAt(0) & 15) << 4) | (low.charCodeAt(0) & 15)),
        );

const KINDS: Readonly<Record<string, (digits: number) => string | undefined>> = {
  'F': (digits) => fixed('0', digits),
  'E': (digits) => `${fixed('0', digits)}E+00`,
  '$': (digits) => `$#,##${fixed('0', digits)}`,
  '%': (digits) => `${fixed('0', digits)}%`,
};
const PLAIN: CellFormat = internFormat({});
const isGeneral = (code: string | undefined): boolean => code === undefined || /^general$/i.test(code);
const fixed = (whole: string, digits: number): string => (digits > 0 ? `${whole}.${'0'.repeat(digits)}` : whole);
const ALIGN: Readonly<Record<string, NonNullable<CellFormat['align']>['horizontal']>> = {
  C: 'center', L: 'left', R: 'right', X: 'fill',
};

export function readSlk(data: Uint8Array | string, options: ReadOptions = {}): Workbook {
  const text = typeof data === 'string' ? data : decodeFile(data).text;
  if (!/^\s*ID\b/.test(text)) return readCsv(text, { ...options, delimiter: '\t' }); // as Excel does with text that only has the name of one
  const cells = new Map<number, Mutable<Cell>>(),
    codes: string[] = [],
    fonts: CellFormat[] = [],
    names: DefinedName[] = [],
    grid = new GridBuilder();
  const ofRows = new Map<number, CellFormat>(),
    ofColumns = new Map<number, CellFormat>(); // for cells that say nothing of their own
  const widths: (readonly [at: number, count: number, info: ColumnInfo])[] = [],
    defaults: Mutable<NonNullable<Sheet['defaults']>> = {};
  let row = 0,
    column = 0,
    usual: CellFormat | undefined,
    date1904 = false,
    isProtected = false;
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
    let other: { row: number; column: number } | undefined,
      isShared = false;
    for (const [name, value] of fields) {
      if (name === 'K') {
        const read = readValue(value);
        if (read !== undefined) cell.value = read;
      } else if (name === 'E' || name === 'M') cell.formula = fromR1C1(value, { row, column });
      else if (name === 'S') isShared = true;
      else if (name === 'R' || name === 'C')
        other = { row, column, ...other, [name === 'R' ? 'row' : 'column']: Number(value) - 1 };
      if (name === 'M') cell.array = cellName(row, column);
    }
    if (cell.array && other) cell.array = rangeName({ top: row, left: column, bottom: other.row, right: other.column });
    const from = isShared && other ? cells.get(other.row * MAX_COLUMNS + other.column)?.formula : undefined;
    if (from !== undefined) cell.formula = fromR1C1(toR1C1(from, other!), { row, column });
  };

  const readFormat = (fields: readonly [string, string][]): void => {
    let format: CellFormat = {},
      number: string | undefined, forRow: number | undefined, forColumn: number | undefined,
      isPlaced = false,
      isUsual = false,
      height: number | undefined;
    for (const [name, value] of fields) {
      if (place(name, value)) isPlaced = true;
      else if (name === 'P') number = codes[Number(value)];
      else if (name === 'F' || name === 'D') {
        const [, kind = '', digits = '0', align = '', width] = /^(.?)(\d*)(.?)(\d*)/.exec(value) ?? [],
          code = entryOf(KINDS, kind)?.(Number(digits)),
          horizontal = entryOf(ALIGN, align);
        if (horizontal) format = { ...format, align: { horizontal } };
        if (name === 'F') number ??= code;
        else {
          usual = code === undefined ? format : { ...format, number: code };
          if (Number(width) > 0 && Number(width) !== USUAL_WIDTH) defaults.baseColumnWidth = Number(width);
          isUsual = true;
        }
      } else if (name === 'S') format = mergeFormat(format, readStyle(value, fonts));
      else if (name === 'M') height = Number(value) / TWIPS;
      else if (name === 'R') forRow = Number(value) - 1;
      else if (name === 'C') forColumn = Number(value) - 1;
      else if (name === 'W') {
        const [from = 1, to = 1, width = 0] = value.split(' ').map(Number);
        if (from >= 1 && to >= from)
          widths.push([from - 1, to - from + 1, width > 0 ? { width: width + BESIDE, custom: true } : { hidden: true }]);
      }
    }
    if (isUsual && height) defaults.rowHeight = height;
    if (!isGeneral(number)) format = { ...format, number: number! };
    const shared = Object.keys(format).length ? internFormat(format) : undefined;
    if (forRow !== undefined && forRow >= 0 && (shared || height !== undefined)) {
      grid.rows(forRow, 1, {
        ...(height ? { height, custom: true } : height === 0 && { hidden: true }),
        ...(shared && { format: shared }),
      });
      if (shared) ofRows.set(forRow, shared);
    } else if (forColumn !== undefined && forColumn >= 0 && shared) {
      ofColumns.set(forColumn, shared);
    } else if (isPlaced && (shared || fields.some(([name]) => name === 'F' || name === 'P')))
      cellAt(row, column).format = shared ?? PLAIN;
  };

  for (const line of text.split(/\r\n?|\n/)) {
    const record = /^[A-Z]+/.exec(line)?.[0],
      fields = record ? fieldsOf(line) : [];
    if (record === 'C') readCell(fields);
    else if (record === 'F') readFormat(fields);
    else if (record === 'P') {
      const [first] = fields;
      if (first?.[0] === 'P') codes.push(first[1]);
      else if (first?.[0] === 'F' || first?.[0] === 'E') fonts.push(readFont(fields));
    } else if (record === 'NN') {
      const name = fields.find(([letter]) => letter === 'N')?.[1],
        formula = fields.find(([letter]) => letter === 'E')?.[1];
      if (name && formula) names.push({ name, formula: fromR1C1(formula, { row: 0, column: 0 }) });
    } else if (record === 'O') {
      for (const [name, value] of fields) {
        if (name === 'V' && value === '4') date1904 = true;
        else if (name === 'P') isProtected = true;
      }
    } else if (record === 'E') break;
  }
  for (const [key, { format, ...cell }] of cells) {
    const at = Math.floor(key / MAX_COLUMNS),
      across = key % MAX_COLUMNS,
      own = format ?? ofRows.get(at) ?? ofColumns.get(across) ?? (cell.value === undefined ? undefined : usual);
    grid.cell(at, across, own && Object.keys(own).length ? { ...cell, format: internFormat(own) } : cell);
  }
  for (const [at, count, info] of widths) {
    if (![...ofColumns.keys()].some((column) => column >= at && column < at + count)) grid.columns(at, count, info);
    else
      for (let column = at; column < Math.min(at + count, MAX_COLUMNS); column++) {
        grid.columns(column, 1, { ...info, ...(ofColumns.has(column) && { format: ofColumns.get(column)! }) });
        ofColumns.delete(column);
      }
  }
  for (const [column, format] of ofColumns) grid.columns(column, 1, { format });
  const workbook = createWorkbook({
    sheets: [
      {
        name: 'Sheet1',
        grid: grid.build(),
        ...(Object.keys(defaults).length && { defaults }),
        ...(isProtected && { protection: { allowed: [] } }),
      },
    ],
  });
  // The first font of the list is that of cells that name none
  const normal = workbook.styles[NORMAL]!,
    { font: usualFont = {} } = normal.format,
    first = fonts[0]?.font;
  const isBlack = !first?.color || equal(first.color, { indexed: BLACK }),
    rest = equal(first?.font, usualFont.font) ? usualFont : {};
  const font = first && { ...rest, ...first, ...(isBlack && usualFont.color && { color: usualFont.color }) };
  return {
    ...workbook,
    ...(font && { styles: { ...workbook.styles, [NORMAL]: { ...normal, format: internFormat({ ...normal.format, font }) } } }),
    names,
    calculation: { ...(date1904 && { date1904 }) },
  };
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
  const own: CellFont = { ...Object.fromEntries(base), ...(has('D') && { bold: true }), ...(has('I') && { italic: true }) };
  return {
    ...(Object.keys(own).length && { font: own }),
    ...(Object.keys(borders).length && { borders }),
    ...(has('S') && { fill: { type: 'pattern', pattern: 'gray125' } }),
  };
}

// Colors are places in the palette, one further than files of Excel have them.
const COLOR_BASE = 1, BLACK = 8;

function readFont(fields: readonly [string, string][]): CellFormat {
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

// ---- writing ----

const encodeText = (text: string): string => text.replaceAll(';', ';;').replace(/\r\n?|\n/g, '\x1b :');

// The place in the usual palette, which is the only one the format has.
function nearestIndex(color: Rgba): number {
  const distances = INDEXED_COLORS.slice(BLACK, BLACK + 56).map((rgb) =>
    parseRgb(rgb).reduce((sum, part, i) => sum + (part - color[i]!) ** 2, 0),
  );
  return BLACK + distances.indexOf(Math.min(...distances));
}

// Formats are few and shared.
function memoized(describe: (format: CellFormat) => string): (format: CellFormat) => string {
  const known = new Map<CellFormat, string>();
  return (format) => {
    let text = known.get(format);
    if (text === undefined) known.set(format, (text = describe(format)));
    return text;
  };
}

// The active sheet, for there is room for one.
export function writeSlk(workbook: Workbook, index = workbook.activeSheet ?? 0): string {
  const sheet = workbook.sheets[index], codes = ['General'], cells: string[] = [];
  const numberIn = (list: string[], one: string): number => {
    const at = list.indexOf(one);
    return at < 0 ? list.push(one) - 1 : at;
  };
  const usual = workbook.styles[NORMAL]?.format.font ?? {},
    context = { theme: workbook.theme.colors, ...(workbook.palette && { palette: workbook.palette }) };
  const usualPlace = usual.color ? nearestIndex(resolveColor(usual.color, context)) : BLACK;
  const describe = ({ font = usual.font, size = usual.size ?? 10, bold, italic, underline, color }: CellFont): string => {
    const letters = [bold && 'B', italic && 'I', underline && underline !== 'none' && 'U'].filter(Boolean).join(''),
      place = color ? nearestIndex(resolveColor(color, context)) : usualPlace;
    return `${encodeText(font?.latin ?? '')};M${Math.round(size * TWIPS)}${letters && `;S${letters}`}${place > BLACK || usualPlace > BLACK ? `;L${place + COLOR_BASE}` : ''}`;
  };
  const fonts = [describe(usual)];
  const isOwn = (font: CellFont): boolean =>
    describe({ ...font, bold: false, italic: false }) !== describe({ ...usual, bold: false, italic: false });
  const look = memoized(({ number = 'General', font = {}, align, borders = {}, fill }: CellFormat): string => {
    const horizontal = Object.keys(ALIGN).find((letter) => entryOf(ALIGN, letter) === align?.horizontal) ?? 'G',
      own = isOwn(font) && describe(font),
      { top, bottom, left, right } = borders;
    const letters = [
      font.bold && 'D',
      font.italic && 'I',
      top && 'T',
      bottom && 'B',
      left && 'L',
      right && 'R',
      fill && fill.type === 'pattern' && fill.pattern === 'gray125' && 'S',
      own && `M${numberIn(fonts, own) + 1}`,
    ]
      .filter(Boolean)
      .join('');
    return `;P${numberIn(codes, number)};FG0${horizontal}${letters && `;S${letters}`}`;
  });
  const plain = look({}), rows = [...(sheet?.grid.rows() ?? [])], columns = [...(sheet?.grid.columns() ?? [])];
  let last = -1;
  for (const [row, column, cell] of sheet?.grid.cells() ?? []) {
    const place = `${row === last ? '' : `;Y${row + 1}`};X${column + 1}`,
      own = look(formatAt(workbook, sheet!, row, column)),
      around = sheet!.grid.row(row)?.format ?? sheet!.grid.column(column)?.format;
    last = row;
    if (own !== (around ? look(resolveFormat(workbook, around)) : plain)) cells.push(`F${own}${place}`);
    const { value, formula, array } = cell, text = isRichText(value) ? plainText(value) : value;
    const shown =
      text === undefined
        ? ''
        : typeof text === 'string'
          ? `;K"${encodeText(text)}"`
          : `;K${typeof text === 'object' ? text.error : typeof text === 'boolean' ? String(text).toUpperCase() : text}`;
    const source =
      formula === undefined ? '' : `;${array === undefined ? 'E' : 'M'}${encodeText(toR1C1(formula, { row, column }))}`;
    if (shown || source) cells.push(`C${place}${shown}${source}`);
  }
  // The format has no way to say something of many rows or columns at once, but for widths
  const each = (at: number, count: number, record: (number: number) => string): string[] =>
    Array.from({ length: Math.min(count, 10_000) }, (_, i) => record(at + i + 1));
  const heights = rows.flatMap(([at, count, { height, hidden, format }]) =>
    height === undefined && !hidden && !format
      ? []
      : each(
          at, count,
          (row) =>
            `F${format ? look(resolveFormat(workbook, format)) : ''}${hidden ? ';M0' : height === undefined ? '' : `;M${Math.round(height * TWIPS)}`};R${row}`,
        ),
  );
  const widths = columns.flatMap(([at, count, { width, hidden, format }]) => [
    ...(width === undefined && !hidden
      ? []
      : [`F;W${at + 1} ${at + count} ${hidden ? 0 : Math.max(1, Math.round(width! - BESIDE))}`]),
    ...(format ? each(at, count, (column) => `F${look(resolveFormat(workbook, format))};C${column}`) : []),
  ]);
  const { baseColumnWidth, rowHeight } = sheet?.defaults ?? {};
  const usually =
    baseColumnWidth || rowHeight
      ? [`F;P0;DG0G${baseColumnWidth ?? USUAL_WIDTH}${rowHeight ? `;M${Math.round(rowHeight * TWIPS)}` : ''}`]
      : [];
  const used = sheet?.grid.used,
    names = workbook.names
      .filter((name) => !name.hidden && !name.name.startsWith('_xlnm.'))
      .map(({ name, formula }) => `NN;N${encodeText(name)};E${encodeText(toR1C1(formula, { row: 0, column: 0 }))}`);
  return [
    'ID;PWXL;N;E',
    ...codes.map((code) => `P;P${encodeText(code)}`),
    ...fonts.map((font, i) => `P;${i ? 'E' : 'F'}${font}`),
    ...usually,
    ...(used ? [`B;Y${used.bottom + 1};X${used.right + 1};D0 0 ${used.bottom} ${used.right}`] : []),
    `O;V${workbook.calculation.date1904 ? 4 : 0}`,
    ...widths,
    ...heights,
    ...names,
    ...cells,
    'E', '',
  ].join('\r\n');
}

export const slk: Format<Workbook> = {
  id: 'slk',
  extensions: ['slk', 'sylk'],
  type: 'text/spreadsheet',
  read: (data, options) => readSlk(data, options),
  write: (workbook) => new TextEncoder().encode(writeSlk(workbook)),
};
