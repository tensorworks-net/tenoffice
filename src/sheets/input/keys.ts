// The keys of Excel that only a sheet knows, beside those that mean the same in all documents (core/text/edit/input/keys.ts). What needs
// a dialog is for the application: it gets the event if nothing here knows it.
import { entryOf } from '../../core/entries.ts';
import type { KeyPress } from '../../core/text/edit/input/index.ts';
import { isMac } from '../../core/text/edit/input/keys.ts';
import { outline, setBorders } from '../edit/borders.ts';
import { textOfCell, toggleBoxes } from '../edit/enter.ts';
import { fill } from '../edit/fill.ts';
import { toggleFilter } from '../edit/filter.ts';
import { formatCells, toggleText } from '../edit/formats.ts';
import { linesOf, wholeLines, type Axis } from '../edit/lines.ts';
import { groupLines } from '../edit/outline.ts';
import { setView } from '../edit/page.ts';
import { cellRange, heightOf, isIn, select, selected, valuesOf, widthOf, type SheetCommand, type SheetSelection } from '../edit/selection.ts';
import { hideLines, showLines } from '../edit/sizes.ts';
import { deleteCells, deleteLines, insertCells, insertLines } from '../edit/structure.ts';
import { addSums, sumFor } from '../edit/sums.ts';
import { toSerial } from '../formula/dates.ts';
import { localName } from '../formula/locales/index.ts';
import type { CellRange } from '../grid.ts';
import { buttonAt, hasList, validationAt } from '../layout/extras.ts';
import type { Workbook } from '../model.ts';
import { formatValue, shortDateCode } from '../number/index.ts';
import { contains, rangeName } from '../refs.ts';
import { followed, workedOut } from './asking.ts';
import { moveTo, selectLines, selectMore } from './moving.ts';
import { sheetOf } from './selection.ts';
import type { SheetInputOptions, SheetState } from './state.ts';
import { stay, type Writing } from './writing.ts';

type Command = (document: Workbook, selection: SheetSelection) => SheetCommand | undefined;
type Keys = Readonly<Record<string, Command>>;

const FORMATS = { '~': 'General', 1: '#,##0.00', 2: 'h:mm AM/PM', 3: 'd-mmm-yy', 4: '$#,##0.00_);[Red]($#,##0.00)', 5: '0%', 6: '0.00E+00' } as const;

