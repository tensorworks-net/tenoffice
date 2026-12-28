// Rows, columns and cells: more of them, fewer, how large they are, and which are seen.
import type { Axis } from '../../../sheets/edit/lines.ts';
import type { Control } from '../../kit/control.ts';
import * as base from '../../kit/icons/base.ts';
import * as icons from '../../kit/icons/sheet.ts';
import { link as linkAdd } from '../../kit/icons/text.ts';
import { shiftLeft, shiftUp } from '../../kit/icons/table.ts';
import type { Allowed } from '../protection.ts';
import type { SheetsUi } from '../ui.ts';
import { act, changes, dialog, menu, onCells } from './edits.ts';

const doRows = act('Rows and columns'), doView = act('View'), doPage = act('Page'), REFUSED = 'This cannot be done here';

function linesOf(axis: Axis): Control<SheetsUi>[] {
  const isRows = axis === 'rows', name = isRows ? 'Rows' : 'Columns';
  const can = (what: string): Allowed => `${what}${name}` as Allowed;
  return [
    doRows(`insert-${axis}`, `Insert ${axis}`, isRows ? icons.insertRow : icons.insertColumn, ({ insertLines }) => (document, selection) => insertLines(document, selection, axis), { needs: can('insert'), says: REFUSED }),
    doRows(`delete-${axis}`, `Delete ${axis}`, isRows ? icons.deleteRow : icons.deleteColumn, ({ deleteLines }) => (document, selection) => deleteLines(document, selection, axis), { needs: can('delete'), says: REFUSED }),
    doRows(`hide-${axis}`, `Hide ${axis}`, icons.hide, ({ hideLines }) => (document, selection) => hideLines(document, selection, axis), { needs: can('format'), keys: isRows ? 'Mod+9' : 'Mod+0', typed: true }),
    doRows(`show-${axis}`, `Show hidden ${axis}`, icons.show, ({ showLines }) => (document, selection) => showLines(document, selection, axis), { needs: can('format'), says: `No ${axis} are hidden here` }),
    doRows(`fit-${axis}`, isRows ? 'Fit the height' : 'Fit the width', isRows ? icons.rowHeight : icons.columnWidth, ({ autofit }) => (document, selection, { context }) => autofit(document, selection, axis, context), { needs: can('format'), words: 'autofit' }),
    dialog('Rows and columns')(`size-${axis}`, isRows ? 'Row height' : 'Column width', isRows ? icons.rowHeight : icons.columnWidth, async (ui) => (await import('../dialogs/small.ts')).sizeDialog(ui, axis)),
    doRows(`group-${axis}`, `Group ${axis}`, icons.groupRows, ({ groupLines }) => (document, selection) => groupLines(document, selection, axis), { needs: can('format'), words: 'outline' }),
    doRows(`ungroup-${axis}`, `Ungroup ${axis}`, icons.groupRows, ({ groupLines }) => (document, selection) => groupLines(document, selection, axis, -1), { needs: can('format'), says: 'These are not in a group' }),
    menu('Rows and columns')(`${axis}`, name, isRows ? icons.insertRow : icons.insertColumn, [`insert-${axis}`, `delete-${axis}`, '-', `size-${axis}`, `fit-${axis}`, '-', `hide-${axis}`, `show-${axis}`, '-', `group-${axis}`, `ungroup-${axis}`]),
  ];
}

