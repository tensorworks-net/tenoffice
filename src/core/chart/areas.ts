// Areas of cells, as a chart's formulas name them.
export interface Area {
  readonly sheet: string;
  readonly row: number;                             // from 0
  readonly column: number;
  readonly rows: number;
  readonly columns: number;
}

export const columnName = (column: number): string => (column < 26 ? '' : columnName(Math.floor(column / 26) - 1)) + String.fromCharCode(65 + (column % 26));
export const columnOf = (letters: string): number => [...letters.toUpperCase()].reduce((all, letter) => all * 26 + letter.charCodeAt(0) - 64, 0) - 1;
export const nameOf = (row: number, column: number): string => `${columnName(column)}${row + 1}`;

// 'Sheet1!$A$2:$B$9'. Undefined for anything that is not one area on a sheet of the same workbook.
export function areaOf(formula: string | undefined): Area | undefined {
  const found = /^=?(?:'((?:[^'[\]]|'')+)'|([^\s'!,()[\]]+))!\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?$/i.exec(formula?.trim() ?? '');
  if (!found) return undefined;
  const [, quoted, plain, left, top, right = left, bottom = top] = found, columns = [columnOf(left!), columnOf(right!)].sort((a, b) => a - b), rows = [Number(top) - 1, Number(bottom) - 1].sort((a, b) => a - b);
  return { sheet: quoted?.replaceAll("''", "'") ?? plain!, row: rows[0]!, column: columns[0]!, rows: rows[1]! - rows[0]! + 1, columns: columns[1]! - columns[0]! + 1 };
}

export function formulaOf({ sheet, row, column, rows, columns }: Area): string {
  const name = /^[\p{L}_][\p{L}\d_.]*$/u.test(sheet) && !/^([A-Z]{1,3}\d+|R\d*C\d*|R|C)$/i.test(sheet) ? sheet : `'${sheet.replaceAll("'", "''")}'`;
  const from = `$${columnName(column)}$${row + 1}`, to = `$${columnName(column + columns - 1)}$${row + rows}`;
  return `${name}!${from}${from === to ? '' : `:${to}`}`;
}
