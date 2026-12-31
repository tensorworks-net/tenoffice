// Working with what is in cells: sums and functions, sorting and filtering, lists, tables, and what is said of them.
import { filterAt } from '../../../sheets/edit/filter.ts';
import { isError } from '../../../sheets/formula/values.ts';
import type { Control } from '../../kit/control.ts';
import * as base from '../../kit/icons/base.ts';
import * as insert from '../../kit/icons/insert.ts';
import * as icons from '../../kit/icons/sheet.ts';
import { pivotHere, tableHere } from '../here.ts';
import type { Way } from '../tracing.ts';
import type { SheetsUi } from '../ui.ts';
import { act, dialog, edits, menu, onCells } from './edits.ts';

const doSum = act('Formulas'), doData = act('Data'), doTable = act('Table'), ask = dialog('Data');
const inTable = (ui: SheetsUi) => (!ui.isReadOnly && tableHere(ui) ? {} : { off: true });
const isFiltered = (ui: SheetsUi) => (!ui.isReadOnly && ui.hasCells && filterAt(ui.document, ui.cells) ? {} : { off: true });

const SUMS: readonly (readonly [string, string, string])[] = [['SUM', 'Sum', icons.sum], ['AVERAGE', 'Average', icons.average], ['COUNT', 'Count of numbers', icons.count], ['MAX', 'Largest', base.up], ['MIN', 'Smallest', base.down]];

// Arrows change nothing, so they are there for a sheet that is protected as well.
const traced = (way: Way, label: string, icon: string, words: string, isFor: (ui: SheetsUi) => boolean): Control<SheetsUi> => ({
  id: `trace-${way}`, label, icon, group: 'Formulas', words, look: (ui) => (ui.hasCells && isFor(ui) ? {} : { off: true }),
  run: async (ui) => { const { Tracing } = await import('../tracing.ts'); (ui.tracing ??= new Tracing(ui)).trace(way); },
});

