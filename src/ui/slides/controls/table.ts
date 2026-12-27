// What is done to a table while somebody is in one, or has selected it.
import type { Edit } from '../../../core/document/op.ts';
import type { BorderChoice, CellSelection } from '../../../core/drawing/edit/table.ts';
import { selectCells } from '../../../core/drawing/edit/table.ts';
import type { Line } from '../../../core/drawing/model.ts';
import { textOfCells } from '../../../slides/input/selection.ts';
import type { Control, Look } from '../../kit/control.ts';
import * as icons from '../../kit/icons/table.ts';
import type { SlidesUi } from '../ui.ts';

type Tables = typeof import('../../../core/drawing/edit/table.ts');
type TableCommand = <D>(document: D, selection: CellSelection) => Edit<CellSelection>;
const tables = (): Promise<Tables> => import('../../../core/drawing/edit/table.ts');

const here = (ui: SlidesUi): Look => (ui.cells && !ui.isReadOnly ? {} : { off: true });
const several = (ui: SlidesUi): Look => { const block = ui.cells?.block; return block && ui.isWriting && (block.bottom > block.top || block.right > block.left) ? here(ui) : { off: true }; };
const control = (id: string, label: string, icon: string, command: (all: Tables) => TableCommand, more: Partial<Control<SlidesUi>> = {}): Control<SlidesUi> =>
  ({ id: `table-${id}`, label, icon, group: 'Table', look: here, run: async (ui: SlidesUi) => { const all = await tables(); ui.inCells(command(all)); }, ...more }) as Control<SlidesUi>;

// Without its last row there is no table.
const isAll = ({ cells }: SlidesUi, what: 'rows' | 'columns'): boolean => cells !== undefined && (what === 'rows' ? cells.block.top === 0 && cells.block.bottom === cells.table.rows.length - 1 : cells.block.left === 0 && cells.block.right === cells.table.columns.length - 1);
async function deleteTable(ui: SlidesUi): Promise<void> {
  const { deleteDrawings } = await import('../../../slides/edit/drawings.ts'), path = ui.cells?.path;
  if (path) ui.input.run((document) => deleteDrawings(document, { drawings: [{ path }] }));
}

const LINE: Line = { width: 1, fill: { type: 'solid', color: { theme: 'tx1' } } };
const BORDERS: readonly (readonly [string, readonly BorderChoice[], string, Line?])[] = [
  ['All borders', ['all'], icons.borderAll, LINE], ['Outside', ['outside'], icons.borderOuter, LINE], ['Inside', ['inside'], icons.borderInner, LINE], ['No borders', ['all'], icons.borderNone],
  ['Top', ['top'], icons.borderTop, LINE], ['Bottom', ['bottom'], icons.borderBottom, LINE], ['Left', ['left'], icons.borderLeft, LINE], ['Right', ['right'], icons.borderRight, LINE],
  ['Between rows', ['insideHorizontal'], icons.borderHorizontal, LINE], ['Between columns', ['insideVertical'], icons.borderVertical, LINE], ['Diagonal', ['diagonalDown'], icons.diagonal, LINE],
];

