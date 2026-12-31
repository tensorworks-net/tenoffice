// SUMPRODUCT multiplies corresponding entries in order. Excel ignores logical values and rejects an empty
// cell on its own. Calc counts TRUE as one and accepts the single blank, just as it does in a larger range.
import type { CellError } from '../../model.ts';
import { type At, type Param, severalCells, toMatrix, variadicAt } from '../signature.ts';
import { type Area, heightOf, isError, Matrix, Reference, VALUE, type Value } from '../values.ts';

const factor: Param<Area | Matrix> = {
  ...severalCells,
  convert: (value, at) => {
    const area = value instanceof Reference && value.areas.length === 1 ? value.areas[0] : undefined;
    if (area && area.left === area.right && area.top < area.bottom && area.sheet < at.book.workbook.sheets.length) return area;
    return at.book.workbook.dialect === 'opendocument' ? toMatrix(value, at) : severalCells.convert(value, at);
  },
};

const number = (value: Value, calc: boolean): number | undefined =>
  typeof value === 'number' ? value : calc && value === true ? 1 : undefined;

// Whole columns need no matrices. Check earlier factors for errors even opposite a blank in the last column.
// This also waits for any pending formulas before reading their values in the second pass.
function columns({ book }: At, areas: readonly Area[], calc: boolean): number | CellError {
  const last = areas.at(-1)!, rows = heightOf(last);
  if (areas.some((area) => heightOf(area) !== rows)) return VALUE;
  let failure: CellError | undefined, total = 0;
  for (let i = 0; i < areas.length - 1; i++) {
    book.each(areas[i]!, (value) => {
      if (!isError(value)) return false;
      failure = value;
      return true;
    });
    if (failure) return failure;
  }
  book.each(last, (value, row) => {
    if (isError(value)) {
      failure = value;
      return true;
    }
    const end = number(value, calc);
    if (end === undefined) return false;
    let product = 1;
    for (let i = 0; i < areas.length - 1; i++) {
      const area = areas[i]!, term = number(book.read(area.sheet, area.top + row - last.top, area.left), calc);
      if (term === undefined) return false;
      product *= term;
    }
    total += product * end;
    return false;
  });
  return failure ?? total;
}

function arrays(matrices: readonly Matrix[], calc: boolean): number | CellError {
  const first = matrices[0]!;
  if (matrices.some((one) => one.rows !== first.rows || one.columns !== first.columns)) return VALUE;
  for (const one of matrices) {
    for (const value of one.values) if (isError(value)) return value;
    if (!one.isFull && isError(one.rest)) return one.rest;
  }
  const product = (row: number, column: number): number => {
    let result = 1;
    for (const one of matrices) {
      const term = number(one.at(row, column), calc);
      if (term === undefined) return 0;
      result *= term;
    }
    return result;
  };
  // Reconsider the width where each stored part ends. A sheet with only the first row filled paired with one
  // with only the first column filled must not make us visit every cell of the entire grid.
  let total = 0, beyond = first.size;
  for (let row = 0; row < first.rows;) {
    let width = 0, end = first.rows;
    for (const one of matrices) if (row < one.height) {
      width = Math.max(width, one.width);
      end = Math.min(end, one.height);
    }
    if (!width) break;
    beyond -= (end - row) * width;
    for (; row < end; row++) for (let column = 0; column < width; column++) total += product(row, column);
  }
  return beyond ? total + beyond * product(first.rows - 1, first.columns - 1) : total;
}

export const sumproduct = variadicAt([], factor, (at, ...factors) => {
  const calc = at.book.workbook.dialect === 'opendocument';
  if (factors.every((one): one is Area => !(one instanceof Matrix))) return columns(at, factors, calc);
  return arrays(factors.map((one) => one instanceof Matrix ? one : at.book.matrix(one)), calc);
});
