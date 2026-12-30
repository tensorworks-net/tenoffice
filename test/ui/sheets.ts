// The page of test/ui.browser.ts for workbooks: the interface around one that has something of everything.
import { createWorkbook } from '../../src/sheets/index.ts';
import { formatAt } from '../../src/sheets/format.ts';
import type { Cell, CellFormat, Workbook } from '../../src/sheets/model.ts';
import { parseCell } from '../../src/sheets/refs.ts';
import { openSheets, type SheetsOptions, type SheetsUi, type Toolbars } from '../../src/ui/sheets/index.ts';
import { sideBySide } from './together.ts';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PRODUCTS = ['Chair', 'Table', 'Stool', 'Bench'], SHOPS = ['Malmö', 'Lund', 'Oslo'];
const heading = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { type: 'pattern', pattern: 'solid', color: { rgb: '1F2A3D' } } } as const, money = { number: '"$"#,##0' } as const;

export const SAMPLE = (): Workbook => createWorkbook({
  sheets: [
    {
      name: 'Sales', view: { frozenRows: 1 }, columns: [14, 12, 12, 12, 12, 12],
      rows: [
        ['Month', 'Chairs', 'Tables', 'Stools', 'Total', 'Share'].map((value) => ({ value, format: heading })),
        ...MONTHS.map((month, i) => [month, ...[4200 + i * 310, 7900 - i * 120, 1300 + (i * 733) % 900].map((value) => ({ value, format: money })), { formula: `SUM(B${i + 2}:D${i + 2})`, format: money }, { formula: `E${i + 2}/E$14`, format: { number: '0.0%' } }]),
        ['Total', ...['B', 'C', 'D', 'E'].map((column) => ({ formula: `SUM(${column}2:${column}13)`, format: { ...money, font: { bold: true }, borders: { top: { style: 'thin' } } } as const }))],
      ],
      conditions: [{ ranges: 'F2:F13', rule: { type: 'bar', min: { type: 'autoMin' }, max: { type: 'autoMax' }, color: { rgb: '7FA7F5' } } }],
      charts: [{ kind: 'column', data: 'A1:D13', at: 'H2:P20', title: 'Sales by month' }],
    },
    { name: 'Orders', columns: [10, 12, 12, 12, 12], cells: { A1: { table: 'Orders', columns: ['Order', 'Product', 'Shop', 'Count', 'Price'], rows: Array.from({ length: 60 }, (_, i) => [1000 + i, PRODUCTS[i % 4]!, SHOPS[(i * 7) % 3]!, 1 + (i * 5) % 9, 40 + (i * 37) % 160]) } } },
    { name: 'Notes' },
  ],
});

const app = {
  kept: undefined as Toolbars | undefined,
  // What there is now, as short as can be. `A1` is on the sheet that is looked at.
  cell: (name: string): Cell | undefined => { const { row, column } = parseCell(name)!; return app.ui!.sheet.grid.cell(row, column); },
  value: (name: string): unknown => { const { row, column } = parseCell(name)!, cell = app.cell(name); return (cell?.formula === undefined ? cell?.value : app.ui!.calculation.value(app.ui!.index, row, column)) ?? null; },
  formula: (name: string): string | null => app.cell(name)?.formula ?? null,
  format: (name: string): CellFormat => { const { row, column } = parseCell(name)!; return formatAt(app.ui!.document, app.ui!.sheet, row, column); },
  selected: (): string => app.ui!.cells.ranges,
  names: (): string[] => app.ui!.document.sheets.map(({ name }) => name),
  ui: undefined as SheetsUi | undefined,
  async open(document: Workbook = SAMPLE(), options: SheetsOptions = {}): Promise<void> {
    app.ui?.stop();
    globalThis.document.body.replaceChildren();
    globalThis.document.body.style.cssText = 'margin: 0; height: 100dvh';
    app.ui = await openSheets(globalThis.document.body, document, { author: 'Ada', onToolbars: (toolbars) => { app.kept = toolbars; }, ...options });
  },
  blank: (options?: SheetsOptions) => app.open(createWorkbook(), options),
  // For timing: as many rows of ten columns, two of which are formulas.
  large: (rows: number) => app.open(createWorkbook({ sheets: [{ name: 'Large', view: { frozenRows: 1 }, rows: Array.from({ length: rows }, (_, i) => [`Item ${i}`, i, i % 7, 40 + (i * 37) % 160, SHOPS[i % 3]!, PRODUCTS[i % 4]!, (i * 31) % 1000, i / 7, { formula: `B${i + 1}*D${i + 1}` }, { formula: `SUM(B${i + 1}:D${i + 1})` }]) }] })),
  both: [] as readonly SheetsUi[],
  async together(columns?: string): Promise<void> {
    app.ui?.stop();
    const document = SAMPLE();
    app.both = await sideBySide((host, author) => openSheets(host, document, { author }), columns);
    [app.ui] = app.both;
  },
};
Object.assign(globalThis, { app });
await app.open();
