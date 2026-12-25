// Where the series of a chart have their values in files from before OpenOffice 3. There the chart says only which cells
// all of it is from, and which of them are labels, and the series are its columns or its rows one after the other. The
// table in the chart has the same with labels in its first row and column always.
import { parseAddress } from './addresses.ts';
import type { Attributes } from './values.ts';

export interface SeriesSource {
  readonly name?: string;                  // addresses
  readonly values: string;
}
export interface ChartSources {
  readonly categories: string | undefined;
  readonly series: (index: number) => SeriesSource;
}

interface Block { readonly sheet: string; readonly top: number; readonly left: number; readonly bottom: number; readonly right: number; readonly names: boolean; readonly categories: boolean }

export const columnOf = (letters: string): number => [...letters.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
const lettersOf = (column: number): string => (column >= 26 ? lettersOf(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + (column % 26));

// `area`: what the plot area says. `rows` and `columns` are of the table in the chart, and `linked` charts can have cells
// of the document.
export function sourcesOf(area: Attributes, inRows: boolean, { rows, columns }: { readonly rows: number; readonly columns: number }, linked: boolean): ChartSources {
  const block = (linked ? blockOf(area) : undefined) ?? { sheet: 'local-table', top: 0, left: 0, bottom: rows - 1, right: columns - 1, names: true, categories: true };
  const { sheet, top, left, names, categories } = block;
  // Of the names and the categories one goes across, and the other down.
  const firstRow = top + Number(inRows ? categories : names), firstColumn = left + Number(inRows ? names : categories);
  const address = (row: number, column: number, lastRow = row, lastColumn = column): string =>
    `${quoted(sheet)}.$${lettersOf(column)}$${row + 1}${lastRow === row && lastColumn === column ? '' : `:.$${lettersOf(lastColumn)}$${lastRow + 1}`}`;
  return {
    categories: !categories ? undefined : inRows ? address(top, firstColumn, top, block.right) : address(firstRow, left, block.bottom, left),
    series: (index) => (inRows
      ? { ...(names && { name: address(firstRow + index, left) }), values: address(firstRow + index, firstColumn, firstRow + index, block.right) }
      : { ...(names && { name: address(top, firstColumn + index) }), values: address(firstRow, firstColumn + index, block.bottom, firstColumn + index) }),
  };

  function blockOf(said: Attributes): Block | undefined {
    const range = parseAddress(said['table:cell-range-address']), match = /^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/i.exec(range?.cells ?? ''), labels = said['chart:data-source-has-labels'] ?? 'none';
    if (!match || range?.sheet === undefined || range.lastSheet !== undefined) return undefined;
    const inRow = labels === 'row' || labels === 'both', inColumn = labels === 'column' || labels === 'both';
    return {
      sheet: range.sheet, top: Number(match[2]) - 1, left: columnOf(match[1]!), bottom: Number(match[4]) - 1, right: columnOf(match[3]!),
      names: inRows ? inColumn : inRow, categories: inRows ? inRow : inColumn,
    };
  }
}

const quoted = (sheet: string): string => (/^[\p{L}_][\p{L}\p{N}_-]*$/u.test(sheet) ? sheet : `'${sheet.replaceAll("'", "''")}'`);
