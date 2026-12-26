// The chart that an embedded object shows, from the file of the program that made it: Microsoft Graph, whose charts came
// with a sheet of data of their own, or Excel, where a sheet of the workbook is one.
import type { Chart, ChartData, DataValue } from '../../chart/model.ts';
import { INDEXED_COLORS } from '../../color-names.ts';
import type { Color } from '../../color.ts';
import type { ColorMap, Theme } from '../../drawing/theme.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { isCfb, readCfb, readStream } from '../../package/cfb.ts';
import { recordAt } from '../records.ts';
import { ArtPictures } from '../art/index.ts';
import { ArtRecords } from '../biff/art.ts';
import { Reader } from '../biff/bytes.ts';
import { CHART, isBof, RECORD, Records } from '../biff/records.ts';
import { inCodePage, UNICODE, type Biff, type TextFormat } from '../biff/text.ts';
import { readThemeRecord, THEME_OF_2007 } from '../biff/theme.ts';
import { ChartReader, type ChartNeeds, type SizedChart } from './read.ts';
import { savedByNewer } from './newer.ts';
import { readChartShapes } from './shapes.ts';
import { C } from './records.ts';
import { NAME, VALUES } from './series.ts';

export interface Around {
  readonly media?: ArtPictures;            // where those of the chart go
  readonly text?: Color;                   // what is automatic has the colors of the document
  readonly background?: Color;
  readonly follows?: boolean;              // Graph's colors for the scheme of a presentation are the document's
  readonly sharesTheme?: boolean;          // a workbook that says nothing of a theme has the document's, and not that of Excel 2007
}

// Where Graph has the colors of the scheme: those that areas take first. (So in 62 of 71 graphs of presentations; in the others
// the scheme was changed later, and PowerPoint shows them in the new one.)
const SCHEME: Readonly<Record<number, Color>> = {
  24: { theme: 'accent1' }, 25: { theme: 'accent2' }, 26: { theme: 'hlink' }, 27: { theme: 'folHlink' }, 28: { theme: 'bg2' }, 29: { theme: 'tx2' },
};

// With the size it was made in: shown in another one, its text and all is smaller or larger, as in a picture.
export function readChartObject(file: Uint8Array, around: Around = {}): SizedChart | undefined {
  if (!isCfb(file)) return undefined;
  const storage = readCfb(file), stream = readStream(storage, 'Workbook') ?? readStream(storage, 'Book');
  if (!stream) return undefined;
  const records = new Records(stream);
  if (!records.move() || !isBof(records.number)) return undefined;
  const biff: Biff = records.reader().u16() < 0x600 ? 5 : 8, book = readBook(records, biff, stream), { sheets } = book;
  // A workbook says where each of its sheets begins. So do most graphs; in others it is one more stream of records behind the first.
  if (!sheets.length) return readChart(records, book, around);
  const order = [sheets[book.active], ...sheets.filter((sheet) => sheet?.isChart), ...sheets];
  for (const sheet of order) {
    const at = sheet && chartIn(stream, sheet.start);
    if (at !== undefined) return readChart(new Records(stream, at), book, around);
  }
  return undefined;
}

const GRAPH = 0x8000, CHARTS: ReadonlySet<number> = new Set([CHART, GRAPH]); // the latter by Microsoft Graph
const kindOf = ({ view, at, end }: Records): number => (end - at >= 4 ? view.getUint16(at + 2, true) : 0); // of the sheet that a BOF begins

// Where a chart begins: the sheet itself, or the first one drawn in it.
function chartIn(stream: Uint8Array, start: number): number | undefined {
  const records = new Records(stream, start);
  for (let depth = 0, at = start; records.move(); at = records.next) {
    if (isBof(records.number)) {
      if (CHARTS.has(kindOf(records))) return at;
      depth++;
    } else if (records.type === RECORD.EOF && --depth <= 0) return undefined;
  }
  return undefined;
}

// ---- what holds for all of a workbook ----

