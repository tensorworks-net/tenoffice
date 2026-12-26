// What a list of chosen values in a filter lets through: texts as cells show them, days, months or years, and what is blank.
import { numberText } from './formula/coerce.ts';
import { fromSerial, timeOf } from './formula/dates.ts';
import type { FilterColumn, Scalar } from './model.ts';

export type ChosenValues = FilterColumn & { readonly type: 'values' };
export interface ShownValue {
  readonly value: Scalar | undefined;
  readonly text: () => string;             // as it is shown
  readonly isDate: () => boolean;          // it has the format of one
}

export const isBlank = (value: Scalar | undefined): boolean => value === undefined || value === '';

export function isChosen({ values, blanks = false, dates = [] }: ChosenValues, date1904: boolean): (cell: ShownValue) => boolean {
  const texts = new Set(values.map((value) => value.trim().toLowerCase())), stamps = new Set(dates.map(stampOf));
  const groups = [...new Set(dates.map(({ group }) => group))];
  return ({ value, text, isDate }) => {
    if (isBlank(value)) return blanks;
    if (texts.has(text().trim().toLowerCase()) || (typeof value === 'number' && texts.has(numberText(value).toLowerCase()))) return true;
    if (!groups.length || typeof value !== 'number' || !isDate()) return false;
    const parts = { ...fromSerial(value, date1904), ...timeOf(value) };
    return groups.some((group) => stamps.has(stampOf({ ...parts, group })));
  };
}

const UNITS = ['year', 'month', 'day', 'hour', 'minute', 'second'] as const;
type DateGroup = NonNullable<ChosenValues['dates']>[number];
const stampOf = (date: DateGroup): string =>
  UNITS.slice(0, UNITS.findIndex((unit) => unit === date.group) + 1).map((unit) => date[unit]).join('/');
