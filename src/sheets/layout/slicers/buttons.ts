// What is on the buttons of a slicer: the values of a column of a table as its cells have them now, or what the file says of
// a field of pivot tables.
import { entryOf } from '../../../core/entries.ts';
import { formatOf } from '../../format.ts';
import type { PivotValue, Scalar, SheetTable, Slicer, SlicerItems, Workbook } from '../../model.ts';
import { formatValue } from '../../number/index.ts';
import { parseRange } from '../../refs.ts';
import type { ChartCells } from '../chart-data.ts';
import { memoize } from '../memo.ts';

export interface SlicerButton {
  readonly text: string;
  readonly chosen?: boolean;
  readonly empty?: boolean;                // nothing is left of it by other filters
}

const BLANK = '(blank)';
const NO_BUTTONS: readonly SlicerButton[] = [];

export const buttonsOf = ({ items }: Slicer, context: ChartCells): readonly SlicerButton[] =>
  (items.from === 'pivot' ? buttonsOfPivot(items, context.workbook) : items.from === 'table' ? buttonsOfTable(items, context) : NO_BUTTONS);

// The pivot tables know best what is chosen: all that one slicer filters hide the same items. Without them it is as the file says.
const buttonsOfPivot = memoize((items: SlicerItems & { from: 'pivot' }, { sheets }: Workbook): readonly SlicerButton[] => {
  const { list, field = '', pivots: [first] = [] } = items;
  const pivot = first && sheets.find(({ id }) => id === first.sheet)?.pivots?.find(({ name }) => name === first.name);
  if (!pivot) return list;
  const hidden = new Set(entryOf(pivot.fields ?? {}, field)?.hidden?.map(keyOf));
  return list.map(({ text, value = text, empty }) => ({ text, ...(!hidden.has(keyOf(value)) && { chosen: true }), ...(empty && { empty }) }));
});
const keyOf = (value: PivotValue): string => (typeof value === 'object' ? value?.error ?? '' : `${typeof value} ${value}`.toLowerCase());

// Each value of the column once: numbers first, then texts, and what is empty at the end.
function buttonsOfTable({ table: id, column, descending }: SlicerItems & { from: 'table' }, { workbook, cells, locale }: ChartCells): readonly SlicerButton[] {
  const sheet = workbook.sheets.findIndex(({ tables = [] }) => tables.some((table) => table.id === id)), { tables = [], grid } = workbook.sheets[sheet] ?? {};
  const table = tables.find((one) => one.id === id), range = table && parseRange(table.range);
  if (!table || !range || !grid) return NO_BUTTONS;
  const at = range.left + column;
  const area = { sheet, top: range.top + Number(table.header !== false), bottom: range.bottom - Number(table.totals === true), left: at, right: at };
  const values = cells.remember(area, 'slicer', () => {
    const found = new Map<string, Scalar | undefined>(), options = { ...(locale && { locale }), ...(workbook.calculation.date1904 && { date1904: true }) };
    for (let row = area.top; row <= area.bottom; row++) {
      const value = cells.value(sheet, row, at), text = formatValue(value, formatOf(workbook.sheets[sheet]!, row, at)?.number, options).text.trim();
      if (!found.has(text)) found.set(text, value);
    }
    const inOrder = ([a, x]: Found, [b, y]: Found): number => rank(x) - rank(y) || (typeof x === 'number' && typeof y === 'number' ? x - y : a.localeCompare(b));
    return [...found].sort(inOrder).map(([text]) => text);
  });
  const isChosen = chosenIn(table, column), texts = values.filter(Boolean), blank = values.length > texts.length ? [''] : [];
  return [...(descending ? texts.toReversed() : texts), ...blank].map((text) => ({ text: text || BLANK, ...(isChosen(text) && { chosen: true }) }));
}

type Found = readonly [text: string, value: Scalar | undefined];
const rank = (value: Scalar | undefined): number => (value === undefined || value === '' ? 2 : typeof value === 'number' ? 0 : 1);

function chosenIn({ filter }: SheetTable, column: number): (text: string) => boolean {
  const own = filter?.columns?.[column];
  if (own?.type !== 'values') return () => true;
  const values = new Set(own.values.map((value) => value.toLowerCase()));
  return (text) => (text ? values.has(text.toLowerCase()) : own.blanks === true);
}
