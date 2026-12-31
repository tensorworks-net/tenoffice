// Calc permits a row or column heading in a formula, in single quotes. It can mean a different range from
// a defined name spelled the same way. The headings and their values can occur after the formulas that use them.
import { applyAll } from '../../core/document/op.ts';
import { parseAddress } from '../../core/odf/addresses.ts';
import { child, elements, type XmlElement } from '../../core/package/xml.ts';
import { type FormulaPlace, rewriteFormulas } from '../edit/table-cells.ts';
import { type CellRange, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Cell, Workbook } from '../model.ts';
import { areaName, parseRange, placeOf, sameName } from '../refs.ts';
import { plainValue } from '../xlsx/strings.ts';

interface Label {
  readonly range: CellRange;
  readonly columns: boolean;
  readonly automatic?: boolean;
}

function heading(cell: Cell | undefined): string | undefined {
  const value = cell?.value;
  if (value === undefined) return undefined;
  const plain = plainValue(value);
  return typeof plain === 'string' ? plain.toLowerCase() : undefined;
}

function asArea({ range, columns, automatic }: Label, at: FormulaPlace, scalar: boolean): string | undefined {
  const { top, left } = range;
  let { bottom, right } = range;
  // An inferred total below its column or at the end of its row does not include itself.
  if (automatic && at.row !== undefined) {
    if (columns && at.column === left && at.row >= top) bottom = at.row - 1;
    if (!columns && at.row === top && at.column >= left) right = at.column - 1;
  }
  if (bottom < top || right < left) return undefined;
  // A scalar expression like 'jan' * 'feb' depends on just its own row. Do not make each an entire column.
  if (scalar && at.row !== undefined) {
    if (columns && at.row >= top && at.row <= bottom) return areaName({ from: placeOf(at.row, left, true) });
    if (!columns && at.column >= left && at.column <= right) return areaName({ from: placeOf(top, at.column, false, true) });
  }
  const from = placeOf(top, left, columns, !columns), to = placeOf(bottom, right, columns, !columns);
  return areaName({ from, ...(bottom !== top || right !== left ? { to } : {}) });
}

const QUOTED = /"(?:[^"]|"")*"|'((?:[^']|'')*)'/g;

export function withLabels(book: Workbook, body: XmlElement, wanted: ReadonlySet<string>): Workbook {
  if (!wanted.size) return book;
  const labels = book.sheets.map(() => new Map<string, Label>());
  for (const { attributes } of elements(child(body, 'table:label-ranges'), 'table:label-range')) {
    const header = parseAddress(attributes['table:label-cell-range-address']), data = parseAddress(attributes['table:data-cell-range-address']);
    if (!header?.sheet || !data || (data.sheet && !sameName(data.sheet, header.sheet))) continue;
    const home = header.sheet, sheet = book.sheets.findIndex(({ name }) => sameName(name, home));
    const headings = parseRange(header.cells), range = parseRange(data.cells), columns = attributes['table:orientation'] !== 'row';
    if (sheet < 0 || !headings || !range) continue;
    const source = book.sheets[sheet]!;
    for (const [row, column, cell] of source.grid.cells(headings)) {
      const name = heading(cell);
      if (!name || !wanted.has(name)) continue;
      const index = columns ? range.left + column - headings.left : range.top + row - headings.top;
      if (index > (columns ? range.right : range.bottom)) continue;
      const line = columns ? { left: index, right: index } : { top: index, bottom: index };
      labels[sheet]!.set(name, { columns, range: { ...range, ...line } });
    }
  }
  if (child(body, 'table:calculation-settings')?.attributes['table:automatic-find-labels'] !== 'false') {
    // Adjacent text along a row makes a column header. A lone heading identifies a row (tdf#170249).
    for (const [sheet, source] of book.sheets.entries()) {
      const known = labels[sheet]!;
      for (const [row, column, cell] of source.grid.cells()) {
        const name = heading(cell);
        if (!name || !wanted.has(name) || known.has(name)) continue;
        const columns = !!((column > 0 && heading(source.grid.cell(row, column - 1)))
          || (column + 1 < MAX_COLUMNS && heading(source.grid.cell(row, column + 1))));
        const range = columns ? { top: row + 1, bottom: MAX_ROWS - 1, left: column, right: column }
          : { top: row, bottom: row, left: column + 1, right: MAX_COLUMNS - 1 };
        known.set(name, { columns, range, automatic: true });
      }
    }
  }
  return applyAll(book, rewriteFormulas(book, (formula, at) => {
    if (at.sheet === undefined || !formula.includes("'")) return formula;
    const known = labels[at.sheet]!, cell = at.row === undefined ? undefined : book.sheets[at.sheet]!.grid.cell(at.row, at.column);
    const scalar = cell && !cell.array && !cell.dynamic && !/[():{}#@]|'\s+'/.test(formula);
    return formula.replace(QUOTED, (part: string, label: string | undefined, pos: number) => {
      if (label === undefined || formula[pos + part.length] === '!' || formula[pos - 1] === '!') return part;
      const found = known.get(label.replaceAll("''", "'").toLowerCase());
      return found ? asArea(found, at, !!scalar) ?? part : part;
    });
  }));
}