export function sheetKeys(
  { view, context = {}, hit: ask }: SheetInputOptions, input: SheetState, writing: Writing,
): (document: Workbook, selection: SheetSelection, event: KeyPress) => SheetCommand | undefined {
  const { locale = 'en-US' } = context;
  const insertOrDelete = (isInsert: boolean): Command => (document, selection) => {
    const { ranges } = selected(document, selection), axis = (['rows', 'columns'] as const).find((one) => ranges.every((range) => isWhole(one, range)));
    if (axis) return (isInsert ? insertLines : deleteLines)(document, selection, axis);
    const isTall = ranges.some((range) => heightOf(range) > widthOf(range)); // Excel asks, and this is what it offers
    return isInsert ? insertCells(document, selection, isTall ? 'right' : 'down') : deleteCells(document, selection, isTall ? 'left' : 'up');
  };
  const show = (step: 1 | -1): Command => (document, selection) => {
    const { sheets } = document;
    let index = input.sheet(document, selection) + step;
    while (sheets[index] && (sheets[index]!.state ?? 'visible') !== 'visible') index += step;
    return sheets[index] && writing.show(document, selection, index);
  };
  const aside = (to: 'pageLeft' | 'pageRight', extend: boolean): Command => (document, selection) => {
    const next = moveTo(document, selection, { to, extend }, view());
    if (extend) input.extended = next;
    return stay(next);
  };
  const above = (isFormula: boolean): Command => (document, selection) => {
    const { index, sheet, active: { row, column } } = selected(document, selection), cell = row ? sheet.grid.cell(row - 1, column) : undefined;
    if (!cell) return undefined;
    const value = valuesOf(document, context).value(index, row - 1, column);
    const { formula: _, ...rest } = cell;
    return writing.begin(textOfCell(document, isFormula ? cell : { ...rest, ...(value != null && { value }) }, locale), selection);
  };
  const follow = (way: 'uses' | 'usedBy', isAll: boolean): Command => (document, selection) => {
    const cells = followed(document, selection, way, isAll, context);
    return cells && stay(cells);
  };
  const today = (what: 'date' | 'time'): Command => (_, selection) => {
    const now = context.now ?? new Date();
    const text = what === 'date' ? formatValue(toSerial(now.getFullYear(), now.getMonth() + 1, now.getDate()), shortDateCode(locale), { locale }).text
      : formatValue((now.getHours() * 60 + now.getMinutes()) / 1440, locale === 'en-US' ? 'h:mm AM/PM' : 'h:mm', { locale }).text;
    return writing.put(selection, text);
  };

  // What stands there is for the caret, but these work in a text as well.
  const inText: Keys = {
    'F4': (_, selection) => writing.turn(selection),
    'F9': (document, selection) => {
      const { editing } = input, now = editing && workedOut(document, selection, editing, context);
      return now && writing.write({ isNew: false, ...now }, selection);
    },
    'ctrl+;': today('date'), 'ctrl+:': today('time'),
    'ctrl+shift+Enter': (document, selection) => writing.enter(document, selection, (now) => now, { array: true }),
    ...bothWays('PageUp', show(-1)), ...bothWays('PageDown', show(1)),
  };
  const inCells: Keys = {
    'ctrl+space': (document, selection) => stay(selectLines(document, selection, 'columns')),
    'shift+space': (document, selection) => stay(selectLines(document, selection, 'rows')),
    'ctrl+shift+space': (document, selection) => stay(selectMore(document, selection, view())),
    'space': (document, selection) => { const edit = toggleBoxes(document, selection); return edit.ops.length ? edit : undefined; },
    'shift+Backspace': (document, selection) => stay(select(sheetOf(selection), cellRange(selected(document, selection).active))),
    'ctrl+Backspace': (_, selection) => stay(selection), // so that the active cell is seen again
    'ctrl+.': (document, selection) => {
      const { ranges, active: { row, column } } = selected(document, selection), range = ranges.findLast((one) => isIn(one, row, column));
      if (!range) return undefined;
      const { top, bottom, left, right } = range, corners = [[top, left], [top, right], [bottom, right], [bottom, left]] as const;
      const [nextRow, nextColumn] = corners[(corners.findIndex(([r, c]) => r === row && c === column) + 1) % 4]!;
      return stay({ ...selection, active: rangeName(cellRange({ row: nextRow, column: nextColumn })) });
    },
    'alt+PageUp': aside('pageLeft', false), 'alt+PageDown': aside('pageRight', false),
    'alt+shift+PageUp': aside('pageLeft', true), 'alt+shift+PageDown': aside('pageRight', true),
    'F8': (_, selection) => { input.extends = !input.extends; input.adding = undefined; return stay(selection); },
    'shift+F8': (_, selection) => { input.adding = input.adding ? undefined : input.hold(selection); input.extends = false; return stay(selection); },

    'ctrl+d': (document, selection) => fill(document, selection, 'down'),
    'ctrl+r': (document, selection) => fill(document, selection, 'right'),
    'ctrl++': insertOrDelete(true), 'ctrl+-': insertOrDelete(false),
    'ctrl+9': (document, selection) => hideLines(document, selection, 'rows'), 'ctrl+shift+9': (document, selection) => showLines(document, selection, 'rows'),
    'ctrl+0': (document, selection) => hideLines(document, selection, 'columns'), 'ctrl+shift+0': (document, selection) => showLines(document, selection, 'columns'),
    ...Object.fromEntries(Object.entries(FORMATS).map(([sign, number]): [string, Command] =>
      [`ctrl+${sign === '~' ? '' : 'shift+'}${sign}`, (document, selection) => formatCells(document, selection, { number })])),
    'ctrl+shift+7': (document, selection) => setBorders(document, selection, outline({ style: 'thin' })),
    'ctrl+_': (document, selection) => setBorders(document, selection, { ...outline(null), insideHorizontal: null, insideVertical: null }),
    ...Object.fromEntries((['bold', 'italic', 'underline', 'strike'] as const).map((what, i): [string, Command] =>
      [`ctrl+${i + 2}`, (document, selection) => toggleText(document, selection, what)])),
    'ctrl+shift+l': (document, selection) => toggleFilter(document, selection, context),
    'alt+shift+ArrowRight': (document, selection) => groupLines(document, selection, axisOf(document, selection)),
    'alt+shift+ArrowLeft': (document, selection) => groupLines(document, selection, axisOf(document, selection), -1),
    'ctrl+[': follow('uses', false), 'ctrl+{': follow('uses', true), 'ctrl+]': follow('usedBy', false), 'ctrl+}': follow('usedBy', true),
    'ctrl+`': (document, selection) => setView(document, selection, { formulas: selected(document, selection).sheet.view?.formulas ? null : true }),
    'ctrl+\'': above(true), 'ctrl+"': above(false),
    'alt+=': (document, selection) => {
      const { index, ranges: [range] } = selected(document, selection);
      if (heightOf(range!) > 1 || widthOf(range!) > 1) return addSums(document, selection, context);
      const of = sumFor(document, selection, context), before = `=${localName('SUM', locale)}(`, name = of ? rangeName(of) : '', from = before.length, to = from + name.length;
      return writing.write({ text: `${before}${name})`, from, to, isNew: true, ...(of && { picked: { at: from, end: to, cells: select(index, of) } }) }, selection);
    },
    'alt+ArrowDown': (document, selection) => {
      const { sheet, active: { row, column } } = selected(document, selection), validation = validationAt(sheet, row, column), state = buttonAt(sheet, row, column);
      const isKnown = validation && hasList(validation) ? ask?.({ type: 'list', row, column, validation }) : state && ask?.({ type: 'filter', row, column, state });
      return isKnown ? stay(selection) : undefined;
    },
    'ctrl+shift+v': () => { input.onlyValues = true; return undefined; }, // and then the browser pastes
  };
  return (document, selection, event) => {
    const name = nameOf(event);
    return (entryOf(inText, name) ?? (input.editing ? undefined : entryOf(inCells, name)))?.(document, selection);
  };
}

