// Finds what formulas call by name: sheets, defined names, tables, and the workbooks they link to.
import type { DefinedName, ExternalBook, SheetTable, Workbook } from '../model.ts';
import { areaName, areaOf, parseCell, parseRange, sameName, type SheetPrefix } from '../refs.ts';
import type { Node } from './ast.ts';
import { LostValues, SheetValues } from './cells.ts';
import { tryParse } from './parse.ts';
import { namedArray } from './named-array.ts';
import { type Area, contains } from './values.ts';

export interface FoundTable { readonly sheet: number; readonly table: SheetTable; readonly area: Area }
export interface FoundName { readonly definition: DefinedName; readonly node: Node }

const baseName = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1).toLowerCase();

export class Directory {
  readonly hasSheetNames: boolean;         // names that mean something else in each sheet
  readonly #workbook: Workbook;
  readonly #sheets = new Map<string, number>();
  readonly #names = new Map<string, DefinedName>(); // 'total', and for those of one sheet '3!total'
  readonly #parsed = new Map<DefinedName, Node>();
  readonly #tables = new Map<string, FoundTable>();
  readonly #external: Map<ExternalBook, number>; // where the sheets of another workbook begin
  readonly #addSheet: (values: SheetValues) => number;

  // `before`: that of the same workbook before an edit, if the values of others are already there.
  constructor(workbook: Workbook, addSheet: (values: SheetValues) => number, before?: Directory) {
    this.#workbook = workbook;
    this.#addSheet = addSheet;
    this.#external = before ? before.#external : new Map();
    this.hasSheetNames = workbook.names.some((name) => name.sheet !== undefined);
    const ids = new Map(workbook.sheets.map((sheet, index) => [sheet.id, index]));
    for (const [index, sheet] of workbook.sheets.entries()) {
      this.#sheets.set(sheet.name.toLowerCase(), index);
      for (const table of sheet.tables ?? []) {
        const range = parseRange(table.range);
        if (range) this.#tables.set(table.name.toLowerCase(), { sheet: index, table, area: { sheet: index, ...range } });
      }
    }
    for (const name of workbook.names) {
      if (name.macro) continue;
      const sheet = name.sheet === undefined ? undefined : ids.get(name.sheet);
      this.#names.set((sheet === undefined ? '' : `${sheet}!`) + keyOf(name.name), name);
    }
  }

  sheetIndex(name: string, book?: string, coordinatesOnly = false): number | undefined {
    if (book === undefined || book === '0') return this.#sheets.get(name.toLowerCase());
    const external = this.#book(book);
    if (!external) return undefined;
    // An external reference can name a workbook for which there is no cache at all.
    // ROW and COLUMN only need the coordinates and never read the missing cells.
    if (coordinatesOnly && name && !external.sheets.length && (external.kind ?? 'book') === 'book') return this.#firstSheet(external);
    const index = external.sheets.findIndex((sheet) => sheet.name.toLowerCase() === name.toLowerCase());
    return index < 0 ? undefined : this.#firstSheet(external) + index;
  }

  #book(book: string): ExternalBook | undefined {
    const books = this.#workbook.externals ?? [];
    return /^\d+$/.test(book) ? books[Number(book) - 1] : books.find(({ target }) => target !== undefined && baseName(target) === baseName(book));
  }

  // The values that were last seen in it become sheets behind those of the workbook.
  #firstSheet(external: ExternalBook): number {
    let first = this.#external.get(external);
    if (first === undefined) {
      const indices = external.sheets.map(({ cells, lost }) => {
        const values = lost ? new LostValues() : new SheetValues();
        for (const [name, value] of Object.entries(cells)) {
          const cell = parseCell(name);
          if (cell) values.set(cell.row, cell.column, value);
        }
        return this.#addSheet(values);
      });
      this.#external.set(external, (first = indices[0] ?? this.#addSheet(new LostValues())));
    }
    return first;
  }

  // `from`: the sheet that the name is used in, whose own names come first. '[0]!total' is the workbook's all the same.
  findName(name: string, from: number | undefined, { book, sheet }: SheetPrefix = {}): FoundName | undefined {
    const key = keyOf(name);
    let definition: DefinedName | undefined;
    if (book !== undefined && book !== '0') {
      const all = this.#book(book)?.names?.filter((other) => keyOf(other.name) === key) ?? [];
      const found = all.find((other) => sameName(other.sheet ?? '', sheet ?? '')) ?? all[0];
      if (found?.formula === undefined) return undefined;
      definition = { name: found.name, formula: inBook(found.formula, book) };
    } else {
      const own = sheet !== undefined ? this.sheetIndex(sheet) : book === undefined ? from : undefined;
      definition = (own === undefined ? undefined : this.#names.get(`${own}!${key}`) ?? this.#filterName(key, own)) ?? this.#names.get(key);
    }
    if (!definition) return undefined;
    let node = this.#parsed.get(definition);
    if (!node) this.#parsed.set(definition, (node = tryParse(namedArray(definition.formula, '0')) ?? { type: 'error', value: '#NAME?' }));
    return { definition, node };
  }

  // The name that files have for the range of a filter. In the model it is the filter alone that says it.
  #filterName(key: string, sheet: number): DefinedName | undefined {
    const owner = key === '_filterdatabase' ? this.#workbook.sheets[sheet] : undefined, range = parseRange(owner?.filter?.range ?? '');
    if (!owner || !range) return undefined;
    const definition = { name: key, formula: areaName(areaOf(range, true, { sheet: owner.name })) };
    this.#names.set(`${sheet}!${key}`, definition);
    return definition;
  }

  findTable(name: string): FoundTable | undefined {
    return this.#tables.get(name.toLowerCase());
  }
  tableAt(sheet: number, row: number, column: number): FoundTable | undefined {
    for (const found of this.#tables.values()) if (contains(found.area, sheet, row, column)) return found;
    return undefined;
  }
}

// Files write Print_Area as _xlnm.Print_Area.
const keyOf = (name: string): string => name.toLowerCase().replace(/^_xlnm\./, '');

// A name of another workbook says where in that workbook: 'Sheet1!$A$1' is '[1]Sheet1!$A$1' from here.
const inBook = (formula: string, book: string): string => formula.replace(/^(=?)('?)(?!\[)(?=[^!]+!)/, `$1$2[${book}]`);