interface Book {
  readonly stream: Uint8Array;
  readonly biff: Biff;
  readonly text: TextFormat;
  readonly fonts: readonly CharacterProps[];
  readonly codes: ReadonlyMap<number, string>;
  readonly formats: readonly number[];                         // the number of its code for each look that cells may have
  readonly palette: readonly string[];
  readonly sheets: readonly { readonly start: number; readonly isChart: boolean; readonly name: string }[];
  readonly references: readonly (readonly [first: number, last: number])[]; // the sheets that formulas name by a number
  readonly active: number;
  readonly pictures: readonly Uint8Array[];
  readonly theme: Theme | undefined;
}

const CHART_SHEET = 2, BOLD = 550, FIRST_COLOR = 8, MOST_COLORS = 56;
const UNDERLINES: Readonly<Record<number, CharacterProps['underline']>> = {
  1: 'single', 2: 'double', 0x21: 'single', 0x22: 'double',
};
const SCRIPTS = ['normal', 'super', 'sub'] as const;
// Numbers of formats that are not spelled out.
const CODES: Readonly<Record<number, string>> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 14: 'm/d/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm',
  17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm',
  21: 'h:mm:ss', 22: 'm/d/yyyy h:mm', 49: '@',
};

function readBook(records: Records, biff: Biff, stream: Uint8Array): Book {
  let text = biff === 8 ? UNICODE : inCodePage(1252), palette = INDEXED_COLORS, active = 0;
  const fonts: CharacterProps[] = [], formats: number[] = [], codes = new Map(Object.entries(CODES).map(([id, code]) => [Number(id), code]));
  const sheets: Book['sheets'][number][] = [], references: Book['references'][number][] = [], pictures: Uint8Array[] = [];
  let theme: Theme | undefined;
  const readers: Readonly<Record<number, (reader: Reader) => void>> = {
    [RECORD.CodePage]: (reader) => { if (biff < 8) text = inCodePage(reader.u16()); },
    [RECORD.Font]: (reader) => fonts.push(readFont(reader, text)),
    [RECORD.Format]: (reader) => codes.set(reader.u16(), biff === 8 ? text.long(reader) : text.short(reader)),
    [RECORD.XF]: (reader) => formats.push(reader.skip(2).u16()),
    [RECORD.Palette]: (reader) => { palette = readPalette(reader, palette); },
    [RECORD.Window1]: (reader) => { active = reader.left >= 12 ? reader.skip(10).u16() : 0; },
    [RECORD.BoundSheet]: (reader) => {
      const start = reader.u32(), isChart = reader.skip(1).u8() === CHART_SHEET;
      if (start) sheets.push({ start, isChart, name: text.short(reader) });
    },
    [RECORD.ExternSheet]: (reader) => {
      if (biff === 8) for (let left = reader.u16(); left > 0; left--) references.push([reader.skip(2).i16(), reader.i16()]);
    },
    [RECORD.MsoDrawingGroup]: ({ data, at, end }) => pictures.push(data.subarray(at, end)),
  };
  while (records.move() && records.type !== RECORD.EOF) {
    if (records.type === RECORD.Theme) attempt(() => { theme = readThemeRecord(records.reader(RECORD.ContinueFrt12, 12)); });
    else attempt(() => readers[records.type]?.(records.reader()));
  }
  return { stream, biff, text, fonts, codes, formats, palette, sheets, references, active, pictures, theme };
}

function readPalette(reader: Reader, usual: readonly string[]): readonly string[] {
  const count = Math.min(reader.u16(), MOST_COLORS), colors = [...usual];
  for (let i = 0; i < count; i++, reader.skip(1)) colors[FIRST_COLOR + i] = readRgb(reader);
  return colors;
}

