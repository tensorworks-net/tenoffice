// What formulas refer to beyond their own sheet, as lists that they have numbers from: other sheets and workbooks, names,
// and functions without a number of their own. The lists grow while formulas are written; each format stores them its way.
import { child, elements } from '../../core/package/xml.ts';
import type { NameNode, Node, TableNode } from '../formula/ast.ts';
import { tryParse } from '../formula/parse.ts';
import type { ExternalBook, Scalar, Sheet } from '../model.ts';
import { parseRange, sameName, scanPrefix, type SheetPrefix } from '../refs.ts';
import { parseExtra } from '../xlsx/extra.ts';
import { unescape } from '../xlsx/fields.ts';
import { writeFormula as fileFormula } from '../xlsx/formula.ts';
import type { Cell } from './formula/read.ts';
import { tableNode, type FoundTable } from './formula/tables.ts';
import {
  CannotWrite, numberIn, writeFormula, type FieldTarget, type ListTarget, type NameTarget, type Targets, type Tokens,
  type WriteFormulaOptions,
} from './formula/write.ts';
import { functionByName, isOf2007 } from './functions.ts';

export const WORKBOOK = -2, GONE = -1;     // instead of the number of a sheet
const OWN = '0';                           // [0]!name is the workbook's, where the sheet has one of its own by that name
const LOST = '#REF!';                      // the name of one that is gone
export const LIKE_CELL = '_xlbgnm.';       // what Excel puts before a name of another workbook or program that would be a cell

export interface LinkName {
  readonly name: string;
  readonly sheet?: string;                 // the id of the one it belongs to
  readonly formula?: string;
  readonly hidden?: boolean;
  readonly macro?: boolean;
  readonly comment?: string;
  readonly extra?: string;
  readonly isFuture?: boolean;             // a function that came after the format
}
export interface OuterBook {
  readonly target?: string;
  readonly base?: ExternalBook['base'];
  readonly kind?: ExternalBook['kind'];
  readonly sheets: { readonly name: string; readonly cells: Readonly<Record<string, Scalar>>; readonly lost?: boolean }[];
  readonly names: { readonly name: string; readonly formula?: string; readonly sheet?: string }[];
}
// `book`: 0 is the workbook itself, and 1, 2… are [1], [2]… in formulas.
export type LinkTarget = readonly [book: number | 'functions', first: number, last: number];
type Table = FoundTable & { readonly sheetIndex: number };

export interface LinkSource {
  readonly biff: 8 | 12;
  readonly sheets: readonly Pick<Sheet, 'id' | 'name' | 'tables' | 'type'>[];
  readonly names: readonly LinkName[];
  readonly externals?: readonly ExternalBook[] | undefined;
  // What stands for a name that is no name, such as that of a field in a pivot table.
  readonly special?: (name: string) => FieldTarget | undefined;
}

export class LinkRegistry {
  readonly names: LinkName[];
  readonly books: readonly OuterBook[];
  readonly functions: string[] = [];       // of add-ins
  readonly targets: LinkTarget[] = [];
  readonly #source: LinkSource;
  readonly #books: OuterBook[];
  readonly #targetNumbers = new Map<string, number>();
  readonly #tables = new Map<string, Table>();
  readonly #parsed = new Map<string, Node | undefined>();
  readonly #bySheet = new Map<number, Targets>();

