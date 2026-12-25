// What formulas refer to beyond their own sheet, as lists that they have numbers from: other sheets and workbooks, names,
// and functions that Excel 97 did not have. The lists grow while formulas are written.
import type { NameNode, Node } from '../../formula/ast.ts';
import { tryParse } from '../../formula/parse.ts';
import type { DefinedName, ExternalBook, Scalar, Sheet, Workbook } from '../../model.ts';
import { parseArea, parseCell, parseRange, sameName, scanPrefix, type SheetPrefix } from '../../refs.ts';
import { writeFormula as fileFormula } from '../../xlsx/formula.ts';
import { type Writer } from '../../biff/bytes.ts';
import { functionByName, isOf2007 } from '../../biff/functions.ts';
import { tableNode, type FoundTable } from '../../biff/formula/tables.ts';
import { CannotWrite, numberIn, writeFormula, type NameTarget, type Targets, type Tokens, type WriteFormulaOptions } from '../../biff/formula/write.ts';
import { errorCode } from '../../biff/values.ts';
import { BUILTIN_NAMES } from '../names.ts';
import { writePath } from '../paths.ts';
import { RECORD, type RecordWriter } from '../records.ts';
import { writeCharacters, writeLong, writeShort } from '../text.ts';
import type { Losses } from './losses.ts';
import { future } from './styles.ts';

const WORKBOOK = -2, GONE = -1;            // instead of the number of a sheet
const LOST = '#REF!';                      // the name of one that is gone
const HIDDEN = 1, FUNCTION = 2, VISUAL_BASIC = 4, PROCEDURE = 8, BUILTIN = 0x20;
const NAME_ERROR = Uint8Array.of(0x1c, 0x1d); // #NAME?, which is what names of functions stand for

type Name = Pick<DefinedName, 'name' | 'sheet' | 'hidden' | 'comment' | 'macro'> & { readonly formula?: string; readonly isFuture?: boolean };
interface Book {
  readonly target?: string;
  readonly kind?: ExternalBook['kind'];
  readonly sheets: { readonly name: string; readonly cells: Readonly<Record<string, Scalar>> }[];
  readonly names: { readonly name: string; readonly formula?: string; readonly sheet?: string }[];
}

export class LinkTable {
  readonly #sheets: readonly Pick<Sheet, 'id' | 'name'>[];
  readonly #names: Name[];
  readonly #books: Book[];                 // [1], [2]… in formulas, with number 1, 2… here; 0 is the workbook itself
  readonly #functions: string[] = [];      // of add-ins; as a book they are the last
  readonly #targets: (readonly [book: number | 'functions', first: number, last: number])[] = [];
  readonly #targetNumbers = new Map<string, number>();
  readonly #tables = new Map<string, FoundTable & { readonly sheetIndex: number }>();
  readonly #parsed = new Map<string, Node | undefined>();

  readonly #losses: Losses;

