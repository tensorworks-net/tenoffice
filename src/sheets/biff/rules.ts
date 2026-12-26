// The numbers of rules: of conditional formats, of what may be typed, and of filters.
import type { Comparison, ConditionalRule, Threshold, Validation } from '../model.ts';

type Rule<K extends ConditionalRule['type']> = Extract<ConditionalRule, { readonly type: K }>;

export const COMPARISONS: readonly (Comparison | undefined)[] =
  [undefined, 'between', 'notBetween', 'equal', 'notEqual', 'greaterThan', 'lessThan', 'greaterThanOrEqual', 'lessThanOrEqual'];
export const FILTER_COMPARISONS: readonly (Comparison | undefined)[] =
  [undefined, 'lessThan', 'equal', 'lessThanOrEqual', 'greaterThan', 'notEqual', 'greaterThanOrEqual'];

export const ICON_SETS = [
  '3Arrows', '3ArrowsGray', '3Flags', '3TrafficLights1', '3TrafficLights2', '3Signs', '3Symbols', '3Symbols2', '4Arrows',
  '4ArrowsGray', '4RedToBlack', '4Rating',
  '4TrafficLights', '5Arrows', '5ArrowsGray', '5Rating', '5Quarters',
] as const;
export const THRESHOLDS: readonly (Threshold['type'] | undefined)[] = [
  undefined, 'number', 'min', 'max', 'percent', 'percentile', undefined, 'formula',
];
export const TEXT_RULES: readonly Rule<'text'>['operator'][] = ['contains', 'notContains', 'beginsWith', 'endsWith'];

// By the number of the template that a rule was made from.
export const PERIODS: Readonly<Record<number, string>> = {
  0x0f: 'today', 0x10: 'tomorrow', 0x11: 'yesterday', 0x12: 'last7Days', 0x13: 'lastMonth', 0x14: 'nextMonth', 0x15: 'thisWeek',
  0x16: 'nextWeek', 0x17: 'lastWeek', 0x18: 'thisMonth',
};
// The same periods as rules say them once more in .xls. Excel goes by this number, and takes 0 for today.
export const PERIOD_NUMBERS = [
  'today', 'yesterday', 'last7Days', 'thisWeek', 'lastWeek', 'lastMonth', 'tomorrow', 'nextWeek', 'nextMonth', 'thisMonth',
] as const;
export const AVERAGES: Readonly<Record<number, Pick<Rule<'average'>, 'below' | 'orEqual'>>> =
  { 0x19: {}, 0x1a: { below: true }, 0x1d: { orEqual: true }, 0x1e: { below: true, orEqual: true } };

export const VALIDATION_TYPES: readonly Validation['type'][] = [
  'any', 'whole', 'decimal', 'list', 'date', 'time', 'textLength', 'custom',
];
export const VALIDATION_OPERATORS: readonly Comparison[] =
  ['between', 'notBetween', 'equal', 'notEqual', 'greaterThan', 'lessThan', 'greaterThanOrEqual', 'lessThanOrEqual'];
export const VALIDATION_ERRORS = ['stop', 'warning', 'information'] as const;
export const IME_MODES = [
  undefined, 'on', 'off', 'disabled', 'hiragana', 'fullKatakana', 'halfKatakana', 'fullAlpha', 'halfAlpha', 'fullHangul',
  'halfHangul',
] as const;

// What filters and dates go by, by number.
export const DYNAMIC_FILTERS: Readonly<Record<number, string>> = {
  1: 'aboveAverage', 2: 'belowAverage', 8: 'tomorrow', 9: 'today', 10: 'yesterday', 11: 'nextWeek', 12: 'thisWeek',
  13: 'lastWeek', 14: 'nextMonth', 15: 'thisMonth',
  16: 'lastMonth', 17: 'nextQuarter', 18: 'thisQuarter', 19: 'lastQuarter', 20: 'nextYear', 21: 'thisYear', 22: 'lastYear',
  23: 'yearToDate',
  24: 'Q1', 25: 'Q2', 26: 'Q3', 27: 'Q4',
  ...Object.fromEntries(Array.from({ length: 12 }, (_, month) => [28 + month, `M${month + 1}`])),
};
export const DATE_GROUPS = ['year', 'month', 'day', 'hour', 'minute', 'second'] as const;
export const SORT_BY = ['value', 'cellColor', 'fontColor', 'icon'] as const;
// Of pivot tables: which of their items are shown, and as what the data is shown.
const LABELS = ['Equal', 'NotEqual', 'BeginsWith', 'NotBeginsWith', 'EndsWith', 'NotEndsWith', 'Contains', 'NotContains'];
const SIZES = ['GreaterThan', 'GreaterThanOrEqual', 'LessThan', 'LessThanOrEqual', 'Between', 'NotBetween'];
export const PIVOT_FILTERS: readonly string[] = [
  'unknown', 'count', 'percent', 'sum', ...[...LABELS, ...SIZES].map((name) => `caption${name}`),
  ...['Equal', 'NotEqual', ...SIZES].map((name) => `value${name}`),
  'dateEqual', 'dateOlderThan', 'dateNewerThan', 'dateBetween', ...['tomorrow', 'today', 'yesterday'],
  ...['Week', 'Month', 'Quarter', 'Year'].flatMap((unit) => [`next${unit}`, `this${unit}`, `last${unit}`]), 'yearToDate', 'Q1',
  'Q2', 'Q3', 'Q4',
  ...Array.from({ length: 12 }, (_, month) => `M${month + 1}`), 'dateNotEqual', 'dateOlderThanOrEqual', 'dateNewerThanOrEqual',
  'dateNotBetween',
];
export const DATA_AS: readonly string[] = [
  'normal', 'difference', 'percent', 'percentDiff', 'runTotal', 'percentOfRow', 'percentOfCol', 'percentOfTotal', 'index',
  'percentOfParentRow', 'percentOfParentCol', 'percentOfParent',
  'percentOfRunningTotal', 'rankAscending', 'rankDescending',
];
export const TOTALS = [undefined, 'average', 'count', 'countNums', 'max', 'min', 'sum', 'stdDev', 'var', 'custom'] as const;