const readRgb = (reader: Reader): string =>
  Array.from(reader.bytes(3), (byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join('');

// What is damaged is left out.
function attempt(read: () => void): void {
  try {
    read();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
}

function readFont(reader: Reader, text: TextFormat): CharacterProps {
  const size = reader.u16() / 20, flags = reader.u16(), color = reader.u16(), weight = reader.u16();
  const script = SCRIPTS[reader.u16()] ?? 'normal', underline = UNDERLINES[reader.u8()] ?? 'none';
  const name = text.short(reader.skip(3)).replace(/\0.*$/s, '');
  const indexed = color >= FIRST_COLOR && color < FIRST_COLOR + MOST_COLORS ? color : AUTOMATIC;
  return {
    ...(name && { font: { latin: name } }), ...(size && { size }), bold: weight > BOLD, italic: (flags & 2) !== 0, underline,
    strike: flags & 8 ? 'single' : 'none', script,
    color: { indexed },
  };
}

// ---- the chart ----

const WINDOW: Readonly<Record<number, string>> = {
  64: '000000', 65: 'FFFFFF', 77: '000000', 78: 'FFFFFF', 79: '000000', 80: 'FFFFE1', 81: '000000',
}, AUTOMATIC = 77;

// How a workbook means the colors of its theme, whatever a slide around it does with its own.
const USUAL: ColorMap = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };

function readChart(records: Records, book: Book, { media, text: textColor, background, follows, sharesTheme }: Around): SizedChart | undefined {
  const { biff, text, fonts, codes, pictures: parts } = book, group = parts.length ? recordAt(joined(parts), 0) : undefined;
  const sheet = new Datasheet(text, codes);
  records.move();                          // to the beginning of its own records
  const isGraph = kindOf(records) === GRAPH;
  let window = WINDOW, { palette } = book;
  // What Graph draws is made for the document it is in. Excel knows nothing of that.
  const theme = book.theme ?? (sharesTheme ? undefined : THEME_OF_2007);
  const outside = (index: number): Color | undefined => (index < AUTOMATIC || index > AUTOMATIC + 2 ? (isGraph && follows ? SCHEME[index] : undefined)
    : (!isGraph ? undefined : index === AUTOMATIC + 1 ? background : textColor) ?? (window === WINDOW ? undefined : scheme(index)));
  const scheme = (index: number): Color | undefined => {
    const rgb = palette[index] ?? window[index];
    return rgb === undefined ? undefined : { rgb };
  };
  const places = new Map<string, Place>();
  const needs: ChartNeeds = {
    // There is no font with the number 4.
    font: (index) => {
      const font = index === 4 ? undefined : fonts[index > 4 ? index - 1 : index];
      const color = font?.color && 'indexed' in font.color ? outside(font.color.indexed) ?? scheme(font.color.indexed)
        : undefined;
      return font && color ? { ...font, color } : font;
    },
    code: (id) => codeOf(codes, id), art: { pictures: new ArtPictures(group, undefined, undefined, media), scheme },
    formula: (tokens, size) => {
      const place = readReference(tokens, size, book);
      if (place) places.set(place.formula, place);
      return place?.formula ?? '';
    },
    formatOf: (formula) => {
      const place = places.get(formula), look = place && lookOfCell(book, place);
      return look === undefined ? undefined : codeOf(codes, book.formats[look] ?? 0) ?? 'General';
    },
    sheet: (of, at) => sheet.data(of, at), window: outside,
  };
  const isNewer = savedByNewer(records), reader = new ChartReader({ biff, text }, { ...needs, isNewer }), drawn = new ArtRecords();
  while (records.move() && records.type !== RECORD.EOF) {
    if (isBof(records.number)) records.leave();
    // Graph's is here
    else if (records.type === RECORD.Palette) attempt(() => { palette = readPalette(records.reader(), palette); });
    else if (records.type === C.ClrtClient) attempt(() => { window = { ...window, ...readWindow(records.reader()) }; });
    else if (records.type === RECORD.TxO) attempt(() => drawn.readText(records, needs.font));
    else if (!drawn.read(records)) attempt(() => { if (!sheet.read(records)) reader.read(records); });
  }
  const found = finished(reader);
  let shapes: Chart['shapes'];
  attempt(() => { shapes = found && readChartShapes(drawn, found.width, found.height, needs.art); });
  return found && { ...found, chart: { ...found.chart, ...(isNewer && theme && { theme, colorMap: USUAL }), ...(shapes?.length && { shapes }) } };
}

// What the colors of a window were for the document around: its text, its background, and that of automatic lines, which
// older files leave out: it is the text's.
function readWindow(reader: Reader): Record<number, string> {
  const count = Math.min(reader.u16(), 3), colors: Record<number, string> = {};
  for (let i = 0; i < count; i++, reader.skip(1)) colors[AUTOMATIC + i] = readRgb(reader);
  return count === 2 ? { ...colors, [AUTOMATIC + 2]: colors[AUTOMATIC]! } : colors;
}

function finished(reader: ChartReader): SizedChart | undefined {
  let found: SizedChart | undefined;
  attempt(() => { found = reader.finish(); });
  const series = found?.chart.series.filter(({ values }) => values); // the rest are rows of the sheet that are left out
  return found?.chart.plots.length && series?.length ? { ...found, chart: { ...found.chart, series } } : undefined;
}

// The chart as it looks when it is shown in this size: with everything that is measured in points.
export function fitChart({ chart, width, height }: SizedChart, to: { readonly width: number; readonly height: number }): Chart {
  const scale = Math.min(to.width / width, to.height / height);
  return scale > 0 && Number.isFinite(scale) && Math.abs(scale - 1) > CLOSE ? scaled(chart, scale) : chart;
}
const CLOSE = 0.02;

function scaled<T>(value: T, scale: number): T {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) return value.map((one: unknown) => scaled(one, scale)) as T;
  const isLine = 'fill' in value && 'width' in value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) =>
    [key, typeof one !== 'number' ? scaled(one as unknown, scale)
      : key === 'size' ? Math.max(1, Math.round(one * scale * 10) / 10) : key === 'width' && isLine ? one * scale : one])) as T;
}

