// Finding and replacing, in a corner over the sheet.
import { find, findNext, replace, replaceAll, type CellQuery, type FoundCell } from '../../sheets/edit/find.ts';
import { cellRange, select, type SheetSelection } from '../../sheets/edit/selection.ts';
import { areCells } from '../../sheets/input/index.ts';
import { textOfCell } from '../../sheets/edit/enter.ts';
import { type Asked, findPanel, type Finder } from '../kit/find-panel.ts';
import type { SheetsUi } from './ui.ts';

const open = new WeakMap<SheetsUi, Finder>();

// In the whole workbook, for a sheet that nobody looks at is where things are that cannot be found. A part of a sheet, if one is selected.
export function openFind(ui: SheetsUi, how: Asked): void {
  const there = open.get(ui), asked = { text: chosenText(ui), ...how };
  if (there) { there.show(asked); return; }
  let query: CellQuery = {}, found: readonly FoundCell[] = [], isStale = false;
  const within: SheetSelection | undefined = isPart(ui) ? ui.cells : undefined, from = (): SheetSelection => within ? { ...within, active: ui.cells.active } : select(ui.index, cellRange(ui.selected.active));
  const look = (): void => {
    isStale = false;
    ui.found = found = query.text ? find(ui.document, from(), query, ui.context) : [];
    ui.view.later();
  };
  const step = (direction: -1 | 1): void => {
    const next = query.text ? findNext(ui.document, from(), query, direction, ui.context) : undefined;
    if (next && areCells(next)) ui.input.select(within ? { ...next, ranges: within.ranges } : next);
  };
  const count = (): { readonly at: number; readonly of: number } => {
    if (isStale) look();
    const { index, selected: { active: { row, column } } } = ui;
    return { at: found.findIndex((one) => one.sheet === index && one.row === row && one.column === column) + 1, of: found.length };
  };
  const panel = findPanel({
    find: (text, { matchCase, wholeWords, regex, anyWord }) => {
      query = { text, ...(matchCase && { matchCase }), ...(wholeWords && { whole: true }), ...(regex && { regex }), ...(anyWord && { anyWord }), within: within ? 'sheet' : 'workbook', lookIn: 'values' };
      look();
      if (found.length && !count().at) step(1);
      return count();
    },
    step: (direction) => { step(direction); return count(); },
    replace(text) {
      const at = found[count().at - 1], how = { ...query, lookIn: 'formulas' as const };
      if (at) ui.do((document, selection) => replace(document, selection, [at], how, { text }, ui.context));
      isStale = true;
      step(1);
      return count();
    },
    replaceAll(text) {
      let done = 0;
      ui.do((document, selection) => { const edit = replaceAll(document, within ?? selection, { ...query, lookIn: 'formulas' }, { text }, ui.context); done = edit.count; return { ...edit, selection }; });
      isStale = true;
      ui.kit.say(`${done.toLocaleString()} replaced`);
      return count();
    },
    close() {
      open.delete(ui);
      stop();
      ui.found = [];
      ui.view.later();
      ui.focus();
    },
  });
  const stop = ui.editor.on(() => { isStale = true; });
  open.set(ui, panel);
  ui.view.room.append(panel.element);
  panel.show(asked);
}

const isPart = ({ hasCells, cells, selected: { ranges }, sheet }: SheetsUi): boolean => hasCells && cells.ranges !== cells.active && !sheet.merges?.includes(cells.ranges) && ranges.some(({ top, bottom, left, right }) => bottom - top + right - left > 0);

// What is in the active cell, if it is short and nobody has selected more.
function chosenText(ui: SheetsUi): string {
  if (!ui.hasCells || isPart(ui)) return '';
  const { row, column } = ui.selected.active, cell = ui.sheet.grid.cell(row, column), text = cell && cell.formula === undefined ? textOfCell(ui.document, cell) : '';
  return text.length > 40 || text.includes('\n') ? '' : text;
}
