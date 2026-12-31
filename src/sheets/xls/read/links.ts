// What formulas refer to beyond their own sheet: other sheets, other workbooks with the values they had, names, and
// functions of add-ins. Since Excel 97 there is one list of these for the workbook; before, each sheet had its own, with
// a record for every sheet that is referred to.
import { setEntry } from '../../../core/entries.ts';
import { serialize, xml } from '../../../core/package/xml.ts';
import type { DefinedName, ExternalBook, Scalar, Sheet } from '../../model.ts';
import { cellName, parseCell, prefixName, sameName } from '../../refs.ts';
import { Reader } from '../../../core/ole/biff/bytes.ts';
import { functionByName } from '../../biff/functions.ts';
import { LIKE_CELL } from '../../biff/links.ts';
import { IS_MACRO, nameAttributes, XLS_NAMES } from '../../biff/macro-names.ts';
import { nameAt } from '../../biff/pivot-names.ts';
import { OWN_BOOK, plainName, readFormula, type Cell, type Links } from '../../biff/formula/read.ts';
import { cellError } from '../../../core/ole/biff/values.ts';
import { inName } from '../../formula/rewrite.ts';
import { BUILTIN_NAMES } from '../names.ts';
import { programLink, readPath } from '../paths.ts';
import { RECORD } from '../../../core/ole/biff/records.ts';
import { attempt, type Context, type Handlers } from './context.ts';

const LOST = '#REF!';

interface OuterSheet {
  readonly name: string;
  readonly cells: Record<string, Scalar>;
  lost?: boolean;
}
interface OuterName {
  readonly name: string;
  readonly formula?: string;
  readonly sheet?: string;
  readonly reference?: string;             // what it stands for, if it is none that anybody gave
}
// Another workbook as the model has it.
interface Outer extends ExternalBook {
  readonly sheets: OuterSheet[];
  readonly names: OuterName[];
}
interface Book {
  readonly kind: 'own' | 'same' | 'functions' | 'outer' | 'program' | 'unused';
  readonly number?: number;                // in formulas: [1]
  readonly sheets: OuterSheet[];
  readonly names: OuterName[];             // as formulas number them
}
// What a number in a formula leads to.
interface Target {
  readonly book: Book;
  readonly first: number;                  // sheet; -1: gone, -2: the workbook
  readonly last: number;
}

interface NameRecord {
  readonly name: string;
  readonly sheet: number;                  // from 1; 0: known everywhere
  readonly reader: LinkReader;             // that of its sheet, which knows what its formula refers to
  readonly flags: number;
  readonly shortcut: number;               // of a macro
  readonly formula: (links: Links) => string;
  comment?: string;
}

// In Excel 3 and 4, formulas with a link to a cell go through hidden names that begin with this and are for that cell.
const LINK = '\x01';
const FILTER = '_xlnm._FilterDatabase';
const placeIn = (formula: string): string => formula.slice(formula.lastIndexOf('!') + 1).replaceAll('$', '');
const HIDDEN = 1, BUILTIN = 0x20;

export class LinkReader {
  readonly #context: Context;
  readonly #sheetNames: readonly string[];
  readonly #names: NameRecord[] = [];
  readonly #taken = new Set<string>();     // names, with their sheet
  readonly #externals: Outer[] = [];
  readonly #books: Book[] = [];            // in the order of their records
  #targets: Target[] = [];
  #home = -1;
  #before = 0;                             // names of sheets before this one, which it does not count
  #current = -1;                           // the sheet whose cached cells follow

  // `sheetNames` may fill up while names and formulas are not read yet.
  constructor(context: Context, sheetNames: readonly string[], outer?: LinkReader) {
    this.#context = context;
    this.#sheetNames = sheetNames;
    if (outer) {
      this.#names = outer.#names;
      this.#taken = outer.#taken;
      this.#externals = outer.#externals;
    }
  }