const codeOf = (codes: ReadonlyMap<number, string>, id: number): string | undefined => {
  const code = codes.get(id);
  return !code || /^general$/i.test(code) ? undefined : code;
};

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  parts.reduce((at, part) => { all.set(part, at); return at + part.length; }, 0);
  return all;
}

// ---- Microsoft Graph's sheet (MS-OGRAPH) ----

const G = { Sheet: 0x1052, Rows: 0x1053, Columns: 0x1054, Orient: 0x1055 } as const;
const MOST_CELLS = 1 << 20;

interface Cell { readonly value: DataValue; readonly format?: string }

// Series are rows or columns of it. The first row and column have the names. Of the others some may be left out.
class Datasheet {
  readonly #text: TextFormat;
  readonly #codes: ReadonlyMap<number, string>;
  readonly #cells = new Map<number, Map<number, Cell>>();
  #isGraph = false;
  #inRows = false;
  #last = [0, 0] as readonly [row: number, column: number];
  #shown: Record<'rows' | 'columns', readonly number[] | undefined> = { rows: undefined, columns: undefined };
  #count = 0;

  constructor(text: TextFormat, codes: ReadonlyMap<number, string>) {
    this.#text = text;
    this.#codes = codes;
  }

  read(records: Records): boolean {
    const { type } = records;
    if (type === G.Sheet) return (this.#isGraph = true);
    if (!this.#isGraph) return false;
    if (type === G.Orient) {
      this.#inRows = records.reader().u8() !== 0;
      return true;
    }
    if (type === G.Rows || type === G.Columns) {
      const reader = records.reader(), list: number[] = [];
      while (reader.left >= 2) list.push(reader.u16());
      this.#shown = { ...this.#shown, [type === G.Rows ? 'rows' : 'columns']: list };
      return true;
    }
    if (type !== RECORD.Number && type !== RECORD.Label) return false;
    const reader = records.reader(), row = reader.u16(), column = reader.u16();
    const format = codeOf(this.#codes, reader.skip(1).u16());
    const value = type === RECORD.Number ? reader.f64() : this.#text.short(reader);
    if (this.#count++ >= MOST_CELLS) return true;
    if (!this.#cells.has(row)) this.#cells.set(row, new Map());
    this.#cells.get(row)!.set(column, { value, ...(format && { format }) });
    this.#last = [Math.max(row, this.#last[0]), Math.max(column, this.#last[1])];
    return true;
  }

  // The numbers are those where it changes: the first row that is shown, the first after it that is not, and so on.
  #isShown(lines: 'rows' | 'columns', at: number): boolean {
    const edges = this.#shown[lines];
    return !edges || edges.findLastIndex((edge) => edge <= at) % 2 === 0;
  }

  // Of one row or column: its name or its values.
  data(of: number, line: number): ChartData | undefined {
    if (!this.#isGraph) return undefined;
    const cell = (at: number): Cell | undefined =>
      (this.#inRows ? this.#cells.get(line)?.get(at) : this.#cells.get(at)?.get(line));
    const last = this.#last[this.#inRows ? 1 : 0];
    const [along, across] = this.#inRows ? (['columns', 'rows'] as const) : (['rows', 'columns'] as const);
    if (of === VALUES && !this.#isShown(across, line)) return undefined;
    const cells = of === NAME ? [cell(0)]
      : Array.from({ length: last }, (_, i) => i + 1).filter((at) => this.#isShown(along, at)).map(cell);
    const format = cells.find((one) => typeof one?.value === 'number')?.format, values = cells.map((one) => one?.value ?? null);
    if (values.every((value) => value === null) && (of !== VALUES || cell(0)?.value === undefined)) return undefined;
    return { values, ...(format && { format }) };
  }
}

// ---- what cells the data of an Excel chart are ----

const REF = 0x1a, AREA = 0x1b;             // tokens for a cell and a range of another sheet, in three classes each

// Only plain references: what is computed has its values with the chart.
interface Place { readonly formula: string; readonly sheet: number; readonly row: number; readonly column: number } // of its first cell

function readReference(tokens: Reader, size: number, { biff, sheets, references }: Book): Place | undefined {
  if (biff !== 8 || size < 7) return undefined;
  const type = tokens.u8() & 0x1f, [first, last] = references[tokens.u16()] ?? [], from = sheets[first ?? -1]?.name;
  const to = sheets[last ?? -1]?.name;
  if (from === undefined || to === undefined || (type !== REF && type !== AREA) || size !== (type === REF ? 7 : 11)) return undefined;
  const rows = [tokens.u16(), ...(type === AREA ? [tokens.u16()] : [])];
  const columns = [tokens.u16(), ...(type === AREA ? [tokens.u16()] : [])].map((column) => column & 0xff);
  const name = first === last ? from : `${from}:${to}`;
  const quoted = /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) && !/^[A-Z]{1,3}\d+$/i.test(name) ? name
    : `'${name.replaceAll("'", "''")}'`;
  return {
    formula: `${quoted}!${rows.map((row, i) => `$${letters(columns[i]!)}$${row + 1}`).join(':')}`, sheet: first!, row: rows[0]!, column: columns[0]!,
  };
}
const letters = (column: number): string =>
  (column >= 26 ? letters(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + (column % 26));

const CELLS: ReadonlySet<number> = new Set([RECORD.Number, RECORD.RK, RECORD.Formula, RECORD.LabelSst, RECORD.Label, RECORD.BoolErr, RECORD.Blank]);

// The number of the look that a cell has.
function lookOfCell({ stream, sheets }: Book, { sheet, row, column }: Place): number | undefined {
  const records = new Records(stream, sheets[sheet]!.start), { view } = records;
  for (let depth = 0; records.move();) {
    const { type, number, at, end } = records, isMany = type === RECORD.MulRk || type === RECORD.MulBlank;
    if (isBof(number)) depth++;
    else if (type === RECORD.EOF && --depth <= 0) return undefined;
    else if (depth === 1 && (isMany || CELLS.has(type)) && end - at >= 6 && view.getUint16(at, true) === row) {
      const by = column - view.getUint16(at + 2, true), place = at + 4 + by * (type === RECORD.MulRk ? 6 : 2);
      if (isMany ? by >= 0 && place + 2 <= end - 2 : by === 0) return view.getUint16(place, true);
    }
  }
  return undefined;
}
