// What is on the buttons of a slicer: the values of a column of a table as its cells have them now, or the items of a field
// of pivot tables, as these left them when they were worked out.
import { type ChosenValues, isBlank, isChosen, type ShownValue } from '../../chosen.ts';
import { formatOf } from '../../format.ts';
import type { FilterColumn, Scalar, Slicer, SlicerItems, Workbook } from '../../model.ts';
import { isDateCode } from '../../number/code.ts';
import { formatValue } from '../../number/index.ts';
import { shownBy, slicedOf } from '../../pivots/sliced.ts';
import { compareItems } from '../../pivots/values.ts';
import { tablesOf, type TableHere } from '../../tables.ts';
import type { ChartCells } from '../chart-data.ts';
import { memoize } from '../memo.ts';

export interface SlicerButton {
  readonly text: string;
  readonly chosen?: boolean;
  readonly empty?: boolean;                // nothing is left of it by other filters
}
type OfPivots = Extract<SlicerItems, { readonly from: 'pivot' }>;
type OfTable = Extract<SlicerItems, { readonly from: 'table' }>;

export const BLANK = '(blank)';
const NO_BUTTONS: readonly SlicerButton[] = [];

export const buttonsOf = ({ items }: Slicer, context: ChartCells): readonly SlicerButton[] =>
  (items.from === 'pivot' ? buttonsOfPivots(items, context.workbook) : items.from === 'table' ? buttonsOfTable(items, context) : NO_BUTTONS);

// Those that nothing is left of come last, if the slicer does not say something else.
function inPlace(buttons: readonly SlicerButton[], { noData }: Pick<OfTable, 'noData'>): readonly SlicerButton[] {
  if (noData === 'inPlace' || !buttons.some(({ empty }) => empty)) return buttons;
  if (noData === 'plain') return buttons.map(({ empty: _, ...button }) => button);
  const full = buttons.filter(({ empty }) => !empty);
  return noData === 'hidden' ? full : [...full, ...buttons.filter(({ empty }) => empty)];
}

// The pivot tables know best what is chosen. Without them it is as the slicer says.
const buttonsOfPivots = memoize((items: OfPivots, workbook: Workbook): readonly SlicerButton[] => {
  const { list } = items, sliced = slicedOf(workbook, items), isShown = sliced && shownBy(sliced);
  return inPlace(isShown ? list.map(({ text, value = text, empty }) => ({ text, ...(isShown(value) && { chosen: true }), ...(empty && { empty }) })) : list, items);
});

// ---- of a table ----

export interface ColumnItem {
  readonly text: string;                   // '' if it is blank
  readonly value: Scalar | undefined;      // of the first cell that shows this
  readonly isDate: boolean;
}
interface ColumnItems {
  readonly items: readonly ColumnItem[];
  readonly codes: Int32Array;              // for each row its place among them
}

export function tableOf({ sheets }: Workbook, id: string): (TableHere & { readonly sheet: number }) | undefined {
  for (const [sheet, one] of sheets.entries()) {
    const found = tablesOf(one).find(({ table }) => table.id === id);
    if (found) return { ...found, sheet };
  }
  return undefined;
}

// Each value of a column once.
function itemsIn({ sheet, data }: { readonly sheet: number; readonly data: TableHere['data'] }, column: number, { workbook, cells, locale }: ChartCells): ColumnItems {
  const at = data.left + column, area = { ...data, sheet, left: at, right: at }, home = workbook.sheets[sheet]!, { date1904 } = workbook.calculation;
  return cells.remember(area, `slicer ${locale ?? ''}`, () => {
    const places = new Map<string, number>(), items: ColumnItem[] = [], codes = new Int32Array(Math.max(0, data.bottom - data.top + 1));
    const options = { ...(locale && { locale }), ...(date1904 && { date1904 }) };
    for (let row = data.top; row <= data.bottom; row++) {
      const value = cells.value(sheet, row, at), code = formatOf(home, row, at)?.number, text = isBlank(value) ? '' : formatValue(value, code, options).text.trim();
      const key = text.toLowerCase();
      let place = places.get(key);
      if (place === undefined) places.set(key, (place = items.push({ text, value, isDate: typeof value === 'number' && isDateCode(code) }) - 1));
      codes[row - data.top] = place;
    }
    return { items, codes };
  });
}

const testOf = (column: ChosenValues, date1904 = false): ((item: ColumnItem) => boolean) => {
  const test = isChosen(column, date1904);
  return ({ value, text, isDate }) => test({ value, text: () => text, isDate: () => isDate } satisfies ShownValue);
};
const isOfValues = (column: FilterColumn | undefined): column is ChosenValues => column?.type === 'values';

// The items of a column with their buttons, numbers first and what is blank at the end. Of the filters of other columns only those count that
// choose values, as slicers do.
export function itemsOfTable({ table: id, column, descending, listOrder }: OfTable, context: ChartCells): readonly (ColumnItem & Omit<SlicerButton, 'text'>)[] {
  const here = tableOf(context.workbook, id), { date1904 } = context.workbook.calculation;
  if (!here || column >= here.table.columns.length) return [];
  const { items, codes } = itemsIn(here, column, context), filters = Object.entries(here.table.filter?.columns ?? {});
  const own = here.table.filter?.columns?.[column], isOn = isOfValues(own) ? testOf(own, date1904) : () => true, left = new Uint8Array(items.length);
  const others = filters.flatMap(([offset, filter]) => {
    if (Number(offset) === column || !isOfValues(filter)) return [];
    const { items, codes } = itemsIn(here, Number(offset), context), test = testOf(filter, date1904);
    return [{ codes, isShown: items.map(test) }];
  });
  for (let row = 0; row < codes.length; row++) if (others.every(({ codes, isShown }) => isShown[codes[row]!])) left[codes[row]!] = 1;
  const orderOf = ({ value }: ColumnItem) => (isBlank(value) ? null : value!), side = descending ? -1 : 1;
  return items
    .map((item, i) => ({ ...item, ...(isOn(item) && { chosen: true }), ...(!left[i] && { empty: true }) }))
    .sort((a, b) => compareItems(orderOf(a), orderOf(b), listOrder !== false) * (isBlank(a.value) || isBlank(b.value) ? 1 : side));
}
const buttonsOfTable = (items: OfTable, context: ChartCells): readonly SlicerButton[] =>
  inPlace(itemsOfTable(items, context).map(({ value: _, isDate: _date, text, ...button }) => ({ text: text || BLANK, ...button })), items);
