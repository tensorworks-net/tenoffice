// The menus: of all that a workbook can have done to it, and of what was clicked with the other button.
import { linkAt } from '../../sheets/edit/links.ts';
import { isDrawn, isText } from '../../sheets/input/index.ts';
import type { SheetHit } from '../../sheets/layout/hit.ts';
import { commentAt } from '../../sheets/layout/extras.ts';
import type { Entries } from '../kit/control.ts';
import * as base from '../kit/icons/base.ts';
import { comment } from '../kit/icons/insert.ts';
import * as icons from '../kit/icons/sheet.ts';
import * as text from '../kit/icons/text.ts';
import { clipboard } from '../text/clipboard.ts';
import { pivotHere, tableHere } from './here.ts';
import type { SheetsUi } from './ui.ts';

export const MENU: Entries<SheetsUi> = [
  'download', 'print', '-',
  { label: 'Insert', icon: base.plus, menu: ['chart', 'picture', 'shapes', 'text-box', 'table', 'pivot', 'sparkline', 'slicer', '-', 'link', 'checkbox', 'comment', 'functions'] },
  { label: 'Format', icon: text.text, menu: ['format-cells', 'cell-styles', 'conditions', 'painter', '-', 'currency', 'percent', 'thousands', '-', 'strike', 'superscript', 'subscript', '-', 'indent-more', 'indent-less', 'rotate-text', 'merge-kinds', '-', 'clear'] },
  { label: 'Rows and columns', icon: icons.insertRow, menu: ['rows', 'columns', { label: 'Insert cells', icon: base.plus, menu: ['cells-down', 'cells-right'] }, { label: 'Delete cells', icon: base.trash, menu: ['cells-up', 'cells-left'] }, 'fill'] },
  { label: 'Data', icon: icons.filter, menu: ['sort', 'filter', 'filter-clear', 'filter-again', '-', 'validation', 'split-text', 'duplicates', 'subtotals', '-', 'names', 'trace', 'goal-seek', 'recalculate'] },
  { label: 'View', icon: base.eye, menu: ['freeze', '-', 'gridlines', 'headings', 'zeros', 'show-formulas', 'right-to-left', '-', 'sheet-menu'] },
  { label: 'Page', icon: base.print, menu: ['page-setup', 'print-sheets', '-', 'print-area', 'print-all', 'print-titles', '-', 'page-break', 'page-breaks-clear'] },
  { label: 'Review', icon: comment, menu: ['comments', 'protect'] }, '-',
  'find',
];

const CLEAR = { label: 'Clear contents', icon: icons.eraser, run: (ui: SheetsUi) => { ui.shell.act('clear-contents'); } };

export function menuAt(ui: SheetsUi, hit: SheetHit | undefined): Entries<SheetsUi> {
  const { selection, document, isReadOnly, cells, selected: { active } } = ui, edit = (label: string, icon: string, command: 'cut' | 'copy' | 'paste') => ({ label, icon, run: async () => { await clipboard(ui, command); } });
  const both = [!isReadOnly && edit('Cut', base.cut, 'cut'), edit('Copy', base.copy, 'copy'), !isReadOnly && edit('Paste', base.paste, 'paste')] as const;
  if (isReadOnly || isText(selection)) return both;
  if (isDrawn(selection)) {
    const isPicture = ui.drawn.some(({ type }) => type === 'picture');
    return [...both, '-', ...(ui.chart ? ['chart-kind', 'chart-data', 'chart-parts', 'chart-look', '-'] : []), ...(isPicture ? ['draw-crop', 'draw-replace'] : ['draw-fill', 'draw-line']), 'draw-order', 'draw-turn', 'draw-group', 'draw-ungroup', '-', 'draw-size', 'draw-alt'];
  }
  if (hit?.type === 'heading' && hit.kind === 'rows') return [...both, '-', 'insert-rows', 'delete-rows', CLEAR, '-', 'size-rows', 'fit-rows', '-', 'hide-rows', 'show-rows', '-', 'group-rows', 'ungroup-rows'];
  if (hit?.type === 'heading' && hit.kind === 'columns') return [...both, '-', 'insert-columns', 'delete-columns', CLEAR, '-', 'size-columns', 'fit-columns', '-', 'hide-columns', 'show-columns', '-', 'group-columns', 'ungroup-columns', '-', 'sort-up', 'sort-down'];
  const link = linkAt(document, cells)?.link, isTable = tableHere(ui) !== undefined, isPivot = pivotHere(ui) !== undefined;
  return [
    ...both, 'paste-special', '-',
    ...(link ? [{ label: 'Open the link', icon: base.right, run: async () => { (await import('./links.ts')).follow(ui, link); } }, 'link', { label: 'Remove the link', icon: text.unlink, run: () => { ui.shell.act('clear-links'); } }, '-'] : []),
    { label: 'Insert', icon: base.plus, menu: ['insert-rows', 'insert-columns', '-', 'cells-down', 'cells-right'] }, { label: 'Delete', icon: base.trash, menu: ['delete-rows', 'delete-columns', '-', 'cells-up', 'cells-left'] }, 'clear', '-',
    ...(isPivot ? ['pivot', 'pivot-refresh', '-'] : isTable ? ['table-totals', 'table-header', 'table-style', 'table-name', 'table-range', '-'] : []),
    'sort', 'filter-by', '-', 'format-cells', 'conditions', 'validation', '-', ...(ui.sheet.grid.cell(active.row, active.column)?.formula === undefined ? [] : ['trace', '-']),
    ...(link ? [] : ['link']), commentAt(ui.sheet, active.row, active.column) ? 'comments' : 'comment',
  ];
}