  // For a sheet of a workbook from before Excel 97. Before Excel 5 it has its own names too.
  ofSheet(index: number): LinkReader {
    const { biff } = this.#context;
    if (biff === 8) return this;
    const links = new LinkReader(this.#context, this.#sheetNames, this);
    links.#home = index;
    if (biff < 5) links.#before = this.#names.length;
    return links;
  }

  readonly handlers: Handlers = {
    [RECORD.SupBook]: (reader) => {
      this.#current = -1;
      this.#books.push(this.#readBook(reader));
    },
    [RECORD.ExternSheet]: (reader) => {
      if (this.#context.biff < 8) return this.#readOldTarget(reader);
      const count = Math.min(reader.u16(), Math.floor(reader.left / 6));
      for (let i = 0; i < count; i++) {
        const book = this.#books[reader.u16()], first = reader.i16(), last = reader.i16();
        this.#targets.push({ book: book ?? UNUSED, first, last });
      }
    },
    [RECORD.ExternName]: (reader) => {
      const book = this.#recent();
      if (!book) return;
      const name = this.#readOuterName(reader, book);
      book.names.push(name);
      if (book.number === undefined || name.reference !== undefined) return;
      const { names } = this.#externals[book.number - 1]!;
      if (!names.some((one) => one.name === name.name && one.sheet === name.sheet)) names.push(name);
    },
    [RECORD.XCT]: (reader) => {
      const isLost = reader.i16() < 0;
      this.#current = reader.left >= 2 ? reader.u16() : this.#targets.at(-1)?.first ?? -1;
      const sheet = this.#recent()?.sheets[this.#current];
      if (sheet) {
        if (isLost) sheet.lost = true;
        else delete sheet.lost;
      }
    },
    [RECORD.CRN]: (reader) => {
      const last = reader.u8(), first = reader.u8(), row = reader.u16();
      const cells = this.#recent()?.sheets[this.#current]?.cells;
      for (let column = first; column <= last && cells; column++) {
        const value = this.#readValue(reader);
        if (value !== undefined) setEntry(cells, cellName(row, column), value);
      }
    },
    [RECORD.Lbl]: (reader) => this.#names.push(this.#readName(reader)),
    [RECORD.NameCmt]: (reader) => {
      const nameLength = reader.skip(12).u16(), length = reader.u16();
      const name = this.#context.text.characters(reader, nameLength), record = this.#names.at(-1);
      if (record && nameLength && record.name.endsWith(name)) record.comment = this.#context.text.characters(reader, length);
    },
  };

  // How formulas in a sheet find what they refer to. The same goes for names that are known in one sheet only.
  links(sheet: number): Links {
    const { biff, text } = this.#context;
    const texts = new Map<Target, string>();
    const target = (tokens: Reader): Target | undefined => {
      if (biff === 8) return this.#targets[tokens.u16()];
      const index = tokens.i16();
      if (index >= 0) {
        tokens.skip(12);
        return this.#targets[index - 1];
      }
      const first = tokens.skip(8).i16(), last = tokens.i16();
      return { book: OWN, first, last };
    };
    return {
      biff,
      text: (tokens) => text.short(tokens),
      sheet: (tokens) => {
        const to = target(tokens);
        if (!to) return LOST;
        let prefix = texts.get(to);
        if (prefix === undefined) texts.set(to, (prefix = this.#prefix(to)));
        return prefix;
      },
      field: nameAt,
      name: (tokens) => {
        const name = this.#names[this.#before + tokens.u16() - 1];
        tokens.skip(NAME_REST[biff]);
        return name ? this.#nameText(name, sheet) : '#NAME?';
      },
      other: (number) => {
        const to = this.#targets[number - 1];
        return {
          prefix: to ? this.#prefix(to) : LOST,
          name: (tokens) => {
            const id = tokens.u16();
            tokens.skip(NAME_REST[biff]);
            return to?.book.kind === 'own' || to?.book.kind === 'same' ? this.#ownName(id, sheet) : this.#outerName(to, id);
          },
        };
      },
      externalName: (tokens) => {
        if (biff < 8) {
          const index = tokens.i16(), to = this.#targets[Math.abs(index) - 1], id = tokens.skip(8).u16();
          tokens.skip(12);
          return index < 0 && to?.book.kind !== 'functions' ? this.#ownName(id, sheet) : this.#outerName(to, id);
        }
        const to = this.#targets[tokens.u16()], id = tokens.u16();
        tokens.skip(2);
        return to?.book.kind === 'own' ? this.#ownName(id, sheet) : this.#outerName(to, id);
      },
    };
  }

  // The formula in `size` bytes, with what belongs to it behind them.
  formula(reader: Reader, size: number, links: Links, cell?: Cell, wraps = false, extraAt?: number): string {
    const tokens = reader.sub(size), extra = extraAt === undefined ? reader : new Reader(reader.data, extraAt, reader.end);
    return readFormula(tokens, extra, links, cell, wraps);
  }

  names(sheets: readonly Pick<Sheet, 'id' | 'name' | 'filter' | 'tables'>[]): DefinedName[] {
    const isOld = this.#context.biff < 5, isBound = isOld && sheets.length > 1; // each sheet was a file once
    const seen = new Set<string>();        // formulas would only ever find the first of two
    const tables = new Set(sheets.flatMap(({ tables: own = [] }) => own.map(({ name }) => name.toLowerCase())));
    return this.#names.flatMap((record): DefinedName[] => {
      const { name, flags, shortcut, comment, reader } = record, number = isBound ? reader.#home + 1 : record.sheet;
      const sheet = sheets[number - 1]?.id;
      if (!name || name.startsWith(LINK) || (number > 0 && sheet === undefined)) return [];
      if (plainName(name) !== name) return []; // a function that is newer than the format, or what one names
      if (seen.size === seen.add(scoped(name, sheet)).size) return [];
      const links = reader.links(number - 1);
      const formula = attempt(this.#context, 'The formula of a name is damaged', name, () =>
        inName(record.formula(links), isOld ? sheets[isBound ? reader.#home : 0]?.name : undefined));
      // Where a filter is, is said by the filter
      if (name === FILTER && formula && placeIn(formula) === sheets[number - 1]?.filter?.range) return [];
      if (formula === '' && tables.has(name.toLowerCase())) return []; // what Excel puts there for a table without brackets
      const more = isOld ? {} : nameAttributes(flags, shortcut, XLS_NAMES);
      return [{
        name, formula: formula || (formula === undefined || flags & BUILTIN ? LOST : '#NAME?'),
        ...(sheet !== undefined && { sheet }),
        ...(flags & HIDDEN && { hidden: true }), ...(comment && { comment }),
        ...(flags & IS_MACRO && { macro: true }),
        ...(Object.values(more).some(Boolean) && { extra: serialize(xml('x:definedName', more)) }),
      }];
    });
  }

  // Where the filter of a sheet is.
  filterRange(sheet: number): string | undefined {
    const name = this.#names.find((one) => one.sheet === sheet + 1 && one.name === FILTER)
      ?? this.#names.find((one) => one.sheet === 0 && one.name === FILTER);
    const formula = name
      && attempt(this.#context, 'The range of a filter is damaged', undefined, () => name.formula(this.links(sheet)));
    return formula ? placeIn(formula) : undefined;
  }

  get externals(): readonly ExternalBook[] { return this.#externals; }

  // ---- books ----

  // A workbook or a program that formulas number.
  #outer(kind: 'outer' | 'program', target: string, sheetNames: readonly string[], more: Pick<ExternalBook, 'kind' | 'base'> = {}): Book {
    // A SupBook names all the sheets. Only an XCT supplies a cache,
    // including an explicitly empty one with zero CRN records.
    const sheets = sheetNames.map((name) => ({ name, cells: {}, lost: true }));
    this.#externals.push({ ...(target && { target }), sheets, names: [], ...more });
    return { kind, number: this.#externals.length, sheets, names: [] };
  }

  #readBook(reader: Reader): Book {
    const count = reader.u16(), length = reader.u16();
    if (length === 0x0401) return OWN;
    if (length === 0x3a01) return { kind: 'functions', sheets: [], names: [] };
    const { text } = this.#context, path = text.characters(reader, length), program = programLink(path);
    if (path === '\0') return SAME;
    if (path === ' ') return UNUSED;
    if (program) return this.#outer('program', program.join('|'), [], { kind: 'dde' });
    const names: string[] = [];
    for (let i = 0; i < count && reader.left > 2; i++) names.push(text.long(reader));
    const { target, base } = readPath(path);
    return this.#outer('outer', target, names, base ? { base } : {});
  }

  // Before Excel 97: a sheet of this or of another workbook.
  // The book that the records now are about.
  #recent(): Book | undefined { return this.#context.biff < 8 ? this.#targets.at(-1)?.book : this.#books.at(-1); }

  #readOldTarget(reader: Reader): void {
    const { biff, text } = this.#context, length = reader.u8(), kind = reader.left ? reader.data[reader.at] : 0;
    if (kind === 3) { // its length does not count what marks it
      const name = text.characters(reader.skip(1), Math.min(length, reader.left)), sheet = this.#sheetNames.indexOf(name);
      this.#targets.push({ book: OWN, first: sheet, last: sheet });
      return;
    }
    const path = text.characters(reader, Math.min(length, reader.left)), program = programLink(path);
    if (path === ':') this.#targets.push({ book: { kind: 'functions', sheets: [], names: [] }, first: -2, last: -2 });
    else if (!path || path === '\0' || path === '\x02') this.#targets.push({ book: SAME, first: -2, last: -2 });
    else if (path === '\x04') this.#targets.push({ book: OWN, first: -2, last: -2 });
    else if (program) {
      this.#targets.push({ book: this.#outer('program', program.join('|'), [], { kind: 'dde' }), first: -2, last: -2 });
    } else {
      // A workbook from before Excel 5 is one sheet, which now goes by the name of the file
      const { target, base, sheet = biff < 5 ? baseName(target) : '' } = readPath(path);
      const at = this.#externals.findIndex((book) => book.target === target && book.base === base && !book.kind);
      const found = this.#externals[at];
      const book: Book = found ? { kind: 'outer', number: at + 1, sheets: found.sheets, names: [] }
        : this.#outer('outer', target, [], base ? { base } : {});
      let index = book.sheets.findIndex(({ name }) => name === sheet);
      if (index < 0) index = book.sheets.push({ name: sheet, cells: {} }) - 1;
      this.#targets.push({ book, first: index, last: index });
    }
  }

  #readValue(reader: Reader): Scalar | undefined {
    const type = reader.u8(), { biff, text } = this.#context;
    if (type === 1) return reader.f64();
    if (type === 2) return biff === 8 ? text.long(reader) : text.short(reader);
    const value = reader.u8();
    reader.skip(7);
    return type === 4 ? value !== 0 : type === 0x10 ? cellError(value) : undefined;
  }

  #prefix({ book, first, last }: Target): string {
    if (book.kind === 'same') return '';
    if (book.kind === 'unused' || book.kind === 'functions' || first === -1 || last === -1) return LOST;
    const names = book.kind === 'own' ? this.#sheetNames : book.sheets.map(({ name }) => name);
    const number = book.number === undefined ? {} : { book: String(book.number) };
    if (first < 0) return book.number === undefined ? '' : prefixName(number);
    const from = names[first], to = names[last];
    if (from === undefined || to === undefined) return LOST;
    return prefixName({ ...number, ...(from && { sheet: from }), ...(last !== first && { last: to }) });
  }

  // ---- names ----

  #nameText({ name, sheet, formula }: NameRecord, from: number): string {
    if (name.startsWith(LINK)) return formula({ ...NOTHING, biff: this.#context.biff });
    const home = sheet > 0 && sheet !== from + 1 ? this.#sheetNames[sheet - 1] : undefined;
    return (home === undefined ? '' : prefixName({ sheet: home })) + plainName(name);
  }

  #ownName(id: number, sheet: number): string {
    const name = this.#names[this.#before + id - 1];
    if (!name) return '#NAME?';
    const isHidden = sheet >= 0 && name.sheet === 0
      && this.#names.some((one) => one.sheet === sheet + 1 && sameName(one.name, name.name));
    return isHidden ? OWN_BOOK + plainName(name.name) : this.#nameText(name, sheet);
  }

  #outerName(to: Target | undefined, id: number): string {
    const name = to?.book.names[id - 1];
    if (!to || !name) return '#NAME?';
    if (name.reference !== undefined) return this.#prefix(to) + name.reference;
    if (to.book.kind === 'functions') return functionByName(name.name.toUpperCase())?.name ?? plainName(name.name); // some programs write them small
    if (to.book.kind !== 'outer' && to.book.kind !== 'program') return plainName(name.name);
    return prefixName({ book: String(to.book.number), ...(name.sheet && { sheet: name.sheet }) })
      + (/^[\p{L}_\\][\p{L}\p{N}_.\\]*$/u.test(name.name) ? name.name : `'${name.name.replaceAll("'", "''")}'`);
  }

  #readOuterName(reader: Reader, book: Book): Book['names'][number] {
    const { biff, text } = this.#context, flags = biff === 2 ? 0 : reader.u16();
    if (biff < 5) {
      const name = text.short(reader), size = name.startsWith(LINK) && reader.left > 2 ? reader.u16() : 0;
      if (flags & 1 && name.length === 1) return { name: builtinName(name) };
      return { name, ...(size && { reference: this.formula(reader, size, { ...NOTHING, biff }) }) };
    }
    const sheet = reader.u16();
    let name = text.short(reader.skip(2));
    if (flags & 1 && name.length === 1) name = builtinName(name);
    else if (book.number !== undefined && parseCell(name)) name = LIKE_CELL + name;
    if (book.kind !== 'outer') return { name };
    const formula = biff === 8 && reader.left > 2 && reader.u16() > 0 ? outerReference(reader, book) : undefined;
    const home = sheet > 0 ? book.sheets[sheet - 1]?.name : undefined;
    return { name, ...(formula && { formula }), ...(home && { sheet: home }) };
  }

  #readName(reader: Reader): NameRecord {
    const { biff, text } = this.#context;
    const flags = biff === 2 ? (reader.sub(2).u8() & 2 ? IS_MACRO : 0) : reader.u16();
    const shortcut = reader.u8(), length = reader.u8(), size = biff === 2 ? reader.u8() : reader.u16();
    const sheet = biff < 5 ? 0 : reader.skip(2).u16();
    if (biff >= 5) reader.skip(4);
    const given = text.characters(reader, length);
    const name = flags & BUILTIN && given.length === 1 ? builtinName(given)
      : !(flags & IS_MACRO) && parseCell(given) ? this.#notCell(given, sheet) : given;
    this.#taken.add(scoped(name, sheet));
    return {
      name, sheet, reader: this, flags, shortcut,
      formula: (links) => (size ? this.formula(new Reader(reader.data, reader.at, reader.end), size, links) : ''),
    };
  }