const isWhole = (axis: Axis, range: CellRange): boolean => contains(range, wholeLines(axis, ...linesOf(axis, range)));
const axisOf = (document: Workbook, selection: SheetSelection): Axis => (selected(document, selection).ranges.every((range) => isWhole('columns', range)) ? 'columns' : 'rows');
// Browsers keep the first for their own tabs.
const bothWays = (key: string, command: Command): Keys => ({ [`ctrl+${key}`]: command, [`ctrl+alt+${key}`]: command });

// Letters by what they say, or by their place where that is of another script, digits by their place, for with Shift they say something
// else, and signs by what they say, with or without Shift.
export function nameOf({ key, code, ctrlKey, metaKey, altKey, shiftKey }: KeyPress, mac = isMac()): string {
  const place = /^(?:Digit|Key)(\w)$/.exec(code)?.[1]?.toLowerCase(), isPlaced = place !== undefined && (/\d/.test(place) || !/^[a-z]$/i.test(key));
  const sign = isPlaced ? place : key === ' ' ? 'space' : key.length === 1 ? key.toLowerCase() : key, isSign = !isPlaced && /^[^a-z ]$/i.test(key);
  return `${ctrlKey || (mac && metaKey) ? 'ctrl+' : ''}${altKey ? 'alt+' : ''}${shiftKey && !isSign ? 'shift+' : ''}${sign}`;
}