export const NUMBERS: readonly Control<SheetsUi>[] = [
  {
    id: 'sum', label: 'Sum', icon: icons.sum, group: 'Formulas', more: 'sums', keys: 'Alt+=', typed: true, words: 'autosum total add', look: onCells,
    run: async (ui) => { const { addSums } = await edits(); if (!ui.do((document, selection) => addSums(document, selection, ui.context))) ui.kit.say('There are no numbers to add'); },
  },
  menu('Formulas')('sums', 'Sums', icons.sum, [...SUMS.map(([name]) => `sum-${name}`), '-', 'functions']),
  ...SUMS.map(([name, label, icon]) => doSum(`sum-${name}`, label, icon, ({ addSums }) => (document, selection, { context }) => addSums(document, selection, { ...context, function: name }), { says: 'There are no numbers for this' })),
  dialog('Formulas')('functions', 'Functions', icons.functions, async (ui) => { (await import('../dialogs/functions.ts')).functionsDialog(ui); }, { keys: 'Shift+F3', words: 'formula insert browse' }),
  { id: 'recalculate', label: 'Calculate again', icon: icons.recalculate, group: 'Formulas', keys: 'F9', typed: true, run: (ui) => { ui.calculation.recalculate(); ui.calculate(); } },
  menu('Formulas')('trace', 'Trace', icons.traced, ['trace-to', 'trace-from', 'trace-error', '-', 'trace-clear'], { words: 'arrows precedents dependents audit error', look: ({ hasCells }) => (hasCells ? {} : { off: true }) }),
  traced('to', 'What this formula uses', icons.precedents, 'precedents arrows audit', ({ document, index, selected: { active: { row, column } } }) => document.sheets[index]!.grid.cell(row, column)?.formula !== undefined),
  traced('from', 'What uses this cell', icons.dependents, 'dependents arrows audit', () => true),
  traced('error', 'Where the error comes from', icons.wrong, 'arrows audit', ({ calculation, index, selected: { active: { row, column } } }) => isError(calculation.value(index, row, column))),
  { id: 'trace-clear', label: 'Remove the arrows', icon: base.close, group: 'Formulas', words: 'trace', look: ({ tracing }) => (tracing && !tracing.isEmpty ? {} : { off: true }), run: (ui) => { ui.tracing?.clear(); } },
  dialog('Formulas')('goal-seek', 'Goal seek', icons.goalSeek, async (ui) => (await import('../dialogs/goal.ts')).goalDialog(ui), { words: 'what if' }),
  dialog('Formulas')('names', 'Named ranges', icons.names, async (ui) => { (await import('../dialogs/names.ts')).namesDialog(ui); }, { keys: 'Mod+F3' }),

  { id: 'sort', label: 'Sort', icon: icons.sortUp, kind: 'menu', group: 'Data', words: 'order', look: onCells, entries: () => ['sort-up', 'sort-down', '-', 'sort-by'] },
  doData('sort-up', 'A to Z', icons.sortUp, ({ sortByColumn }) => (document, selection, { context }) => sortByColumn(document, selection, false, context), { needs: 'sort', words: 'sort ascending' }),
  doData('sort-down', 'Z to A', icons.sortDown, ({ sortByColumn }) => (document, selection, { context }) => sortByColumn(document, selection, true, context), { needs: 'sort', words: 'sort descending' }),
  ask('sort-by', 'Sort by columns', base.settings, async (ui) => (await import('../dialogs/sort.ts')).sortDialog(ui), { words: 'custom order' }),
  doData('filter', 'Filter', icons.filter, ({ toggleFilter }) => (document, selection, { context }) => toggleFilter(document, selection, context), { keys: 'Mod+Shift+L', typed: true, needs: 'autoFilter', look: (ui) => ({ ...onCells(ui), on: ui.hasCells && filterAt(ui.document, ui.cells) !== undefined }) }),
  doData('filter-clear', 'Show all rows', icons.filterOff, ({ clearFilter }) => (document, selection, { context }) => clearFilter(document, selection, context), { needs: 'autoFilter', look: isFiltered }),
  doData('filter-again', 'Filter again', icons.recalculate, ({ reapplyFilter }) => (document, selection, { context }) => reapplyFilter(document, selection, context), { needs: 'autoFilter', look: isFiltered }),
  doData('filter-by', 'Filter by this value', icons.filter, ({ filterByCell }) => (document, selection, { context }) => filterByCell(document, selection, 'value', context), { needs: 'autoFilter' }),
  ask('split-text', 'Text to columns', icons.textToColumns, async (ui) => (await import('../dialogs/lists.ts')).splitDialog(ui), { words: 'separate delimiter csv' }),
  ask('duplicates', 'Remove duplicates', icons.duplicates, async (ui) => (await import('../dialogs/lists.ts')).duplicatesDialog(ui), { words: 'unique' }),
  ask('subtotals', 'Subtotals', icons.subtotal, async (ui) => (await import('../dialogs/lists.ts')).subtotalsDialog(ui)),
  ask('validation', 'Data validation', icons.validation, async (ui) => (await import('../dialogs/validation.ts')).validationDialog(ui), { words: 'dropdown list rules' }),
  { id: 'checkbox', label: 'Checkboxes', icon: insert.checkbox, group: 'Insert', words: 'tick true false', look: (ui) => ({ ...onCells(ui), on: ui.cellFormat.checkbox ?? false }), run: (ui) => ui.setFormat({ checkbox: ui.cellFormat.checkbox ? null : true }) },
  { id: 'conditions', label: 'Conditional formatting', icon: icons.conditions, kind: 'menu', group: 'Data', words: 'color scale bars icons highlight rules', look: onCells, entries: async (ui) => (await import('../conditions.ts')).conditionEntries(ui) },
  ask('conditions-all', 'Edit the rules', icons.conditions, async (ui) => { (await import('../dialogs/conditions.ts')).rulesDialog(ui); }, { words: 'manage conditional formatting' }),

  { id: 'table', label: 'Table', icon: icons.table, group: 'Insert', words: 'format as list', look: (ui) => ({ ...onCells(ui), off: ui.isReadOnly || !ui.hasCells || tableHere(ui) !== undefined }), run: async (ui) => (await import('../dialogs/tables.ts')).tableDialog(ui) },
  doTable('table-totals', 'Total row', icons.sum, ({ toggleTotals }) => (document, selection, { context }) => toggleTotals(document, selection, context), { look: (ui) => ({ ...inTable(ui), on: tableHere(ui)?.table.totals ?? false }), says: 'There is no room below for this' }),
  doTable('table-header', 'Header row', icons.table, ({ toggleHeader }) => (document, selection) => toggleHeader(document, selection), { look: (ui) => ({ ...inTable(ui), on: tableHere(ui)?.table.header ?? true }), says: 'There is no room above for this' }),
  { id: 'table-style', label: 'Table style', icon: icons.palette, kind: 'panel', group: 'Table', width: 300, look: inTable, panel: async (ui, close) => (await import('./table-styles.ts')).tableStylePanel(ui, close) },
  dialog('Table')('table-name', 'Name and size', base.settings, async (ui) => (await import('../dialogs/tables.ts')).tableNameDialog(ui), { look: inTable }),
  doTable('table-range', 'Turn into cells', base.close, ({ convertToRange }) => (document, selection) => convertToRange(document, selection), { look: inTable, words: 'convert to range' }),
  { id: 'slicer', label: 'Slicer', icon: icons.slicer, group: 'Table', words: 'filter buttons', look: onCells, run: async (ui) => (await import('../dialogs/pivot.ts')).slicerDialog(ui) },

  dialog('Pivot table')('pivot', 'Pivot table', icons.pivot, async (ui) => { (await import('../dialogs/pivot.ts')).pivotDialog(ui); }, { words: 'summarize group' }),
  { id: 'pivot-refresh', label: 'Refresh', icon: icons.recalculate, group: 'Pivot table', look: (ui) => (pivotHere(ui) ? onCells(ui) : { off: true }), run: async (ui) => (await import('../dialogs/pivot.ts')).refresh(ui) },
  dialog('Insert')('sparkline', 'Sparklines', icons.sparkline, async (ui) => (await import('../dialogs/sparklines.ts')).sparklineDialog(ui), { words: 'small chart trend' }),
  { id: 'comment', label: 'Comment', icon: insert.commentAdd, group: 'Review', words: 'note', look: onCells, keys: 'Shift+F2', run: async (ui) => (await import('../sides/comments.ts')).startComment(ui) },
  { id: 'comments', label: 'Comments', icon: insert.comment, group: 'Review', words: 'notes discussion', look: (ui) => ({ on: ui.shell.hasSide('comments') }), run: async (ui) => { (await import('../sides/comments.ts')).toggleComments(ui); } },
];
