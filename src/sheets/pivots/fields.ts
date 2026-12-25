// What the fields of a pivot table are set to, where they stand, and what they and their items are called.
import type { PivotCacheField, PivotField, PivotFunction, PivotTable, PivotValue } from '../model.ts';
import { formatValue } from '../number/index.ts';
import type { GroupOptions } from './groups.ts';
import { itemKey, VALUES } from './values.ts';

export const USUAL: PivotField = {};
export const settingsOf = (pivot: PivotTable, fields: readonly PivotCacheField[], field: number): PivotField => {
  const name = fields[field]?.name;
  return name !== undefined && pivot.fields && Object.hasOwn(pivot.fields, name) ? pivot.fields[name]! : USUAL;
};

// What the numbers are called: 'Sum of Price'. No field of the data has the same name, for Excel does not want that.
export function dataNames({ dataFields = [] }: Pick<PivotTable, 'dataFields'>, fields: readonly PivotCacheField[]): string[] {
  const taken = new Set(fields.map(({ name }) => name.toLowerCase()));
  return dataFields.map(({ name, field, function: summary = 'sum' }) => {
    let own = name ?? `${(FUNCTION_NAMES as Readonly<Record<string, string>>)[summary] ?? 'Sum'} of ${fields[field]?.name ?? ''}`;
    while (taken.has(own.toLowerCase())) own += ' ';
    taken.add(own.toLowerCase());
    return own;
  });
}
export const FUNCTION_NAMES: Readonly<Record<PivotFunction, string>> = {
  sum: 'Sum', count: 'Count', average: 'Average', max: 'Max', min: 'Min', product: 'Product', countNums: 'Count',
  stdDev: 'StdDev', stdDevp: 'StdDevp', var: 'Var', varp: 'Varp',
};

// The fields of rows and columns, with that of the names of the data.
export function axesOf({ rowFields = [], columnFields = [], dataFields = [] }: PivotTable): {
  readonly rows: readonly number[];
  readonly columns: readonly number[];
} {
  const isSeveral = dataFields.length > 1,
    own = (list: readonly number[]): readonly number[] => (isSeveral ? list : list.filter((field) => field !== VALUES));
  const isSaid = rowFields.includes(VALUES) || columnFields.includes(VALUES);
  return { rows: own(rowFields), columns: isSeveral && !isSaid ? [...columnFields, VALUES] : own(columnFields) };
}

// What is shown for an item.
export function captionOf(
  value: PivotValue, settings: PivotField, field: PivotCacheField | undefined,
  { locale, date1904 }: GroupOptions = {},
): string {
  const own =
    settings.captions && new Map(settings.captions.map(([item, caption]) => [itemKey(item), caption])).get(itemKey(value));
  if (own !== undefined) return own;
  if (value === null) return '(blank)';
  const code =
    typeof value !== 'number' ? undefined : (settings.number ?? field?.number ?? (field?.dates ? dateCode(value) : undefined));
  return formatValue(value, code, { ...(locale && { locale }), ...(date1904 && { date1904 }) }).text;
}

const dateCode = (value: number): string =>
  value < 1 ? 'h:mm:ss AM/PM' : Number.isInteger(value) ? 'm/d/yyyy' : 'm/d/yyyy h:mm';
