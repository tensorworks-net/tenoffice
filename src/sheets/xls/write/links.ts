// What formulas refer to beyond their own sheet, as BIFF8 stores it: other sheets and workbooks, names, and functions that
// Excel 97 did not have.
import { child } from '../../../core/package/xml.ts';
import { entryOf } from '../../../core/entries.ts';
import type { ExternalBook, Scalar, Sheet, Workbook } from '../../model.ts';
import { parseArea, parseCell, parseRange, sameName } from '../../refs.ts';
import { parseExtra } from '../../xlsx/extra.ts';
import { writeFormula as fileFormula } from '../../xlsx/formula.ts';
import type { Writer } from '../../../core/ole/biff/bytes.ts';
import { LIKE_CELL, LinkRegistry, type LinkName, type OuterBook } from '../../biff/links.ts';
import { IS_MACRO, nameBits, NEWER_FUNCTION, OF_VISUAL_BASIC, XLS_NAMES } from '../../biff/macro-names.ts';
import { placeOf } from '../../biff/pivot-names.ts';
import type { Tokens, WriteFormulaOptions } from '../../biff/formula/write.ts';
import { errorCode } from '../../../core/ole/biff/values.ts';
import { BUILTIN_NAMES } from '../names.ts';
import { writePath } from '../paths.ts';
import { MOST, RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';
import { writeCharacters, writeLong, writeShort } from '../../../core/ole/biff/text.ts';
import type { Losses } from './losses.ts';
import { future } from './styles.ts';

const HIDDEN = 1, BUILTIN = 0x20;
const NAME_ERROR = Uint8Array.of(0x1c, 0x1d); // #NAME?, which is what names of functions stand for

export class LinkTable {
  readonly #sheets: readonly Pick<Sheet, 'id' | 'name'>[];
  readonly #registry: LinkRegistry;
  readonly #losses: Losses;

  constructor(
    { names, externals }: { readonly names: Workbook['names']; readonly externals?: readonly ExternalBook[] | undefined },
    sheets: readonly Sheet[], losses: Losses,
  ) {
    this.#losses = losses;
    this.#sheets = sheets;
    const ids = new Set(sheets.map(({ id }) => id));
    const own: LinkName[] = names.filter(({ sheet }) => sheet === undefined || ids.has(sheet));
    for (const { id, filter, name } of sheets) {
      if (!filter) continue;
      const at = own.findIndex((one) => one.name === FILTER_NAME && one.sheet === id);
      const formula = parseRange(filter.range) ? absolute(filter.range, name) : '';
      if (at < 0) own.push({ name: FILTER_NAME, sheet: id, hidden: true, formula });
      else if (formula) own[at] = { ...own[at]!, formula };
    }
    this.#registry = new LinkRegistry({
      biff: 8, sheets, names: own, externals,
      special(name) {
        const field = placeOf(name);
        return field === undefined ? undefined : { field };
      },
    });
  }

  // A formula of a sheet, or undefined if this format has no way to say it.
  formula(text: string, sheet: number, options: WriteFormulaOptions): Tokens | undefined {
    return this.#registry.formula(fileFormula(text, { binary: true }), sheet, options);
  }

  write(records: RecordWriter): void {
    const { names, books, targets, functions } = this.#registry, written: ((out: RecordWriter) => void)[] = [];
    for (let i = 0; i < names.length; i++) written.push(this.#nameRecord(names[i]!)); // which may add to the list
    if (targets.length || books.length) {
      records.record(RECORD.SupBook, (out) => out.u16(this.#sheets.length).u16(0x0401));
      for (const book of books) writeBook(records, book);
      if (functions.length) {
        records.record(RECORD.SupBook, (out) => out.u16(1).u16(0x3a01));
        for (const name of functions) {
          records.record(RECORD.ExternName, (out) => writeShort(out.zeros(6), name).u16(2).bytes([0x1c, 0x17]));
        }
      }
      records.record(RECORD.ExternSheet, (out) => {
        out.u16(targets.length);
        for (const [book, first, last] of targets) {
          out.u16(book === 'functions' ? books.length + 1 : book).u16(first & 0xffff).u16(last & 0xffff);
        }
      });
    }
    for (const write of written) write(records);
  }

  #nameRecord({ name, formula: given, sheet, hidden, comment, macro, isFuture, extra }: LinkName): (records: RecordWriter) => void {
    const builtin = /^_xlnm\./i.test(name) ? BUILTIN_NAMES.findIndex((one) => sameName(one, name.slice(6))) : -1;
    const home = this.#sheets.findIndex(({ id }) => id === sheet), formula = macro && given === '#NAME?' ? undefined : given;
    const tokens = formula ? this.formula(formula, Math.max(home, 0), { as: 'R' }) : undefined;
    const shown = builtin >= 0 ? String.fromCharCode(builtin) : name.slice(0, 255);
    if (formula && !tokens) this.#losses.add('names');
    const said = child(parseExtra(extra), 'x:definedName'), kind = said ? nameBits(said.attributes, XLS_NAMES)
      : { flags: isFuture ? NEWER_FUNCTION : !macro ? 0 : formula ? IS_MACRO : OF_VISUAL_BASIC, shortcut: 0 };
    const flags = kind.flags | (hidden ? HIDDEN : 0) | (builtin >= 0 ? BUILTIN : 0);
    const content = tokens?.tokens ?? (isFuture || formula ? NAME_ERROR : new Uint8Array(0));
    return (records) => {
      records.record(RECORD.Lbl, (out) => {
        out.u16(flags).u8(kind.shortcut).u8(shown.length).u16(content.length).u16(0).u16(home + 1).u32(0);
        writeCharacters(out, shown).bytes(content);
        if (tokens) out.bytes(tokens.extra);
      });
      if (comment) {
        future(records, RECORD.NameCmt,
          (out) => writeCharacters(writeCharacters(out.u16(name.length).u16(Math.min(comment.length, 255)), name),
            comment.slice(0, 255)));
      }
    };
  }
}

export const FILTER_NAME = '_xlnm._FilterDatabase';
const absolute = (range: string, sheet: string): string =>
  `'${sheet.replaceAll("'", "''")}'!${range.replace(/(?<![A-Z])([A-Z]+)(\d+)/g, '$$$1$$$2')}`;

// ---- other workbooks ----

function writeBook(records: RecordWriter, { target = '', base, kind, sheets, names }: OuterBook): void {
  const isProgram = kind === 'dde' || kind === 'ole';
  const path = (isProgram ? target.replace('|', '\x03') : writePath(target, undefined, base)).slice(0, 255);
  records.record(RECORD.SupBook, (out) => {
    writeCharacters(out.u16(isProgram ? 0 : sheets.length).u16(path.length), path);
    if (!isProgram) for (const { name } of sheets) writeLong(out, name);
  });
  for (const { name, formula, sheet } of names) {
    records.record(RECORD.ExternName, (out) => {
      writeShort(out.u16(0).u16(sheets.findIndex((one) => one.name === sheet) + 1).u16(0), name.startsWith(LIKE_CELL) ? name.slice(LIKE_CELL.length) : name);
      if (!isProgram) writePlace(out, formula, sheets);
    });
  }
  sheets.forEach(({ cells, lost }, i) => writeCache(records, cells, i, lost));
}

// The place an outer name stands for, if it is one place.
function writePlace(out: Writer, formula: string | undefined, sheets: OuterBook['sheets']): void {
  const area = formula ? parseArea(formula.replace(/^=/, '')) : undefined, { from, to, sheet } = area ?? {};
  const first = sheet?.sheet === undefined ? -1 : sheets.findIndex(({ name }) => sameName(name, sheet.sheet!));
  if (!from || first < 0) return void (formula ? out.u16(2).u8(0x1c).u8(errorCode('#REF!')) : out.u16(0));
  const ends = to ? [from, to] : [from];
  out.u16(to ? 13 : 9).u8(to ? 0x3b : 0x3a).u16(first).u16(first);
  for (const { row } of ends) out.u16(Math.min(row, 0xffff));
  for (const { column, fixedColumn, fixedRow } of ends) {
    out.u16(Math.min(column, 0xff) | (fixedColumn ? 0 : 0x4000) | (fixedRow ? 0 : 0x8000));
  }
}

// The values that cells of another workbook had: a record for each stretch of a row. A count below zero says that the sheet
// was not found the last time.
function writeCache(records: RecordWriter, cells: Readonly<Record<string, Scalar>>, sheet: number, isLost = false): void {
  const known: { row: number; column: number; value: Scalar }[] = [];
  for (const name of Object.keys(cells)) {
    const at = parseCell(name);
    if (at && at.row < 0x10000 && at.column < 0x100) known.push({ row: at.row, column: at.column, value: entryOf(cells, name)! });
  }
  // Zero and absent XCT records mean different things to Excel.
  if (!known.length && isLost) return;
  known.sort((a, b) => a.row - b.row || a.column - b.column);
  let start = 0;
  do {
    // ccrn is signed. Start another XCT for the same sheet before the sign would flip.
    const countAt = records.out.length + 4;
    records.record(RECORD.XCT, (out) => out.u16(0).u16(sheet));
    let count = 0;
    while (start < known.length && count < 0x7fff) {
      const { row, column } = known[start]!;
      // End the stretch before a Continue could split a Unicode string without a width flag.
      let end = start, room = MOST - 4;
      while (end < known.length) {
        const cell = known[end]!, value = cell.value;
        if (cell.row !== row || cell.column !== column + end - start) break;
        room -= typeof value === 'string' ? 4 + Math.min(value.length, 255) * 2 : 9;
        if (room < 0) break;
        end++;
      }
      records.record(RECORD.CRN, (out) => {
        out.u8(known[end - 1]!.column).u8(column).u16(row);
        for (let i = start; i < end; i++) writeScalar(out, known[i]!.value);
      });
      start = end;
      count++;
    }
    records.out.setU16(countAt, isLost ? -count : count);
  } while (start < known.length);
}

function writeScalar(out: Writer, value: Scalar): void {
  if (typeof value === 'number') out.u8(1).f64(value);
  else if (typeof value === 'string') writeLong(out.u8(2), value.slice(0, 255));
  else if (typeof value === 'boolean') out.u8(4).u8(value ? 1 : 0).zeros(7);
  else out.u8(0x10).u8(errorCode(value.error)).zeros(7);
}
