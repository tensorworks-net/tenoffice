// Finds the records of a workbook in whatever is around them, reads what holds for all of it, and then each sheet.
import { inParentheses } from '../../create.ts';
import type { ReadOptions } from '../../../core/document/document.ts';
import type { KeptPart } from '../../../core/document/document.ts';
import { DOCUMENT_SUMMARY, readMacroSignature, readOleProperties, SUMMARY } from '../../../core/document/ole-properties.ts';
import { setEntry } from '../../../core/entries.ts';
import { DocumentError } from '../../../core/error.ts';
import { Allowance } from '../../../core/limits.ts';
import { findStorage, isCfb, readCfb, readStream, type CfbStorage, type CfbStream } from '../../../core/package/cfb.ts';
import { openWorkbook, readEncryptedSummary, type OpenWorkbook, type Rc4Cipher } from '../../../core/package/crypto/binary.ts';
import { equal } from '../../../core/equal.ts';
import { xlsRecalcIds } from '../../excel-version.ts';
import type { CalculationSettings, CellFormat, CellValue, PivotCache, Sheet, Workbook } from '../../model.ts';
import { cellFontsOf, noteCellFonts, withFonts } from '../../fonts.ts';
import { HeaderPictureReader } from '../header-pictures.ts';
import { FORMAT } from '../kept.ts';
import { codeNameXml, keptMacros } from '../macros.ts';
import { HIDDEN_PROPERTIES } from '../names.ts';
import { GLOBALS, isBof, RECORD, Records, WORKSHEET, WORKSPACE } from '../../../core/ole/biff/records.ts';
import { phoneticXml } from '../../biff/phonetics.ts';
import { inCodePage, UNICODE, type Biff } from '../../../core/ole/biff/text.ts';
import { readRichString } from '../text.ts';
import { ArtPictures } from '../../../core/ole/art/index.ts';
import { concat, recordAt } from '../../../core/ole/records.ts';
import { handle, type Context, type Handlers } from './context.ts';
import type { DrawingNeeds } from './drawings.ts';
import { keptStreams, RecordKeeper } from './kept.ts';
import { LinkReader } from './links.ts';
import { readPivotCaches } from '../pivots/index.ts';
import { STORAGE, streamName } from '../pivots/shapes.ts';
import { readSheet, type Shared } from './sheet.ts';
import { cellText, drawnProps } from './strings.ts';
import { StyleReader } from './styles.ts';
import { readThemeRecord } from './theme.ts';

const STREAMS = ['Workbook', 'Book', 'WORKBOOK', 'BOOK'];

export function readWorkbook(data: Uint8Array, options: ReadOptions = {}): Workbook {
  const storage = isCfb(data) ? readCfb(data) : undefined, stream = storage ? mainStream(storage) : data;
  if (!stream || !isBof(new Records(stream).following)) throw new DocumentError('unsupported', 'This is not an Excel workbook');
  const decrypt = openWorkbook(stream, options.password);
  const inside = storage && decrypt ? withOpenPivots(storage, decrypt) : storage;
  const [summary, more] = storage ? summariesOf(storage, decrypt?.cipher) : [];
  const reader = new WorkbookReader(decrypt ? decrypt(stream) : stream, inside, data.length, options, readMacroSignature(more));
  const book = { ...reader.read(), properties: readOleProperties(summary, more) };
  if (reader.recalcId) xlsRecalcIds.set(book, reader.recalcId);
  return book;
}

// The data of pivot tables is encrypted as the workbook is.
function withOpenPivots(storage: CfbStorage, decrypt: OpenWorkbook): CfbStorage {
  const opened = Object.values(STORAGE).flatMap((name): [string, CfbStorage][] => {
    const found = findStorage(storage, name), open = (entry: CfbStorage | CfbStream): CfbStorage | CfbStream =>
      ('read' in entry ? { size: entry.size, read: () => decrypt(entry.read()) } : entry);
    return found ? [[name, { entries: new Map([...found.entries].map(([number, entry]) => [number, open(entry)])) }]] : [];
  });
  return { ...storage, entries: new Map([...storage.entries, ...opened]) };
}

// Those of a file with a password are in a stream of their own, unless they were not to be hidden.
function summariesOf(storage: CfbStorage, cipher: Rc4Cipher | undefined): readonly [summary: Uint8Array | undefined, more: Uint8Array | undefined] {
  const hidden = cipher && readStream(storage, HIDDEN_PROPERTIES);
  const found = hidden && cipher ? readEncryptedSummary(hidden, cipher) : undefined;
  const one = (name: string): Uint8Array | undefined => found?.get(name) ?? readStream(storage, name);
  return [one(SUMMARY), one(DOCUMENT_SUMMARY)];
}

