// What is done to a table while somebody is in one.
import type { Path } from '../../../core/document/op.ts';
import { selectCell, selectColumns, selectRows, selectTable } from '../../../word/edit/cells.ts';
import type { TableProps } from '../../../word/model.ts';
import type { Control, Look } from '../../kit/control.ts';
import * as icons from '../../kit/icons/table.ts';
import type { WordCommand, WordUi } from '../ui.ts';

type Tables = typeof import('../../../word/edit/tables/index.ts');
const tables = (): Promise<Tables> => import('../../../word/edit/tables/index.ts');

const here = (ui: WordUi): Look => (ui.takesText && !ui.isReadOnly && ui.cells ? {} : { off: true });
const control = (id: string, label: string, icon: string, command: (all: Tables) => WordCommand, more: Partial<Control<WordUi>> = {}): Control<WordUi> =>
  ({ id: `table-${id}`, label, icon, group: 'Table', look: here, run: async (ui: WordUi) => { const all = await tables(); ui.text(command(all)); }, ...more }) as Control<WordUi>;

const propsOf = (ui: WordUi): TableProps | undefined => ui.cells?.table.props;

export const WORD_TABLE: readonly Control<WordUi>[] = [
  control('row-above', 'Insert row above', icons.rowAbove, ({ insertRows }) => (document, at) => insertRows(document, at, 'above')),
  control('row-below', 'Insert row below', icons.rowBelow, ({ insertRows }) => (document, at) => insertRows(document, at, 'below')),
  control('column-before', 'Insert column before', icons.columnBefore, ({ insertColumns }) => (document, at) => insertColumns(document, at, 'before')),
  control('column-after', 'Insert column after', icons.columnAfter, ({ insertColumns }) => (document, at) => insertColumns(document, at, 'after')),
  control('delete-row', 'Delete rows', icons.deleteRow, ({ deleteRows }) => deleteRows),
  control('delete-column', 'Delete columns', icons.deleteColumn, ({ deleteColumns }) => deleteColumns),
  control('delete', 'Delete table', icons.deleteTable, ({ deleteTable }) => deleteTable),
  control('merge', 'Merge cells', icons.merge, ({ mergeCells }) => mergeCells, { look: (ui) => (ui.cells?.several ? here(ui) : { off: true }) }),
  { id: 'table-split', label: 'Split cell', icon: icons.split, group: 'Table', look: here, run: async (ui) => { await (await import('../dialogs/table.ts')).splitDialog(ui); } },
  {
    id: 'table-fill', label: 'Cell color', icon: icons.fill, kind: 'color', group: 'Table', none: 'No color', words: 'shading background', look: here, palette: ({ palette }) => palette,
    pick: async (ui, color) => { const { setCellProps } = await tables(); ui.text((document, at) => setCellProps(document, at, { shading: color && { fill: color } })); },
  },
  { id: 'table-borders', label: 'Cell borders', icon: icons.borderAll, kind: 'menu', group: 'Table', words: 'lines', look: here, entries: async () => (await import('./borders.ts')).cellBorders() },
  { id: 'table-style', label: 'Table style', icon: icons.style, kind: 'panel', group: 'Table', width: 300, look: here, panel: async (ui, close) => (await import('./table-styles.ts')).tableStyles(ui, close) },
  {
    id: 'table-align', label: 'Align in cell', icon: icons.middle, kind: 'menu', group: 'Table', words: 'vertical top middle bottom', look: here,
    entries: () => ([['top', 'Top', icons.top], ['center', 'Middle', icons.middle], ['bottom', 'Bottom', icons.bottom]] as const).map(([verticalAlign, label, icon]) => ({
      label, icon, run: async (ui: WordUi) => { const { setCellProps } = await tables(); ui.text((document, at) => setCellProps(document, at, { verticalAlign })); },
    })),
  },
  control('even-columns', 'Even columns', icons.evenColumns, ({ distributeColumns }) => distributeColumns, { words: 'distribute width' }),
  control('fit-content', 'Fit to content', icons.fit, ({ autoFit }) => (document, at) => autoFit(document, at, 'content'), { words: 'autofit' }),
  control('fit-window', 'Fit to page', icons.fit, ({ autoFit }) => (document, at) => autoFit(document, at, 'window'), { words: 'autofit' }),
  {
    id: 'table-header', label: 'Repeat header row', icon: icons.header, group: 'Table', look: (ui) => ({ ...here(ui), on: ui.cells?.table.rows[ui.cells.rect.top]?.props.header ?? false }),
    run: async (ui) => { const { setRowProps } = await tables(), isOn = ui.cells?.table.rows[ui.cells.rect.top]?.props.header; ui.text((document, at) => setRowProps(document, at, { header: isOn ? null : true })); },
  },
  control('sort-up', 'Sort A to Z', icons.sortUp, ({ sort }) => (document, at) => sort(document, at, [{ column: 0 }])),
  control('sort-down', 'Sort Z to A', icons.sortDown, ({ sort }) => (document, at) => sort(document, at, [{ column: 0, descending: true }])),
  { id: 'table-sum', label: 'Formula: sum', icon: icons.sum, group: 'Table', words: 'total calculate', look: here, run: async (ui) => { const { insertFormula } = await import('../../../word/edit/fields/index.ts'), facts = await ui.facts(); ui.text((document, at) => insertFormula(document, at, undefined, undefined, facts)); } },
  control('to-text', 'Convert to text', icons.deleteTable, ({ tableToText }) => tableToText),
  { id: 'text-to-table', label: 'Convert text to table', icon: icons.style, group: 'Table', look: (ui) => ({ ...(ui.takesText && !ui.isReadOnly && ui.at.anchor.offset !== ui.at.focus.offset ? {} : { off: true }) }), run: async (ui) => { const { textToTable } = await tables(); ui.text(textToTable); } },
  control('split-table', 'Split table', icons.split, ({ splitTable }) => splitTable),
  { id: 'table-dialog', label: 'Table settings', icon: icons.style, group: 'Table', words: 'properties width margins alignment', look: here, run: async (ui) => { await (await import('../dialogs/table.ts')).tableDialog(ui); } },
  {
    id: 'table-select', label: 'Select', icon: icons.select, kind: 'menu', group: 'Table', words: 'cell row column table', look: here,
    entries: () => ([['Cell', selectCell], ['Row', selectRows], ['Column', selectColumns], ['Table', selectTable]] as const).map(([label, choose]) => ({ label, run: (ui: WordUi) => { ui.select(choose(ui.document, ui.at)); } })),
  },
  {
    id: 'table-insert', label: 'Insert rows and columns', icon: icons.rowBelow, kind: 'menu', group: 'Table', look: here, entries: () => ['table-row-above', 'table-row-below', 'table-column-before', 'table-column-after'],
  },
  { id: 'table-delete-menu', label: 'Delete rows and columns', icon: icons.deleteRow, kind: 'menu', group: 'Table', look: here, entries: () => ['table-delete-row', 'table-delete-column', '-', 'table-delete'] },
];

export const pathOfTable = (ui: WordUi): Path | undefined => ui.cells?.path;
export { propsOf as tablePropsOf };