  constructor({ names, externals = [] }: Pick<Workbook, 'names' | 'externals'>, sheets: readonly Sheet[], losses: Losses) {
    this.#losses = losses;
    this.#sheets = sheets;
    const ids = new Set(sheets.map(({ id }) => id));
    this.#names = names.filter(({ sheet }) => sheet === undefined || ids.has(sheet));
    for (const { id, filter } of sheets) {
      if (filter && !this.#names.some(({ name, sheet }) => name === FILTER_NAME && sheet === id)) this.#names.push({ name: FILTER_NAME, sheet: id, hidden: true, formula: '' });
    }
    this.#books = externals.map(({ target, kind, sheets, names = [] }) => ({ ...(target && { target }), ...(kind && { kind }), sheets: [...sheets], names: [...names] }));
    sheets.forEach(({ name, tables = [], filter, id }, sheetIndex) => {
      for (const table of tables) {
        const range = parseRange(table.range);
        if (range) this.#tables.set(table.name.toLowerCase(), { table, range, sheet: { sheet: name }, sheetIndex });
      }
      const range = filter && parseRange(filter.range), at = this.#names.findIndex((one) => one.name === FILTER_NAME && one.sheet === id);
      if (range && at >= 0) this.#names[at] = { ...this.#names[at]!, formula: absolute(filter.range, name) };
    });
  }

  // A formula of a sheet, or undefined if this format has no way to say it.
  formula(text: string, sheet: number, options: WriteFormulaOptions): Tokens | undefined {
    let node = this.#parsed.get(text);
    if (!node && !this.#parsed.has(text)) {
      node = tryParse(text);
      if (text.length < 40) this.#parsed.set(text, node);
    }
    if (!node) return undefined;
    try {
      const tokens = writeFormula(node, this.#targetsOf(sheet), options);
      return tokens.tokens.length <= LONGEST_FORMULA ? tokens : undefined;
    } catch (error) {
      if (error instanceof CannotWrite) return undefined;
      throw error;
    }
  }

  // ---- finding ----

  #targetsOf(sheet: number): Targets {
    let targets = this.#bySheet.get(sheet);
    if (!targets) {
      targets = {
        biff: 8,
        sheet: (prefix) => this.#sheet(prefix),
        name: (node) => this.#name(node, sheet),
        addIn: (name) => this.#function(name, sheet),
        number: (name) => {
          const info = numberIn(8, name);
          return info && !isOf2007(info.number) && !isToolPak(info.number) ? info : undefined;
        },
        table: (node, here) => {
          const found = node.table === undefined ? here && this.#tableAt(sheet, here.row, here.column) : this.#tables.get(node.table.toLowerCase());
          return found ? tableNode(node, this.#seenFrom(found, sheet), here) : { type: 'error', value: '#REF!' };
        },
      };
      this.#bySheet.set(sheet, targets);
    }
    return targets;
  }
  readonly #bySheet = new Map<number, Targets>();

  #tableAt(sheet: number, row: number, column: number): (FoundTable & { readonly sheetIndex: number }) | undefined {
    for (const found of this.#tables.values()) {
      const { top, bottom, left, right } = found.range;
      if (found.sheetIndex === sheet && row >= top && row <= bottom && column >= left && column <= right) return found;
    }
    return undefined;
  }

  #seenFrom({ table, range, sheet, sheetIndex }: FoundTable & { readonly sheetIndex: number }, from: number): FoundTable {
    return { table, range, ...(sheet && sheetIndex !== from && { sheet }) };
  }