function mainStream(storage: CfbStorage): Uint8Array | undefined {
  for (const name of STREAMS) {
    const stream = readStream(storage, name);
    if (stream && isBof(new Records(stream).following)) return stream;
  }
  return undefined;
}

interface Bound { readonly at: number; readonly name: string; readonly state?: Sheet['state'] }
const STATES = [undefined, 'hidden', 'veryHidden'] as const;
const MODULE_TYPE = 6;

class WorkbookReader {
  recalcId: number | undefined;
  readonly #records: Records;
  readonly #context: Context;
  readonly #sheetNames: string[] = [];
  readonly #bounds: Bound[] = [];
  #styles: StyleReader;
  readonly #others: StyleReader[] = [];    // of the other sheets in a workspace
  readonly #links: LinkReader;
  readonly #strings: CellValue[] = [];
  readonly #phonetics = new Map<number, string>();
  readonly #calculation: { -readonly [K in keyof CalculationSettings]: CalculationSettings[K] } = {};
  readonly #sheetCalculation: Handlers;
  readonly #storage: CfbStorage | undefined;
  readonly #fileSize: number;
  readonly #signature: Uint8Array | undefined; // of the macros
  readonly #headerPictures = new HeaderPictureReader();
  readonly #keeper = new RecordKeeper('workbook');
  readonly #room: Allowance;
  readonly #kept: Record<string, KeptPart> = {};               // what the model has no place for
  readonly #art: Uint8Array[] = [];        // the pictures and other things that the drawings of all sheets share
  #pictures = new ArtPictures();
  #theme: Workbook['theme'] | undefined;
  #active = 0;
  #codeName: string | undefined;           // what macros call the workbook
  #pivotCaches: Readonly<Record<string, PivotCache>> = {};
  readonly #differentials: CellFormat[] = []; // those of pivot tables, which are known by number
  #protection: { structure?: boolean; windows?: boolean } = {};

