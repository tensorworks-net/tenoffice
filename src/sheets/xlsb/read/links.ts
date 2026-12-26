// What formulas refer to beyond their own sheet, which they have numbers for: other sheets, other workbooks, names, and
// tables. The lists are in the workbook part; names of sheets and of places in other workbooks are in the parts of those,
// and tables in theirs, which are looked at when a formula needs them.
import type { Package } from '../../../core/package/opc.ts';
import { xml, type XmlElement } from '../../../core/package/xml.ts';
import type { Links } from '../../biff/formula/read.ts';
import { OWN_BOOK, plainName, readFormula } from '../../biff/formula/read.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import { prefixName, sameName } from '../../refs.ts';
import { escape } from '../../xlsx/fields.ts';
import { inName } from '../../formula/rewrite.ts';
import { writeFormula } from '../../xlsx/formula.ts';
import { NONE, readNullable, readSheetId, readText } from '../fields.ts';
import { nameAt } from '../../biff/pivot-names.ts';
import { RECORD, Records } from '../records.ts';

const LOST = '#REF!', UNKNOWN = '#NAME?';
const WHOLE_BOOK = -2;                     // instead of the number of a sheet

interface Name {
  readonly name: string;
  readonly sheet: number | undefined;
  readonly flags: number;
  readonly shortcut: number;
  readonly comment: string | undefined;
  readonly texts: readonly (string | undefined)[];             // for its menu, its description, its help, the status bar
  readonly tokens: Reader;
  readonly extra: Reader;
}
type Book = { readonly kind: 'own' } | { readonly kind: 'same' } | { readonly kind: 'functions'; readonly names: string[] }
  | { readonly kind: 'outer'; readonly number: number; readonly part: string | undefined };
interface Target { readonly book: Book | undefined; readonly first: number; readonly last: number }
interface OuterBook {
  readonly sheets: readonly string[];
  readonly names: readonly { readonly name: string; readonly sheet: number }[]
}
interface Table { readonly name: string; readonly columns: readonly string[] }

const HIDDEN = 1, FUNCTION = 2, VISUAL_BASIC = 4, PROCEDURE = 8, GROUP = 6, PUBLISHED = 0x8000, PARAMETER = 0x10000;
const FUTURE = 0x20000;

export class LinkReader {
  readonly #file: Package;
  readonly #part: string;
  readonly #sheets: { readonly name: string; readonly part: string | undefined }[] = [];
  readonly #names: Name[] = [];
  readonly #books: Book[] = [];
  readonly #targets: Target[] = [];
  readonly #outer = new Map<string, OuterBook>();
  readonly #bySheet = new Map<number, Links>();
  readonly #ids: string[] = [];            // of the relationships to other workbooks
  #tables: ReadonlyMap<number, Table> | undefined;

