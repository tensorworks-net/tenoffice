// Other workbooks that formulas look into. OpenDocument has their addresses in the formulas, 'file:///x.ods'#$Sheet1.A1, and
// what their cells last held in tables with such names; in the model they are a list, and formulas say [1]Sheet1!A1.
import { setEntry } from '../../core/entries.ts';
import type { ExternalBook, Scalar } from '../model.ts';
import type { Grid } from '../grid.ts';
import { cellName, parseCell, prefixName } from '../refs.ts';
import { plainValue } from '../xlsx/strings.ts';
import { usesTypedInputs } from './arguments.ts';
import { fromOpenFormula } from '../formula/openformula.ts';

// The table's name: 'file:///x.ods'#Sheet1
export const EXTERNAL = /^'((?:[^']|'')*)'#\$?(.*)$/s;
const IN_FORMULA = /"[^"]*"|(?<!')'((?:[^'[]|'')*)\[((?:[^'\]]|'')+)\]((?:[^']|'')*)'!|(?<![\w\]])\[([^[\]'"]{1,1000})\]([^\]'"!,;()\s]*)!/g;

export class Books {
  readonly #found = new Map<string, { readonly number: number; readonly sheets: { readonly name: string; readonly cells: Record<string, Scalar> }[] }>();
  hasCellNames = false;
  usesTypedInputs = false;
  readonly labels = new Set<string>();
  readonly names = new Set<string>();
  readonly emptyArrays = new Set<string>();

  // Names are declared after the rows. As Excel does when reading ODS,
  // distinguish a name like MIN1 from a real cell until we know its definition.
  readonly #nameOf = (text: string): string => {
    if (text.startsWith("'") && text.endsWith("'")) {
      this.labels.add(text.slice(1, -1).replaceAll("''", "'").toLowerCase());
      return text;
    }
    const part = /(?:^|!)([A-Z]{1,3}\d{1,7})$/i.exec(text)?.[1];
    if (!part || !parseCell(part)) {
      if (!text.includes('!')) this.names.add(text.toLowerCase());
      return text;
    }
    this.hasCellNames = true;
    return text.slice(0, -part.length) + '_xlnm.' + part;
  };

  #of(target: string): { readonly number: number; readonly sheets: { readonly name: string; readonly cells: Record<string, Scalar> }[] } {
    let book = this.#found.get(target);
    if (!book) this.#found.set(target, (book = { number: this.#found.size + 1, sheets: [] }));
    return book;
  }

  // A formula of the file in our grammar.
  formula(source: string): string {
    const formula = fromOpenFormula(source.replaceAll('#ref!', '#REF!'), this.#nameOf); // so LibreOffice writes names that lead nowhere
    this.usesTypedInputs ||= usesTypedInputs(formula);
    return source.includes("'#") ? formula.replace(IN_FORMULA, (all, folder = '', quoted?: string, after?: string, plain?: string, rest = after ?? '') => {
      const name = quoted ?? plain;
      if (name === undefined) return all;
      const [sheet = '', last] = rest.replaceAll("''", "'").split(':');
      return prefixName({ book: String(this.#of((folder + name).replaceAll("''", "'")).number), ...(sheet && { sheet }), ...(last && { last }) });
    }) : formula;
  }

  // What the cells of a sheet in another book last held.
  remember(tableName: string, grid: Grid): void {
    const [, target = '', name = ''] = EXTERNAL.exec(tableName) ?? [], cells: Record<string, Scalar> = {};
    let count = 0;
    for (const [row, column, { value }] of grid.cells()) if (value !== undefined && count++ < 1_000_000) setEntry(cells, cellName(row, column), plainValue(value));
    this.#of(target.replaceAll("''", "'")).sheets.push({ name, cells });
  }

  result(): readonly ExternalBook[] {
    return [...this.#found].map(([target, { sheets }]) => ({ target, sheets }));
  }
}