  constructor(data: Uint8Array, storage: CfbStorage | undefined, fileSize: number, options: ReadOptions, signature?: Uint8Array) {
    const { onWarning } = options;
    this.#room = new Allowance('cells', options);
    this.#storage = storage;
    this.#fileSize = fileSize;
    this.#signature = signature;
    this.#records = new Records(data);
    this.#context = {
      biff: 8, text: UNICODE, warn: (message, where) => onWarning?.({ message, ...(where !== undefined && { where }) }),
    };
    this.#styles = new StyleReader(this.#context);
    this.#links = new LinkReader(this.#context, this.#sheetNames);
    const settings = this.#calculation;
    this.#sheetCalculation = {
      [RECORD.CalcMode]: (reader) => {
        const mode = reader.i16();
        if (mode !== 1) settings.mode = mode === 0 ? 'manual' : 'automaticExceptTables';
      },
      [RECORD.CalcIter]: (reader) => { if (reader.u16()) settings.iterate = true; },
      [RECORD.CalcCount]: (reader) => {
        const count = reader.u16();
        if (count !== 100) settings.maxIterations = count;
      },
      [RECORD.CalcDelta]: (reader) => {
        const change = reader.f64();
        if (change !== 0.001) settings.maxChange = change;
      },
    };
  }

  read(): Omit<Workbook, 'properties'> {
    const records = this.#records;
    records.move();
    const kind = this.#open(records);
    if (kind === WORKSPACE) return this.#finish(this.#readWorkspace(records));
    if (kind !== GLOBALS) return this.#finish([this.#readAlone(records, kind, 'Sheet1')]);
    this.#readGlobals();
    return this.#finish(this.#readSheets());
  }

  // Takes the version from a BOF, and gives the kind of what it begins.
  #open(records: Records): number {
    const { view, at, end, number } = records, context = this.#context, version = end - at >= 2 ? view.getUint16(at, true) : 0;
    const biff: Biff = number === 0x09 ? 2 : number === 0x209 ? 3 : number === 0x409 ? 4
      : VERSIONS[version] ?? (end - at < 16 ? 5 : 8);
    if (biff !== context.biff) {
      context.biff = biff;
      context.text = biff === 8 ? UNICODE : inCodePage(1252);
    }
    return kindOf(records);
  }

  readonly #handlers: Handlers = {
    [RECORD.CodePage]: (reader) => {
      const page = reader.u16();
      if (this.#context.biff < 8) this.#context.text = inCodePage(CODE_PAGES[page] ?? page);
    },
    [RECORD.CodeName]: (reader) => { this.#codeName = this.#context.text.long(reader); },
    [RECORD.BoundSheet]: (reader) => {
      const { biff, text } = this.#context, at = biff < 5 ? 0 : reader.u32(), state = biff < 5 ? 0 : reader.u8();
      const type = biff < 5 ? 0 : reader.u8(), name = inParentheses(text.short(reader)), hidden = STATES[state & 3];
      if (type === MODULE_TYPE) this.#modules.add(this.#sheetNames.length);
      this.#sheetNames.push(name);
      this.#bounds.push({ at, name, ...(hidden && { state: hidden }) });
    },
    [RECORD.SST]: (reader) => {
      const count = reader.skip(4).u32(), fonts = (index: number) => this.#styles.font(index);
      try {
        for (let i = 0; i < count && reader.left > 2; i++) {
          const string = readRichString(reader), { phonetics } = string;
          if (phonetics) this.#phonetics.set(i, phoneticXml(phonetics, fonts));
          this.#strings.push(cellText(string, fonts));
        }
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        this.#context.warn(`Only ${this.#strings.length} of ${count} texts could be read`);
      }
    },
    [RECORD.Date1904]: (reader) => { if (reader.u16() === 1) this.#calculation.date1904 = true; },
    [RECORD.CalcPrecision]: (reader) => { if (reader.u16() === 0) this.#calculation.precisionAsDisplayed = true; },
    [RECORD.ForceFullCalculation]: (reader) => { if (reader.skip(12).u32()) this.#calculation.fullOnLoad = true; },
    [RECORD.RecalcId]: (reader) => { this.recalcId = reader.skip(4).u32(); },
    [RECORD.Window1]: (reader) => { if (this.#context.biff >= 5) this.#active = reader.skip(10).u16(); },
    [RECORD.Protect]: (reader) => { if (reader.u16()) this.#protection.structure = true; },
    [RECORD.WinProtect]: (reader) => { if (reader.u16()) this.#protection.windows = true; },
    [RECORD.MsoDrawingGroup]: (reader) => { this.#art.push(reader.bytes(reader.left)); },
    [RECORD.HFPicture]: (reader) => { this.#headerPictures.add(reader); },
    [RECORD.Theme]: (_, records) => { this.#theme = readThemeRecord(records.reader(RECORD.ContinueFrt12, 12)); },
  };
  readonly #modules = new Set<number>();

  #drawingNeeds(): DrawingNeeds {
    const art = this.#art.length ? recordAt(concat(this.#art), 0) : undefined, styles = this.#styles;
    this.#pictures = new ArtPictures(art, undefined, ({ message }) => this.#context.warn(message), undefined, this.#fileSize);
    const { palette } = styles.finish(), font = (index: number) => drawnProps(styles.font(index), palette);
    return {
      pictures: this.#pictures, palette, font, code: (id) => styles.code(id), storage: this.#storage,
    };
  }

  #readGlobals(): void {
    const records = this.#records;
    while (records.move()) {
      if (records.type === RECORD.EOF) return;
      if (isBof(records.number)) {         // the end is missing
        records.next = records.at - 4;
        return;
      }
      if (this.#context.biff >= 5 && this.#keeper.take(records)) continue;
      for (const handlers of [this.#handlers, this.#styles.handlers, this.#links.handlers]) {
        handle(records, handlers, this.#context);
      }
    }
  }

  #shared(): Shared {
    const { formats } = this.#styles.finish(), storage = this.#storage, name = STORAGE[this.#context.biff === 8 ? 8 : 5];
    this.#pivotCaches = readPivotCaches(this.#keeper.get('caches'), (number) =>
      storage && readStream(storage, `${name}/${streamName(number)}`), this.#context, this.#calculation.date1904 === true);
    return {
      room: this.#room, context: this.#context, links: this.#links, styles: this.#styles, formats, strings: this.#strings,
      phonetics: this.#phonetics, differentials: this.#styles.differentials,
      filterRange: (sheet) => this.#links.filterRange(sheet), also: this.#sheetCalculation, kept: this.#kept,
      headerPictures: this.#headerPictures, drawings: this.#drawingNeeds(), pivotCaches: this.#pivotCaches,
      differential: (format) => {
        const at = this.#differentials.findIndex((one) => equal(one, format));
        return at >= 0 ? at : this.#differentials.push(format) - 1;
      },
    };
  }

  #readSheets(): Sheet[] {
    const shared = this.#shared(), sheets: Sheet[] = [], first = this.#records.next;
    let next = first;
    this.#bounds.forEach(({ at, name, state }, i) => {
      const records = new Records(this.#records.data, isBofAt(this.#records, at) ? at : next);
      const base = { id: String(i + 1), name, ...(state && { state }) };
      if (!records.move() || !isBof(records.number)) {
        this.#context.warn('The sheet is missing', name);
        return;
      }
      const kind = kindOf(records);        // the version is the workbook's, whatever is said here
      if (this.#modules.has(i)) {
        records.leave();
        this.#context.warn('Macros of Excel 95 are left out', name);
      } else sheets.push(readSheet(records, kind, i, base, shared));
      next = records.next;
    });
    return sheets;
  }

  // Up to Excel 4 a file is one sheet, and what is for all of a workbook is in it.
  #readAlone(records: Records, kind: number, name: string): Sheet {
    const start = records.at - 4, all = new Records(records.data, start);
    this.#sheetNames.push(name);
    all.move();
    while (all.move() && all.type !== RECORD.EOF && !isBof(all.number)) {
      for (const handlers of [this.#handlers, this.#styles.handlers]) handle(all, handlers, this.#context);
    }
    return readSheet(records, kind, this.#sheetNames.length - 1, { id: String(this.#sheetNames.length), name }, this.#shared());
  }

  // Excel 4 can bind several such sheets together. Each has its name in front, and formats of its own.
  #readWorkspace(records: Records): Sheet[] {
    const all = new Records(records.data, records.at - 4), sheets: Sheet[] = [];
    all.move();
    while (all.move()) {
      if (all.type !== RECORD.BundleHeader) continue;
      const name = this.#context.text.short(all.reader().skip(4)), first = this.#styles;
      if (!isBof(all.following) || !all.move()) continue;
      if (sheets.length) this.#styles = new StyleReader(this.#context);
      sheets.push(this.#readAlone(all, kindOf(all), name));
      if (sheets.length > 1) this.#others.push(this.#styles);
      this.#styles = first;
    }
    return sheets.length ? sheets : [this.#readAlone(records, WORKSHEET, 'Sheet1')];
  }

  #finish(read: readonly Sheet[]): Omit<Workbook, 'properties'> {
    const active = Math.max(0, read.findIndex(({ id }) => id === String(this.#active + 1)));
    const sheets = read.map((sheet, i) => (i === active ? unselected(sheet) : sheet));
    if (this.#context.biff === 8) {
      const kept = [...this.#keeper.parts(), ...keptStreams(this.#storage), ...keptMacros(this.#storage, this.#signature)];
      for (const [name, part] of kept) setEntry(this.#kept, name, part);
    }
    const pivotCaches = this.#pivotCaches, differentials = this.#differentials;
    const { palette, tableStyles, defaultTableStyle } = this.#styles.finish();
    const styles = Object.fromEntries([...this.#others, this.#styles].flatMap((one) => Object.entries(one.finish().styles)));
    const names = this.#links.names(sheets), { externals } = this.#links;
    const fonts = [this.#styles, ...this.#others].flatMap((one) => one.fonts.map((font) => ({ font })));
    return {
      kind: 'sheets', sheets, names, styles, theme: this.#theme ?? readThemeRecord(undefined), calculation: this.#calculation,
      ...withFonts(noteCellFonts({}, cellFontsOf(fonts, styles))), media: this.#pictures.media,
      ...(palette && { palette }), ...(tableStyles && { tableStyles }), ...(defaultTableStyle && { defaultTableStyle }),
      ...(externals.length && { externals }),
      ...(active > 0 && { activeSheet: active }), ...(Object.keys(pivotCaches).length && { pivotCaches }),
      ...(differentials.length && { differentials }),
      ...(Object.keys(this.#kept).length && { kept: { format: FORMAT, parts: this.#kept } }),
      ...(Object.keys(this.#protection).length && { protection: this.#protection }),
      ...(this.#codeName && { extra: codeNameXml(this.#codeName) }),
    };
  }
}

// The active sheet is always among the selected ones.
function unselected({ view, ...sheet }: Sheet): Sheet {
  const { selected: _, ...rest } = view ?? {};
  return { ...sheet, ...(Object.keys(rest).length && { view: rest }) };
}

const VERSIONS: Readonly<Record<number, Biff>> = { 0x0200: 2, 0x0300: 3, 0x0400: 4, 0x0500: 5, 0x0600: 8 };
const CODE_PAGES: Readonly<Record<number, number>> = { 0x8000: 10000, 0x8001: 1252 };

const kindOf = ({ view, at, end }: Records): number => (end - at >= 4 ? view.getUint16(at + 2, true) : GLOBALS);
const isBofAt = ({ view, data }: Records, at: number): boolean =>
  at > 0 && at + 4 <= data.length && isBof(view.getUint16(at, true));