export const SLIDES_TABLE: readonly Control<SlidesUi>[] = [
  control('row-above', 'Insert row above', icons.rowAbove, ({ insertRows }) => (document, at) => insertRows(document, at, 'above')),
  control('row-below', 'Insert row below', icons.rowBelow, ({ insertRows }) => (document, at) => insertRows(document, at, 'below')),
  control('column-before', 'Insert column before', icons.columnBefore, ({ insertColumns }) => (document, at) => insertColumns(document, at, 'before')),
  control('column-after', 'Insert column after', icons.columnAfter, ({ insertColumns }) => (document, at) => insertColumns(document, at, 'after')),
  { id: 'table-delete-row', label: 'Delete rows', icon: icons.deleteRow, group: 'Table', look: here, run: async (ui) => { const { deleteRows } = await tables(); if (isAll(ui, 'rows')) await deleteTable(ui); else ui.inCells(deleteRows); } },
  { id: 'table-delete-column', label: 'Delete columns', icon: icons.deleteColumn, group: 'Table', look: here, run: async (ui) => { const { deleteColumns } = await tables(); if (isAll(ui, 'columns')) await deleteTable(ui); else ui.inCells(deleteColumns); } },
  { id: 'table-delete', label: 'Delete table', icon: icons.deleteTable, group: 'Table', look: here, run: deleteTable },
  control('merge', 'Merge cells', icons.merge, ({ mergeCells }) => mergeCells, { look: several }),
  { id: 'table-split', label: 'Split cell', icon: icons.split, group: 'Table', look: here, run: async (ui) => { await (await import('../dialogs/table.ts')).splitDialog(ui); } },
  {
    id: 'table-fill', label: 'Cell color', icon: icons.fill, kind: 'color', group: 'Table', none: 'No color', words: 'shading background', look: here, palette: ({ palette }) => palette,
    pick: async (ui, color) => { const { setCellFill } = await tables(); ui.inCells((document, at) => setCellFill(document, at, color ? { type: 'solid', color } : { type: 'none' })); },
  },
  {
    id: 'table-borders', label: 'Cell borders', icon: icons.borderAll, kind: 'menu', group: 'Table', words: 'lines', look: here,
    entries: () => BORDERS.map(([label, which, icon, line]) => ({ label, icon, run: async (ui) => { const { setCellBorders } = await tables(); for (const one of which) ui.inCells((document, at) => setCellBorders(document, at, one, line ?? { fill: { type: 'none' } })); } })),
  },
  { id: 'table-style', label: 'Table style', icon: icons.style, kind: 'panel', group: 'Table', width: 330, words: 'design banded header', look: here, panel: async (ui, close) => (await import('./table-styles.ts')).tableStylePanel(ui, close) },
  {
    id: 'table-align', label: 'Align in cell', icon: icons.middle, kind: 'menu', group: 'Table', words: 'vertical top middle bottom', look: here,
    entries: () => ([['top', 'Top', icons.top], ['center', 'Middle', icons.middle], ['bottom', 'Bottom', icons.bottom]] as const).map(([anchor, label, icon]) => ({ label, icon, run: async (ui) => { const { setCellBody } = await tables(); ui.inCells((document, at) => setCellBody(document, at, { anchor })); } })),
  },
  control('even-columns', 'Even columns', icons.evenColumns, ({ distributeColumns }) => distributeColumns, { words: 'distribute width' }),
  control('even-rows', 'Even rows', icons.evenRows, ({ distributeRows }) => (document, at) => distributeRows(document, at), { words: 'distribute height' }),
  {
    id: 'table-select', label: 'Select', icon: icons.select, kind: 'menu', group: 'Table', words: 'row column table', look: here,
    entries: () => (['row', 'column', 'table'] as const).map((what) => ({
      label: { row: 'Row', column: 'Column', table: 'Table' }[what],
      run(ui: SlidesUi) {
        const { cells } = ui;
        if (!cells) return;
        const { path, table: { rows, columns }, block } = cells, all = { top: 0, left: 0, bottom: rows.length - 1, right: columns.length - 1 };
        ui.select(what === 'table' ? { drawings: [{ path }] } : textOfCells(selectCells(path, what === 'row' ? { ...all, top: block.top, bottom: block.bottom } : { ...all, left: block.left, right: block.right })));
      },
    })),
  },
  { id: 'table-insert', label: 'Insert rows and columns', icon: icons.rowBelow, kind: 'menu', group: 'Table', look: here, entries: () => ['table-row-above', 'table-row-below', 'table-column-before', 'table-column-after'] },
  { id: 'table-delete-menu', label: 'Delete rows and columns', icon: icons.deleteRow, kind: 'menu', group: 'Table', look: here, entries: () => ['table-delete-row', 'table-delete-column', '-', 'table-delete'] },
];