  #target(book: number | 'functions', first: number, last = first): number {
    const key = `${book} ${first} ${last}`;
    let number = this.#targetNumbers.get(key);
    if (number === undefined) this.#targetNumbers.set(key, (number = this.#targets.push([book, first, last]) - 1));
    return number;
  }

  #sheet({ book, sheet, last = sheet }: SheetPrefix): number | undefined {
    if (book === undefined) {
      if (sheet === LOST) return this.#target(0, GONE, GONE);
      const [from, to] = [sheet, last].map((name) => this.#sheets.findIndex((one) => sameName(one.name, name ?? ''))) as [number, number];
      return from < 0 || to < 0 ? undefined : this.#target(0, Math.min(from, to), Math.max(from, to));
    }
    const number = this.#book(book), { sheets } = this.#books[number - 1]!;
    const [from, to] = [sheet, last].map((name = '') => {
      const at = sheets.findIndex((one) => sameName(one.name, name));
      return at >= 0 ? at : sheets.push({ name, cells: {} }) - 1;
    }) as [number, number];
    return this.#target(number, from, to);
  }

  // A workbook by its number, or by the path that was typed.
  #book(name: string): number {
    const number = Number(name);
    if (this.#books[number - 1]) return number;
    const at = this.#books.findIndex(({ target }) => target === name);
    return at >= 0 ? at + 1 : this.#books.push({ target: name, sheets: [], names: [] });
  }

  #name({ name, sheet: prefix }: NameNode, sheet: number): NameTarget | Node {
    if (prefix?.book !== undefined) return this.#outerName(prefix.book, name, prefix.sheet);
    const home = prefix?.sheet === undefined ? sheet : this.#sheets.findIndex((one) => sameName(one.name, prefix.sheet!));
    const own = this.#nameIndex(name, this.#sheets[home]?.id), at = own >= 0 ? own : this.#nameIndex(name, undefined);
    if (at < 0) {
      const table = this.#tables.get(name.toLowerCase());
      if (table) return tableNode({ parts: [] }, this.#seenFrom(table, sheet), undefined);
    }
    const index = at >= 0 ? at + 1 : this.#names.push({ name });
    return prefix?.sheet !== undefined && home >= 0 ? { sheet: this.#target(0, home), index } : { index };
  }

  #nameIndex(name: string, sheet: string | undefined): number {
    return this.#names.findIndex((one) => one.sheet === sheet && sameName(one.name, name));
  }

  #outerName(book: string, name: string, sheet: string | undefined): NameTarget {
    const number = this.#book(book), { names } = this.#books[number - 1]!, at = names.findIndex((one) => sameName(one.name, name));
    return { sheet: this.#target(number, WORKBOOK), index: at >= 0 ? at + 1 : names.push({ name, ...(sheet && { sheet }) }) };
  }

  // Functions of the Analysis ToolPak come from an add-in; those of Excel 2007 and later, which older versions show as
  // unknown, and those of macros are names.
  #function(text: string, sheet: number): NameTarget {
    const split = scanPrefix(text, 0), name = split ? text.slice(split.end) : text;
    if (split?.sheet.book !== undefined) return this.#outerName(split.sheet.book, name, split.sheet.sheet);
    const info = functionByName(name);
    if (info && isToolPak(info.number)) {
      const at = this.#functions.indexOf(info.name);
      return { sheet: this.#target('functions', WORKBOOK), index: at >= 0 ? at + 1 : this.#functions.push(info.name) };
    }
    const own = info ? `_xlfn.${name.toUpperCase()}` : fileFormula(`${name}()`).slice(0, -2), isFuture = own !== name;
    const home = split?.sheet.sheet === undefined ? sheet : this.#sheets.findIndex((one) => sameName(one.name, split.sheet.sheet!)), isElsewhere = split !== undefined && home >= 0;
    const at = [this.#sheets[home]?.id, undefined].map((id) => this.#nameIndex(own, id)).find((index) => index >= 0);
    return { ...(isElsewhere && { sheet: this.#target(0, home) }), index: at !== undefined ? at + 1 : this.#names.push({ name: own, hidden: true, macro: true, ...(isFuture && { isFuture }) }) };
  }

  // ---- records ----

  write(records: RecordWriter): void {
    const names: ((out: RecordWriter) => void)[] = [];
    for (let i = 0; i < this.#names.length; i++) names.push(this.#nameRecord(this.#names[i]!)); // which may add to the list
    const functions = this.#books.length + 1;
    if (this.#targets.length || this.#books.length) {
      records.record(RECORD.SupBook, (out) => out.u16(this.#sheets.length).u16(0x0401));
      for (const book of this.#books) writeBook(records, book);
      if (this.#functions.length) {
        records.record(RECORD.SupBook, (out) => out.u16(1).u16(0x3a01));
        for (const name of this.#functions) records.record(RECORD.ExternName, (out) => writeShort(out.zeros(6), name).u16(2).bytes([0x1c, 0x17]));
      }
      records.record(RECORD.ExternSheet, (out) => {
        out.u16(this.#targets.length);
        for (const [book, first, last] of this.#targets) out.u16(book === 'functions' ? functions : book).u16(first & 0xffff).u16(last & 0xffff);
      });
    }
    for (const write of names) write(records);
  }

  #nameRecord({ name, formula, sheet, hidden, comment, macro, isFuture }: Name): (records: RecordWriter) => void {
    const builtin = /^_xlnm\./i.test(name) ? BUILTIN_NAMES.findIndex((one) => sameName(one, name.slice(6))) : -1, home = this.#sheets.findIndex(({ id }) => id === sheet);
    const tokens = formula ? this.formula(formula, Math.max(home, 0), { as: 'R' }) : undefined, shown = builtin >= 0 ? String.fromCharCode(builtin) : name.slice(0, 255);
    if (formula && !tokens) this.#losses.add('names');
    const flags = (hidden ? HIDDEN : 0) | (macro ? FUNCTION | PROCEDURE | (formula ? 0 : VISUAL_BASIC) : 0) | (builtin >= 0 ? BUILTIN : 0);
    const content = tokens?.tokens ?? (isFuture || formula ? NAME_ERROR : new Uint8Array(0));
    return (records) => {
      records.record(RECORD.Lbl, (out) => {
        out.u16(flags).u8(0).u8(shown.length).u16(content.length).u16(0).u16(home + 1).u32(0);
        writeCharacters(out, shown).bytes(content);
        if (tokens) out.bytes(tokens.extra);
      });
      if (comment) {
        future(records, RECORD.NameCmt, (out) => writeCharacters(writeCharacters(out.u16(name.length).u16(Math.min(comment.length, 255)), name), comment.slice(0, 255)));
      }
    };
  }
}

export const FILTER_NAME = '_xlnm._FilterDatabase';
const LONGEST_FORMULA = 1800 * 4;
const isToolPak = (number: number): boolean => number >= 384 && number < 477;
const absolute = (range: string, sheet: string): string => `'${sheet.replaceAll("'", "''")}'!${range.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}`;

// ---- other workbooks ----

function writeBook(records: RecordWriter, { target = '', kind, sheets, names }: Book): void {
  const isProgram = kind === 'dde' || kind === 'ole', path = (isProgram ? target.replace('|', '\x03') : writePath(target)).slice(0, 255);
  records.record(RECORD.SupBook, (out) => {
    writeCharacters(out.u16(isProgram ? 0 : sheets.length).u16(path.length), path);
    if (!isProgram) for (const { name } of sheets) writeLong(out, name);
  });
  for (const { name, formula, sheet } of names) {
    records.record(RECORD.ExternName, (out) => {
      writeShort(out.u16(0).u16(sheets.findIndex((one) => one.name === sheet) + 1).u16(0), name);
      if (!isProgram) writePlace(out, formula, sheets);
    });
  }
  sheets.forEach(({ cells }, i) => writeCache(records, cells, i));
}

// The place an outer name stands for, if it is one place.
function writePlace(out: Writer, formula: string | undefined, sheets: Book['sheets']): void {
  const area = formula ? parseArea(formula.replace(/^=/, '')) : undefined, { from, to, sheet } = area ?? {};
  const first = sheet?.sheet === undefined ? -1 : sheets.findIndex(({ name }) => sameName(name, sheet.sheet!));
  if (!from || first < 0) return void (formula ? out.u16(2).u8(0x1c).u8(errorCode('#REF!')) : out.u16(0));
  const ends = to ? [from, to] : [from];
  out.u16(to ? 13 : 9).u8(to ? 0x3b : 0x3a).u16(first).u16(first);
  for (const { row } of ends) out.u16(Math.min(row, 0xffff));
  for (const { column, fixedColumn, fixedRow } of ends) out.u16(Math.min(column, 0xff) | (fixedColumn ? 0 : 0x4000) | (fixedRow ? 0 : 0x8000));
}

// The values that cells of another workbook had: a record for each stretch of a row.
function writeCache(records: RecordWriter, cells: Readonly<Record<string, Scalar>>, sheet: number): void {
  const known = Object.entries(cells).flatMap(([name, value]) => {
    const at = parseCell(name);
    return at && at.row < 0x10000 && at.column < 0x100 ? [{ ...at, value }] : [];
  }).sort((a, b) => a.row - b.row || a.column - b.column);
  const stretches: (typeof known)[] = [];
  for (const cell of known) {
    const last = stretches.at(-1)?.at(-1);
    if (last && last.row === cell.row && last.column === cell.column - 1) stretches.at(-1)!.push(cell);
    else stretches.push([cell]);
  }
  if (!stretches.length) return;
  records.record(RECORD.XCT, (out) => out.u16(stretches.length).u16(sheet));
  for (const stretch of stretches) {
    records.record(RECORD.CRN, (out) => {
      out.u8(stretch.at(-1)!.column).u8(stretch[0]!.column).u16(stretch[0]!.row);
      for (const { value } of stretch) writeScalar(out, value);
    });
  }
}

function writeScalar(out: Writer, value: Scalar): void {
  if (typeof value === 'number') out.u8(1).f64(value);
  else if (typeof value === 'string') writeLong(out.u8(2), value.slice(0, 255));
  else if (typeof value === 'boolean') out.u8(4).u8(value ? 1 : 0).zeros(7);
  else out.u8(0x10).u8(errorCode(value.error)).zeros(7);
}