  constructor(file: Package, part: string) {
    this.#file = file;
    this.#part = part;
    const records = new Records(file.data(part) ?? new Uint8Array(0));
    while (records.move()) {
      try {
        this.#read(records);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;       // a damaged one keeps its number
        if (records.type === RECORD.Name) {
          this.#names.push({
            name: '', sheet: undefined, flags: 0, shortcut: 0, comment: undefined, texts: [], tokens: NOTHING(records),
            extra: NOTHING(records),
          });
        }
      }
    }
  }

  #read(records: Records): void {
    const { type } = records;
    if (type === RECORD.BundleSh) {
      const reader = records.reader().skip(4);
      readSheetId(reader);
      const id = readNullable(reader);
      this.#sheets.push({ name: readText(reader), part: this.#file.relationship(this.#part, id)?.target });
    } else if (type === RECORD.Name) this.#names.push(readName(records.reader()));
    else if (type === RECORD.SupSelf) this.#books.push({ kind: 'own' });
    else if (type === RECORD.SupSame) this.#books.push({ kind: 'same' });
    else if (type === RECORD.SupAddin) this.#books.push({ kind: 'functions', names: [] });
    else if (type === RECORD.PlaceholderName) {
      const book = this.#books.at(-1);
      if (book?.kind === 'functions') book.names.push(readText(records.reader()));
    } else if (type === RECORD.SupBookSrc) {
      const id = readText(records.reader());
      this.#books.push({ kind: 'outer', number: this.#ids.push(id), part: this.#file.relationship(this.#part, id)?.target });
    } else if (type === RECORD.ExternSheet) {
      const reader = records.reader();
      for (let left = reader.u32(); left > 0 && reader.left >= 12; left--) {
        this.#targets.push({ book: this.#books[reader.u32()], first: reader.i32(), last: reader.i32() });
      }
    }
  }

  // How formulas of a sheet, or of the workbook (-1), find what they refer to.
  links(sheet: number): Links {
    let links = this.#bySheet.get(sheet);
    if (links) return links;
    const prefixes: string[] = [];
    links = {
      biff: 12,
      text: (tokens) => tokens.utf16(tokens.u16()),
      sheet: (tokens) => { const number = tokens.u16(); return (prefixes[number] ??= this.#prefix(this.#targets[number])); },
      name: (tokens) => this.#nameText(tokens.u32(), sheet),
      externalName: (tokens) => {
        const target = this.#targets[tokens.u16()], number = tokens.u32();
        if (target?.book?.kind === 'functions') return plainName(target.book.names[number - 1] ?? UNKNOWN);
        return target?.book?.kind === 'outer' ? this.#outerName(target.book, number) : this.#nameText(number, sheet, true);
      },
      field: nameAt,
      table: (tokens, extra) => this.#tableText(tokens, extra),
    };
    this.#bySheet.set(sheet, links);
    return links;
  }

  // For the workbook as SpreadsheetML has it. A name whose formula makes no sense is one of a place that is gone.
  elements(damaged: (name: string) => void): XmlElement[] {
    const names = this.#names.filter(({ name, flags }) => name && !(flags & FUTURE))
      .map(({ name, sheet, flags, shortcut, comment, texts: [customMenu, description, help, statusBar], tokens, extra }) => {
      let formula = tokens.left ? LOST : UNKNOWN;                   // a macro has none
      try {
        if (tokens.left) formula = writeFormula(inName(readFormula(tokens, extra, this.links(sheet ?? -1)))) || LOST;
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        damaged(name);
      }
      const text = (value: string | undefined): string | undefined => (value ? escape(value) : undefined);
      const group = (flags >> GROUP) & 0x1ff;
      return xml('x:definedName', {
        name: escape(name), localSheetId: sheet, hidden: Boolean(flags & HIDDEN) || undefined,
        function: Boolean(flags & FUNCTION) || undefined, vbProcedure: Boolean(flags & VISUAL_BASIC) || undefined,
        xlm: Boolean(flags & PROCEDURE && !(flags & VISUAL_BASIC)) || undefined, functionGroupId: group || undefined,
        shortcutKey: shortcut ? String.fromCharCode(shortcut) : undefined,
        publishToServer: Boolean(flags & PUBLISHED) || undefined, workbookParameter: Boolean(flags & PARAMETER) || undefined,
        comment: text(comment), customMenu: text(customMenu),
        description: text(description), help: text(help), statusBar: text(statusBar),
      }, escape(formula));
    });
    return [
      ...(this.#ids.length
        ? [xml('x:externalReferences', null, this.#ids.map((id) => xml('x:externalReference', { 'r:id': id })))] : []),
        ...(names.length ? [xml('x:definedNames', null, names)] : []),
    ];
  }

  // Which of the workbook's sheets a part is.
  indexOf(part: string): number {
    return this.#sheets.findIndex((sheet) => sheet.part?.toLowerCase() === part.toLowerCase());
  }

  // ---- texts ----

  #prefix(target: Target | undefined): string {
    const book = target?.book;
    if (!target || !book || book.kind === 'functions') return LOST;
    if (book.kind === 'same') return '';
    const { first, last } = target;
    const names = book.kind === 'own' ? this.#sheets.map(({ name }) => name) : this.#outerBook(book.part).sheets;
    const number = book.kind === 'outer' ? { book: String(book.number) } : {};
    if (first === WHOLE_BOOK) return book.kind === 'outer' ? prefixName(number) : '';
    const from = names[first], to = names[last];
    return from === undefined || to === undefined ? LOST
      : prefixName({ ...number, sheet: from, ...(last !== first && { last: to }) });
  }

  // One of the workbook's that the sheet has one of its own for is `[0]!name`.
  #nameText(number: number, from: number, isOutside = false): string {
    const found = this.#names[number - 1];
    if (!found?.name) return UNKNOWN;
    if (isOutside && found.sheet === undefined
      && this.#names.some(({ name, sheet }) => sheet === from && sameName(name, found.name))) {
      return OWN_BOOK + plainName(found.name);
    }
    const home = found.sheet !== undefined && found.sheet !== from ? this.#sheets[found.sheet]?.name : undefined;
    return (home === undefined ? '' : prefixName({ sheet: home })) + plainName(found.name);
  }

  #outerName({ number, part }: Extract<Book, { kind: 'outer' }>, index: number): string {
    const { names, sheets } = this.#outerBook(part), found = names[index - 1];
    if (!found) return UNKNOWN;
    const home = found.sheet > 0 ? sheets[found.sheet - 1] : undefined;
    const isPlain = /^[\p{L}_\\][\p{L}\p{N}_.\\]*$/u.test(found.name);
    return prefixName({ book: String(number), ...(home !== undefined && { sheet: home }) })
      + (isPlain ? found.name : `'${found.name.replaceAll("'", "''")}'`);
  }

  // Table[[#Headers],[First]:[Last]], from PtgList: which columns there are and what of them, the table, and the columns.
  #tableText(tokens: Reader, extra: Reader): string {
    tokens.skip(2);
    const flags = tokens.u16(), number = tokens.u32(), first = tokens.u16(), last = tokens.u16();
    if (flags & ELSEWHERE && !(flags & INVALID)) skipOuterTable(extra);
    const table = flags & (ELSEWHERE | INVALID) ? undefined : (this.#tables ??= this.#readTables()).get(number);
    if (!table) return LOST;
    const columns = flags & 3, rows = ROWS[(flags >> 2) & 31] ?? [];
    const names = [first, last].slice(0, columns).map((index) => table.columns[index]);
    if (names.includes(undefined)) return LOST;
    const parts = rows.map((row) => `[#${row}]`), space = flags & SPACE_AFTER_COMMA ? ', ' : ',';
    const inner = names.map((name) => `[${name!.replace(/['#@[\]]/g, "'$&")}]`).join(':');
    const all = [...parts, ...(inner ? [inner] : [])].join(space), isOne = all.length > 0 && parts.length + columns === 1;
    return `${table.name}[${isOne ? all.slice(1, -1) : flags & SPACE_IN_BRACKETS && all ? ` ${all} ` : all}]`;
  }

  // ---- other parts ----

  #outerBook(part: string | undefined): OuterBook {
    let book = this.#outer.get(part ?? '');
    if (!book) {
      book = readOuter(part === undefined ? undefined : this.#file.data(part));
      this.#outer.set(part ?? '', book);
    }
    return book;
  }

  #readTables(): ReadonlyMap<number, Table> {
    const tables = new Map<number, Table>();
    for (const { part } of this.#sheets) {
      if (part === undefined) continue;
      for (const { type, target } of this.#file.relationships(part)) {
        const found = type === 'table' ? readTable(this.#file.data(target)) : undefined;
        if (found) tables.set(...found);
      }
    }
    return tables;
  }
}

// Of a table in another workbook, which goes by its name: whether there are columns, what of them, and the name.
const skipOuterTable = (extra: Reader): void => { extra.skip(extra.skip(3).u16() * 2); };

const SPACE_IN_BRACKETS = 0x80, SPACE_AFTER_COMMA = 0x100, INVALID = 0x1000, ELSEWHERE = 0x2000;
const ROWS: Readonly<Record<number, readonly string[]>> = {
  0x01: ['All'], 0x02: ['Headers'], 0x04: ['Data'], 0x06: ['Headers', 'Data'], 0x08: ['Totals'], 0x0c: ['Data', 'Totals'],
  0x10: ['This Row'],
};
const NOTHING = (records: Records): Reader => records.reader().sub(0);

function readName(reader: Reader): Name {
  const flags = reader.u32(), shortcut = reader.u8(), sheet = reader.u32(), name = readText(reader);
  const tokens = reader.sub(reader.u32()), extra = reader.sub(reader.u32());
  const rest = (): string | undefined => (reader.left >= 4 ? readNullable(reader) : undefined);
  const comment = rest(), isMacro = (flags & PROCEDURE) !== 0, texts = isMacro ? [rest(), rest(), rest(), rest()] : [];
  return { name, sheet: sheet === NONE ? undefined : sheet, flags, shortcut, comment, texts, tokens, extra };
}

// Only the names of sheets and of places, in their order; the values are read with the rest of the part.
function readOuter(data: Uint8Array | undefined): OuterBook {
  const sheets: string[] = [], names: { name: string; sheet: number }[] = [], records = new Records(data ?? new Uint8Array(0));
  try {
    while (records.move()) {
      const { type } = records, reader = records.reader();
      if (type === RECORD.SupTabs) for (let left = reader.u32(); left > 0; left--) sheets.push(readText(reader));
      else if (type === RECORD.SupNameStart) names.push({ name: readText(reader), sheet: 0 });
      else if (type === RECORD.SupNameBits && names.length) names.at(-1)!.sheet = reader.skip(2).u32();
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return { sheets, names };
}

function readTable(data: Uint8Array | undefined): [number, Table] | undefined {
  const columns: string[] = [], records = new Records(data ?? new Uint8Array(0));
  let id = -1, name = '';
  try {
    while (records.move()) {
      const { type } = records, reader = records.reader();
      if (type === RECORD.BeginList) {
        id = reader.skip(20).u32();
        const own = readNullable(reader.skip(40));
        name = readNullable(reader) ?? own ?? '';
      } else if (type === RECORD.BeginListCol) {
        const own = readNullable(reader.skip(24));
        columns.push(readNullable(reader) ?? own ?? '');
      }
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return id < 0 ? undefined : [id, { name, columns }];
}