export const STRUCTURE: readonly Control<SheetsUi>[] = [
  ...linesOf('rows'), ...linesOf('columns'),
  menu('Rows and columns')('fill', 'Fill', icons.fillDown, ['fill-down', 'fill-right', 'fill-series']),
  doRows('cells-down', 'Cells, moving the rest down', base.down, ({ insertCells }) => (document, selection) => insertCells(document, selection, 'down'), { says: REFUSED }),
  doRows('cells-right', 'Cells, moving the rest right', base.right, ({ insertCells }) => (document, selection) => insertCells(document, selection, 'right'), { says: REFUSED }),
  doRows('cells-up', 'Cells, moving the rest up', shiftUp, ({ deleteCells }) => (document, selection) => deleteCells(document, selection, 'up'), { says: REFUSED }),
  doRows('cells-left', 'Cells, moving the rest left', shiftLeft, ({ deleteCells }) => (document, selection) => deleteCells(document, selection, 'left'), { says: REFUSED }),
  doRows('fill-down', 'Fill down', icons.fillDown, ({ fill }) => (document, selection) => fill(document, selection, 'down'), { keys: 'Mod+D', typed: true }),
  doRows('fill-right', 'Fill right', icons.fillRight, ({ fill }) => (document, selection) => fill(document, selection, 'right'), { keys: 'Mod+R', typed: true }),
  dialog('Rows and columns')('fill-series', 'Fill a series', icons.number, async (ui) => (await import('../dialogs/small.ts')).seriesDialog(ui)),

  { id: 'freeze', label: 'Freeze', icon: icons.freeze, kind: 'menu', group: 'View', words: 'lock header panes', entries: () => ['freeze-row', 'freeze-column', 'freeze-here', '-', 'freeze-none'] },
  doView('freeze-row', 'First row', icons.freeze, ({ freezePanes }) => (document, selection) => freezePanes(document, selection, { rows: 1, columns: 0 }), { one: true, look: (ui) => ({ on: ui.sheet.view?.frozenRows === 1 && !ui.sheet.view.frozenColumns }) }),
  doView('freeze-column', 'First column', icons.freeze, ({ freezePanes }) => (document, selection) => freezePanes(document, selection, { rows: 0, columns: 1 }), { one: true, look: (ui) => ({ on: ui.sheet.view?.frozenColumns === 1 && !ui.sheet.view.frozenRows }) }),
  doView('freeze-here', 'Above and left of this cell', icons.freeze, ({ freezePanes }) => (document, selection, { selected: { active: { row, column } } }) => freezePanes(document, selection, { rows: row, columns: column }), { look: onCells }),
  doView('freeze-none', 'Nothing', base.close, ({ freezePanes }) => (document, selection) => freezePanes(document, selection, { rows: 0, columns: 0 }), { look: (ui) => ({ off: !ui.sheet.view?.frozenRows && !ui.sheet.view?.frozenColumns }) }),
  ...([['gridLines', 'gridlines', 'Gridlines', true], ['headings', 'headings', 'Headings', true], ['zeros', 'zeros', 'Zeros', true], ['formulas', 'show-formulas', 'Formulas', false], ['rtl', 'right-to-left', 'Right to left', false]] as const).map(([part, id, label, standard]) =>
    doView(id, label, part === 'formulas' ? icons.functions : icons.gridlines, ({ setView }) => (document, selection, { sheet }) => setView(document, selection, { [part]: (sheet.view?.[part] ?? standard) === !standard ? null : !standard }), { look: (ui) => ({ ...changes(ui), on: ui.sheet.view?.[part] ?? standard }), ...(part === 'formulas' && { keys: 'Mod+`', typed: true as const }) })),
  { id: 'sheet-menu', label: 'Sheet', icon: icons.sheetAdd, kind: 'menu', group: 'View', words: 'tab rename duplicate delete hide', look: changes, entries: (ui) => ui.tabs.entries() },

  dialog('Page')('page-setup', 'Page setup', base.print, async (ui) => (await import('../dialogs/page.ts')).pageDialog(ui), { words: 'margins paper orientation header footer print', look: changes }),
  { id: 'print-sheets', label: 'Print all sheets', icon: base.print, group: 'Page', words: 'workbook paper', run: async (ui) => (await import('../../file/save.ts')).printOf(ui, {}) },
  doPage('print-area', 'Set the print area', base.print, ({ setPrintArea }) => (document, selection) => setPrintArea(document, selection)),
  doPage('print-all', 'Clear the print area', base.print, ({ setPrintArea }) => (document, selection) => setPrintArea(document, selection, null)),
  doPage('print-titles', 'Repeat these rows on every page', base.print, ({ setPrintTitles }) => (document, selection, { selected: { ranges: [range] } }) => setPrintTitles(document, selection, { rows: range ? [range.top, range.bottom] : null })),
  doPage('page-break', 'Page break', base.print, ({ togglePageBreak }) => (document, selection) => togglePageBreak(document, selection)),
  doPage('page-breaks-clear', 'Remove the page breaks', base.trash, ({ clearPageBreaks }) => (document, selection) => clearPageBreaks(document, selection)),
  dialog('Review')('protect', 'Protect the sheet', icons.protect, async (ui) => (await import('../dialogs/small.ts')).protectDialog(ui), { look: (ui) => ({ ...changes(ui), on: ui.sheet.protection !== undefined }), words: 'lock password' }),
  { id: 'link', label: 'Link', icon: linkAdd, group: 'Insert', keys: 'Mod+K', words: 'hyperlink url', look: onCells, run: async (ui) => (await import('../links.ts')).editLink(ui) },
];