  // In the wider sheets of today a name such as TAX2024 is a cell. Excel puts a line in front of it too, or more of them
  // if that one is taken.
  #notCell(name: string, sheet: number): string {
    do name = `_${name}`; while (this.#taken.has(scoped(name, sheet)));
    return name;
  }
}

const scoped = (name: string, sheet: number | string | undefined): string => `${sheet ?? ''} ${name.toLowerCase()}`;

const OWN: Book = { kind: 'own', sheets: [], names: [] }, SAME: Book = { kind: 'same', sheets: [], names: [] };
const UNUSED: Book = { kind: 'unused', sheets: [], names: [] };
const NAME_REST = { 2: 5, 3: 8, 4: 8, 5: 12, 8: 2 } as const; // bytes behind the number of a name in a token

const builtinName = (character: string): string =>
  `_xlnm.${BUILTIN_NAMES[character.charCodeAt(0)] ?? `Name_${character.charCodeAt(0)}`}`;

// Names of other workbooks are of a place there or of an error (ExtNameParsedFormula).
function outerReference(reader: Reader, book: Book): string | undefined {
  const token = reader.u8() & 0x1f, isArea = token === 0x1b;
  if (token !== 0x1a && !isArea) return undefined;
  const first = reader.i16(), last = reader.i16(), names = book.sheets.map(({ name }) => name), sheet = names[first];
  const end = names[last];
  if (sheet === undefined) return undefined;
  const place = new Reader(reader.data, reader.at, reader.end), tokens = place.sub(isArea ? 8 : 4);
  return readFormula(withToken(isArea ? 0x3b : 0x3a, tokens), place, {
    ...NOTHING, sheet: () => prefixName({ sheet, ...(end !== undefined && last !== first && { last: end }) }),
  });
}
const baseName = (path: string): string =>
  path.replace(/%(?:20|25|23)/g, decodeURIComponent).replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');
const withToken = (token: number, rest: Reader): Reader => new Reader(Uint8Array.of(token, ...rest.bytes(rest.left)));
const NOTHING: Links = { biff: 8, sheet: () => LOST, name: () => '#NAME?', externalName: () => '#NAME?', text: () => '' };