  constructor(source: LinkSource) {
    const { sheets, names, externals = [] } = source;
    this.#source = source;
    this.names = [...names];
    this.books = this.#books = externals.map((book) => ({
      ...(book.target && { target: book.target }), ...(book.kind && { kind: book.kind }),
      ...(book.base && { base: book.base }), sheets: [...book.sheets],
      names: [...book.names ?? itemsOf(book)],
    }));
    sheets.forEach(({ name, tables = [] }, sheetIndex) => {
      for (const table of tables) {
        const range = parseRange(table.range);
        if (range) this.#tables.set(table.name.toLowerCase(), { table, range, sheet: { sheet: name }, sheetIndex });
      }
    });
  }

  // A formula of a sheet, as files have it, or undefined if this format has no way to say it.
  formula(text: string, sheet: number, options: WriteFormulaOptions): Tokens | undefined {
    let node = this.#parsed.get(text);
    if (!node && !this.#parsed.has(text)) {
      node = tryParse(text);
      if (text.length < 40) this.#parsed.set(text, node);
    }
    if (!node) return undefined;
    try {
      const tokens = writeFormula(node, this.#targetsOf(sheet), options);
      return tokens.tokens.length <= LONGEST_FORMULA[this.#source.biff] ? tokens : undefined;
    } catch (error) {
      if (error instanceof CannotWrite) return undefined;
      throw error;
    }
  }

  // The number of a target, which is new or was there before.
  target(book: number | 'functions', first: number, last = first): number {
    const key = `${book} ${first} ${last}`;
    let number = this.#targetNumbers.get(key);
    if (number === undefined) this.#targetNumbers.set(key, (number = this.targets.push([book, first, last]) - 1));
    return number;
  }

  // ---- finding ----

  #targetsOf(sheet: number): Targets {
    let targets = this.#bySheet.get(sheet);
    if (!targets) {
      const { biff, special } = this.#source;
      targets = {
        biff,
        sheet: (prefix) => this.#sheet(prefix),
        name: (node) => special?.(node.name) ?? this.#name(node, sheet),
        addIn: (name) => this.#function(name, sheet),
        number: (name) => {
          const info = numberIn(biff, name.replace(PREFIX, ''), this.#source.sheets[sheet]?.type === 'macro');
          return info && (biff === 12 || (!isOf2007(info.number) && !isToolPak(info.number))) ? info : undefined;
        },
        table: (node, here) => this.#table(node, here, sheet),
      };
      this.#bySheet.set(sheet, targets);
    }
    return targets;
  }

  #table(node: TableNode, here: Cell | undefined, sheet: number): Node | ListTarget {
    const found = node.table === undefined ? here && this.#tableAt(sheet, here.row, here.column)
      : this.#tables.get(node.table.toLowerCase());
    if (!found) return { type: 'error', value: '#REF!' };
    if (this.#source.biff === 8) return tableNode(node, this.#seenFrom(found, sheet), here);
    const { from, to, parts } = node;
    const [
      first, last,
    ] = [from, to].map((name) =>
      (name === undefined ? undefined : found.table.columns.findIndex((column) => sameName(column.name, name))));
    if (first === -1 || last === -1) return { type: 'error', value: '#REF!' };
    const rows = parts.reduce((sum, part) => sum | (ROWS[part] ?? 0), 0);
    return {
      sheet: this.target(0, found.sheetIndex), list: Number(found.table.id) || 0, rows,
      ...(first !== undefined && { from: first }), ...(last !== undefined && last !== first && { to: last }),
    };
  }

  #tableAt(sheet: number, row: number, column: number): Table | undefined {
    for (const found of this.#tables.values()) {
      const { top, bottom, left, right } = found.range;
      if (found.sheetIndex === sheet && row >= top && row <= bottom && column >= left && column <= right) return found;
    }
    return undefined;
  }

  #seenFrom({ table, range, sheet, sheetIndex }: Table, from: number): FoundTable {
    return { table, range, ...(sheet && sheetIndex !== from && { sheet }) };
  }

  #sheet({ book, sheet, last = sheet }: SheetPrefix): number | undefined {
    const { sheets: own } = this.#source;
    if (book === undefined || book === OWN) {
      if (sheet === LOST) return this.target(0, GONE, GONE);
      const [from, to] = [sheet, last].map((name) => own.findIndex((one) => sameName(one.name, name ?? ''))) as [number, number];
      return from < 0 || to < 0 ? undefined : this.target(0, Math.min(from, to), Math.max(from, to));
    }
    const number = this.#book(book), { sheets } = this.#books[number - 1]!;
    const [from, to] = [sheet, last].map((name = '') => {
      const at = sheets.findIndex((one) => sameName(one.name, name));
      return at >= 0 ? at : sheets.push({ name, cells: {} }) - 1;
    }) as [number, number];
    return this.target(number, Math.min(from, to), Math.max(from, to));
  }

  // A workbook by its number, or by the path that was typed.
  #book(name: string): number {
    const number = Number(name);
    if (this.#books[number - 1]) return number;
    const at = this.#books.findIndex(({ target }) => target === name);
    return at >= 0 ? at + 1 : this.#books.push({ target: name, sheets: [], names: [] });
  }

  #name({ name: bare, sheet: prefix, prefix: mark = '' }: NameNode, sheet: number): NameTarget | Node {
    const { sheets } = this.#source, name = PREFIX.test(mark) ? mark + bare : bare;
    if (prefix?.book !== undefined) return this.#outerName(prefix.book, name, prefix.sheet);
    const home = prefix?.sheet === undefined ? sheet : sheets.findIndex((one) => sameName(one.name, prefix.sheet!));
    const own = this.#nameIndex(name, sheets[home]?.id), at = own >= 0 ? own : this.#nameIndex(name, undefined);
    if (at < 0) {
      const table = this.#tables.get(name.toLowerCase());
      if (table) return tableNode({ parts: [] }, this.#seenFrom(table, sheet), undefined);
    }
    const index = at >= 0 ? at + 1
      : this.names.push({ name, ...(PREFIX.test(name) && { hidden: true, macro: true, isFuture: true }) });
    return prefix?.sheet !== undefined && home >= 0 ? { sheet: this.target(0, home), index } : { index };
  }

  #nameIndex(name: string, sheet: string | undefined): number {
    return this.names.findIndex((one) => one.sheet === sheet && sameName(one.name, name));
  }

  #outerName(book: string, name: string, sheet: string | undefined): NameTarget {
    if (book === OWN) {
      const at = this.#nameIndex(name, undefined);
      return { sheet: this.target(0, WORKBOOK), index: at >= 0 ? at + 1 : this.names.push({ name }) };
    }
    const number = this.#book(book), { names } = this.#books[number - 1]!, all = names.filter((one) => sameName(one.name, name));
    const at = names.indexOf(all.find((one) =>
      (sheet === undefined ? one.sheet === undefined : one.sheet !== undefined && sameName(one.sheet, sheet))) ?? all[0]!);
    return { sheet: this.target(number, WORKBOOK), index: at >= 0 ? at + 1 : names.push({ name, ...(sheet && { sheet }) }) };
  }

  // In BIFF8 functions of the Analysis ToolPak come from an add-in. Those that are newer than the format, which programs of
  // its time show as unknown, are names there; so are those of macros.
  #function(text: string, sheet: number): NameTarget {
    const { sheets, biff } = this.#source, split = scanPrefix(text, 0), name = split ? text.slice(split.end) : text;
    if (split?.sheet.book !== undefined) return this.#outerName(split.sheet.book, name, split.sheet.sheet);
    const info = functionByName(name.replace(PREFIX, ''));
    if (info && biff === 8 && isToolPak(info.number)) {
      const at = this.functions.indexOf(info.name);
      return { sheet: this.target('functions', WORKBOOK), index: at >= 0 ? at + 1 : this.functions.push(info.name) };
    }
    const own = PREFIX.test(name) ? name : info ? `_xlfn.${name.toUpperCase()}` : fileFormula(`${name}()`).slice(0, -2);
    const isFuture = PREFIX.test(own);
    const home = split?.sheet.sheet === undefined ? sheet : sheets.findIndex((one) => sameName(one.name, split.sheet.sheet!));
    const isElsewhere = split !== undefined && home >= 0;
    const at = [sheets[home]?.id, undefined].map((id) => this.#nameIndex(own, id)).find((index) => index >= 0);
    return {
      ...(isElsewhere && { sheet: this.target(0, home) }),
      index: at !== undefined ? at + 1 : this.names.push({ name: own, hidden: true, macro: true, ...(isFuture && { isFuture }) }),
    };
  }
}

const PREFIX = /^(?:_xlfn\.|_xlws\.|_xlpm\.|_xleta\.|_xludf\.)+/i;
const ROWS: Readonly<Record<string, number>> = { '#All': 1, '#Headers': 2, '#Data': 4, '#Totals': 8, '#This Row': 0x10 };
const LONGEST_FORMULA = { 8: 1800 * 4, 12: 16_384 } as const;
const isToolPak = (number: number): boolean => number >= 384 && number < 477;

// What another program gives is known by its names only, which are in what was kept.
function itemsOf({ extra }: ExternalBook): OuterBook['names'] {
  const root = child(parseExtra(extra), 'x:externalLink');
  const items = child(root, 'x:ddeLink', 'x:ddeItems') ?? child(root, 'x:oleLink', 'x:oleItems');
  return [...elements(items)].map(({ attributes: { name = '' } }) => ({ name: unescape(name) }));
}
