// What showing a sheet needs that is not in the workbook.
import type { PageEnvironment } from '../../core/paint/pages.ts';
import type { PaintEnvironment } from '../../core/drawing/paint/environment.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import type { CellAddress } from '../formula/calculation.ts';
import type { Area, Matrix, Value } from '../formula/values.ts';
import type { CellRange } from '../grid.ts';
import type { CellValue, PageSetup, Scalar, Sheet, Workbook } from '../model.ts';
import { memoize } from './memo.ts';
import type { Paper } from './sizes.ts';

export interface SheetEnvironment extends PageEnvironment, Pick<PaintEnvironment, 'images'> {
  readonly cells?: CellSource;             // a `Calculation`. Absent: what the file has, and no formulas in conditional formats
  readonly locale?: string;                // of numbers and dates: 'de-DE'. Default 'en-US'
  readonly paper?: Paper;                  // what rows and columns measure in `pages`. Absent: what Excel makes of them
  // A printer can substitute another paper but keep the page breaks. For each sheet id, the original
  // printable area in points (after margins and edges) and the scale used to choose the breaks.
  readonly paginateFor?: ReadonlyMap<string, { readonly width: number; readonly height: number; readonly scale: number }>;
  // Room in points reserved inside the margins for the edges of the grid. When choosing a
  // scale the printer also reserves `extra` in each direction without repeated titles.
  readonly printEdges?: (page: PageSetup) => { readonly width: number; readonly height: number; readonly extra: number } | undefined;
  readonly pageCount?: number | string;    // what headers say for the number of pages: the one of an earlier run, or '?' for now. Absent: they are counted, which the first page waits for
  readonly emptyPages?: boolean;           // that come before others with something on them. Absent: Excel prints them, LibreOffice does not
}

// Where values come from. `Calculation` is one.
export interface CellSource {
  value(sheet: number, row: number, column: number): Scalar | undefined;
  evaluate(formula: string, at: CellAddress, base?: CellAddress): Value | Matrix;
  filled(sheet: number, row: number, column: number): CellRange | undefined;
  remember<T>(area: Area, what: string, make: () => T): T; // for as long as no value in the area changes
}

export const plainValue = (value: CellValue | undefined): Scalar | undefined => (isRichText(value) ? plainText(value) : value);

// The values as the file has them.
const cellsOfFile = memoize((sheets: readonly Sheet[]): CellSource => {
  const remembered = new Map<string, { readonly grid: object | undefined; readonly value: unknown }>();
  return {
    value: (sheet, row, column) => plainValue(sheets[sheet]?.grid.cell(row, column)?.value),
    evaluate: () => null,
    filled(sheet, row, column) {
      void [sheet, row, column];
      return undefined;
    },
    remember<T>(area: Area, what: string, make: () => T): T {
      const key = `${what}:${area.sheet}:${area.top}:${area.left}:${area.bottom}:${area.right}`, grid = sheets[area.sheet]?.grid;
      const known = remembered.get(key);
      if (known && known.grid === grid) return known.value as T;
      const value = make();
      remembered.set(key, { grid, value });
      return value;
    },
  };
});

export const cellsOf = (workbook: Workbook, environment: Pick<SheetEnvironment, 'cells'>): CellSource => environment.cells ?? cellsOfFile(workbook.sheets);
