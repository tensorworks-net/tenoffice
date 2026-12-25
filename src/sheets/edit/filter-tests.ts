// Which values pass the criteria of a filter's column.
import { numberText } from '../formula/coerce.ts';
import { fromSerial, timeOf, toSerial, weekday } from '../formula/dates.ts';
import { criterion, wildcards } from '../formula/functions/criteria.ts';
import { readNumber } from '../formula/input.ts';
import type { Comparison, FilterColumn, Scalar } from '../model.ts';
import { colorsOf, type CellColors } from './colors.ts';

export interface FilterCell {
  readonly value: Scalar | undefined;
  readonly text: () => string;             // as it is shown
  readonly isDate: () => boolean;          // it has the format of one
  readonly colors: () => CellColors;
}

export interface Judged {
  readonly numbers: () => readonly number[]; // of the whole column
  readonly today: number;
  readonly date1904: boolean;
  readonly hex: Parameters<typeof colorsOf>[1];
}

export type FilterTest = (cell: FilterCell) => boolean;

export const isBlank = (value: Scalar | undefined): boolean => value === undefined || value === '';

export function testOf(column: FilterColumn, judged: Judged): FilterTest {
  switch (column.type) {
    case 'none': return () => true;
    case 'values': return isChosen(column, judged);
    case 'custom': {
      const tests = column.conditions.map(({ operator, value }) => comparison(operator, value, judged.date1904));
      return (cell) => (column.and ? tests.every((test) => test(cell)) : tests.some((test) => test(cell)));
    }
    case 'top': {
      const limit = limitOf(column, judged.numbers());
      return ({ value }) => typeof value === 'number' && limit !== undefined && (column.bottom ? value <= limit : value >= limit);
    }
    case 'dynamic': {
      const { value: from, max: to } = dynamicLimits(column.kind, judged) ?? {};
      if (column.kind === 'aboveAverage' || column.kind === 'belowAverage') {
        const isAbove = column.kind === 'aboveAverage';
        return ({ value }) => typeof value === 'number' && from !== undefined && (isAbove ? value > from : value < from);
      }
      const month = /^M(\d+)$/.exec(column.kind)?.[1], quarter = /^Q([1-4])$/.exec(column.kind)?.[1];
      return ({ value, isDate }) => {
        if (typeof value !== 'number') return false;
        if (from !== undefined && to !== undefined) return value >= from && value < to;
        const { month: own } = fromSerial(value, judged.date1904);
        return isDate() && (month ? own === Number(month) : Math.ceil(own / 3) === Number(quarter));
      };
    }
    case 'color': {
      const wanted = colorsOf(column.format ?? {}, judged.hex);
      return ({ colors }) => (column.cellColor === false ? colors().font === wanted.font : colors().fill === wanted.fill);
    }
    case 'icon': return ({ colors }) => {
      if (column.set === 'NoIcons') return true; // not a filter, says the specification
      const { icon } = colors();
      return column.icon === undefined ? icon === undefined : icon?.set === column.set && icon.icon === column.icon;
    };
  }
}

function isChosen({ values, blanks = false, dates = [] }: FilterColumn & { readonly type: 'values' }, { date1904 }: Judged): FilterTest {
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
type DateGroup = NonNullable<(FilterColumn & { readonly type: 'values' })['dates']>[number];
const stampOf = (date: DateGroup): string =>
  UNITS.slice(0, UNITS.findIndex((unit) => unit === date.group) + 1).map((unit) => date[unit]).join('/');

const SIGNS: Readonly<Partial<Record<Comparison, string>>> = {
  lessThan: '<', lessThanOrEqual: '<=', greaterThanOrEqual: '>=', greaterThan: '>',
};

// Text is compared by what is shown, with * and ?. Nothing at all stands for blank cells.
function comparison(operator: Comparison, wanted: string, date1904: boolean): FilterTest {
  const sign = SIGNS[operator];
  if (sign) {
    const { test } = criterion(sign + wanted, date1904);
    return ({ value = null }) => test(value);
  }
  const isEqual = operator !== 'notEqual', number = readNumber(wanted, date1904)?.value;
  if (wanted.trim() === '') return ({ value }) => isBlank(value) === isEqual;
  const pattern = wildcards(wanted);
  const isSame = ({ value, text }: FilterCell): boolean =>
    (typeof value === 'number' && number !== undefined ? value === number : !isBlank(value) && pattern.test(text()));
  return (cell) => isSame(cell) === isEqual;
}

export function limitOf(
  { count, percent = false, bottom = false }: FilterColumn & { readonly type: 'top' }, numbers: readonly number[],
): number | undefined {
  const sorted = numbers.toSorted((a, b) => (bottom ? a - b : b - a));
  return sorted[Math.min(sorted.length, Math.max(1, percent ? Math.floor((sorted.length * count) / 100) : count)) - 1];
}

// From where to where a period goes, without its end; for averages only the average. A month or quarter of any year is
// neither.
export function dynamicLimits(
  kind: string, { numbers, today, date1904 }: Pick<Judged, 'numbers' | 'today' | 'date1904'>,
): { readonly value: number; readonly max?: number } | undefined {
  if (kind === 'aboveAverage' || kind === 'belowAverage') {
    const all = numbers();
    return all.length ? { value: all.reduce((sum, number) => sum + number, 0) / all.length } : undefined;
  }
  const { year, month } = fromSerial(today, date1904), span = (value: number, max: number) => ({ value, max });
  if (kind === 'yearToDate') return span(toSerial(year, 1, 1, date1904), today + 1);
  if (kind === 'today' || kind === 'yesterday' || kind === 'tomorrow') {
    const day = today + { today: 0, yesterday: -1, tomorrow: 1 }[kind];
    return span(day, day + 1);
  }
  const [, which = '', unit = ''] = /^(last|this|next)(Week|Month|Quarter|Year)$/.exec(kind) ?? [];
  const away = ['last', 'this', 'next'].indexOf(which) - 1;
  switch (unit) {
    case 'Week': {
      const sunday = today - weekday(today, date1904) + away * 7;
      return span(sunday, sunday + 7);
    }
    case 'Month': return span(toSerial(year, month + away, 1, date1904), toSerial(year, month + away + 1, 1, date1904));
    case 'Quarter': {
      const first = Math.floor((month - 1) / 3) * 3 + 1 + away * 3;
      return span(toSerial(year, first, 1, date1904), toSerial(year, first + 3, 1, date1904));
    }
    case 'Year': return span(toSerial(year + away, 1, 1, date1904), toSerial(year + away + 1, 1, 1, date1904));
    default: return undefined;
  }
}
