// Workbooks with the results of their formulas in them. While someone works on a workbook these are in its `Calculation`
// alone; whoever reads its file without calculating (a preview, a script, a program that trusts what it finds) needs them
// in the cells, and what charts show in the charts.
import type { Chart } from '../../core/chart/model.ts';
import { applyAll, type Op } from '../../core/document/op.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { equal } from '../../core/equal.ts';
import { isRichText } from '../../core/text/text.ts';
import type { CellRange, Grid } from '../grid.ts';
import type { Shown } from '../layout/area-values.ts';
import { withCells } from '../layout/chart-data.ts';
import type { Cell, SheetDrawing, Workbook } from '../model.ts';
import { cellName, parseRange, rangeName } from '../refs.ts';
import { Calculation } from './calculation.ts';

// Calculates what has no result yet, or with `all` everything. Pivot tables that have never been worked out are too.
export async function calculate(workbook: Workbook, options: { readonly all?: boolean } = {}): Promise<Workbook> {
  const calculation = new Calculation(workbook, options);
  await calculation.finish();
  const isNew = workbook.sheets.some(({ pivots }) => pivots?.some(({ body, cache }) => !body && cache !== undefined));
  return isNew
    ? withPivots(workbook, calculation, (await import('../pivots/results.ts')).refreshNew)
    : withResults(workbook, calculation);
}

// What Excel does on Refresh All: pivot tables are worked out from their data as it is now, and then what is of them.
export async function refreshPivots(workbook: Workbook): Promise<Workbook> {
  const calculation = new Calculation(workbook);
  await calculation.finish();
  return withPivots(workbook, calculation, (await import('../pivots/results.ts')).refreshAll);
}

async function withPivots(
  workbook: Workbook, calculation: Calculation,
  refresh: (workbook: Workbook, calculation: Calculation) => Promise<readonly Op[]>,
): Promise<Workbook> {
  const ops = await refresh(workbook, calculation),
    whole = applyAll(workbook, ops);
  calculation.update(whole, ops);
  await calculation.finish();
  return withResults(whole, calculation);
}

// The same for a workbook that has its calculation, before it is saved. Has to be the one that the calculation is of.
export function withResults(workbook: Workbook, calculation: Calculation): Workbook {
  let sheets = workbook.sheets.map((sheet, index) => {
    const grid = gridWith(sheet.grid, index, calculation);
    return grid === sheet.grid ? sheet : { ...sheet, grid };
  });
  sheets = sheets.map((sheet, index) => {
    const drawings = sheet.drawings?.map((item): SheetDrawing => {
      const drawing = withCharts(item.drawing, (chart) =>
        withCells(chart, { workbook, sheet: index, cells: calculation, geometry: (other) => shownIn(workbook, other) }),
      );
      return drawing === item.drawing ? item : { ...item, drawing };
    });
    return drawings?.some((item, i) => item !== sheet.drawings![i]) ? { ...sheet, drawings } : sheet;
  });
  return sheets.some((sheet, i) => sheet !== workbook.sheets[i]) ? { ...workbook, sheets } : workbook;
}

function gridWith(grid: Grid, sheet: number, calculation: Calculation): Grid {
  const changes: [row: number, column: number, cell: Cell | null][] = [], emptied: CellRange[] = [];
  const put = (row: number, column: number, cell: Cell, next: Cell): void => {
    if (!equal(cell, next)) changes.push([row, column, next]);
  };
  grid.eachFormula((row, column, cell) => {
    const { value: old, ...rest } = cell, value = calculation.value(sheet, row, column);
    const area = cell.dynamic || cell.array !== undefined || cell.table ? calculation.filled(sheet, row, column) : undefined;
    const array = cell.dynamic ? { array: area ? rangeName(area) : cellName(row, column) } : {};
    put(row, column, cell, { ...(value !== undefined && { value }), ...rest, ...array });
    if (area && (area.top !== row || area.left !== column)) return; // of a cell that another one fills
    const before = cell.dynamic && cell.array !== undefined ? parseRange(cell.array) : undefined;
    if (before) emptied.push(before);
    if (!area) return;
    for (let r = area.top; r <= area.bottom; r++) {
      for (let c = area.left; c <= area.right; c++) {
        if (r === row && c === column) continue;
        const { value: _, ...other } = grid.cell(r, c) ?? {}, filled = calculation.value(sheet, r, c);
        put(r, c, grid.cell(r, c) ?? {}, { ...(filled !== undefined && { value: filled }), ...other });
      }
    }
  });
  // What was filled before and no longer is.
  for (const range of emptied) {
    for (const [row, column, cell] of grid.cells(range)) {
      if (
        cell.formula !== undefined ||
        cell.value === undefined ||
        isRichText(cell.value) ||
        calculation.value(sheet, row, column) !== undefined
      )
        continue;
      const { value: _, ...rest } = cell;
      changes.push([row, column, rest]);
    }
  }
  return grid.edited({ cells: changes });
}

function withCharts(drawing: Drawing, change: (chart: Chart) => Chart): Drawing {
  if (drawing.type === 'chart') {
    const chart = change(drawing.chart);
    return chart === drawing.chart ? drawing : { ...drawing, chart };
  }
  if (drawing.type !== 'group') return drawing;
  const children = drawing.children.map((child) => withCharts(child, change));
  return children.some((child, i) => child !== drawing.children[i]) ? { ...drawing, children } : drawing;
}

// Rows and columns that are hidden have no size, which is all that charts ask.
const shownIn = ({ sheets }: Workbook, index: number): Shown => {
  const grid = sheets[index]?.grid;
  return {
    rows: { size: (row) => (grid?.row(row)?.hidden ? 0 : 1) },
    columns: { size: (column) => (grid?.column(column)?.hidden ? 0 : 1) },
  };
};
