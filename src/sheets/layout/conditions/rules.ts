// Conditional formats: which of a cell's rules hold, and what they make of it together. The rule with the lowest priority
// number wins where two say something about the same property.
import { resolveColor, type ColorContext, type Rgba, toHex } from '../../../core/color.ts';
import type { CellRange } from '../../grid.ts';
import { internFormat, mergeFormat } from '../../format.ts';
import type { CellFormat, Comparison, ConditionalFormat, ConditionalRule, DataBar, Scalar, Sheet, Threshold, Workbook } from '../../model.ts';
import { generalText } from '../../number/index.ts';
import { bounds, parseRanges } from '../../refs.ts';
import { cellsOf, type CellSource, type SheetEnvironment } from '../environment.ts';
import { memoize } from '../memo.ts';
import { RangeIndex } from '../ranges.ts';
import { looksOf } from '../look.ts';
import { countKey, countsOf, percentile, statisticsOf } from './statistics.ts';

export interface CellConditions {
  readonly format?: CellFormat;
  readonly bar?: Bar;
  readonly icon?: { readonly set: string; readonly icon: number };
  readonly hidesValue?: boolean;           // only the bar or the icon is shown
}

// A bar in a cell, as fractions of the cell's width from where it begins: the left, or the right if `reversed`.
export interface Bar {
  readonly from: number;
  readonly to: number;
  readonly axis?: number;                  // where the line at zero is
  readonly negative: boolean;
  readonly reversed: boolean;
  readonly rule: DataBar;
}

interface Rule {
  readonly condition: ConditionalFormat;
  readonly ranges: readonly CellRange[];
}
type At = { readonly sheet: number; readonly row: number; readonly column: number };

// What the rules need to be judged.
interface Judge {
  readonly cells: CellSource;
  readonly sheets: readonly Sheet[];
  readonly colors: ColorContext;
  readonly now: Date;
  readonly date1904: boolean;
  readonly rtl: boolean;
  readonly counts: boolean;                // truth values are numbers
}

const rulesOf = memoize((conditions: readonly ConditionalFormat[]): RangeIndex<Rule> => new RangeIndex(
  conditions.toSorted((a, b) => a.priority - b.priority).flatMap((condition) => {
    const ranges = parseRanges(condition.ranges), rule = { condition, ranges };
    return ranges.map((range) => ({ range, value: rule }));
  })));

export type ConditionSource = (row: number, column: number, value: Scalar | undefined) => CellConditions | undefined;

// The conditional formats of an area. Undefined: there are none.
export function conditionsIn(workbook: Workbook, sheet: number, area: CellRange, environment: SheetEnvironment): ConditionSource | undefined {
  const { conditions, view } = workbook.sheets[sheet]!;
  const found = conditions?.length ? rulesOf(conditions).in(area) : [];
  if (!found.length) return undefined;
  const judge: Judge = {
    cells: cellsOf(workbook, environment), sheets: workbook.sheets, colors: looksOf(workbook, environment.fonts).colors,
    now: environment.now ?? new Date(), date1904: workbook.calculation.date1904 === true, rtl: view?.rtl === true,
    counts: workbook.dialect === 'opendocument',
  };
  return (row, column, value) => {
    let result: { -readonly [K in keyof CellConditions]: CellConditions[K] } | undefined;
    let last: Rule | undefined;
    for (const { range, value: rule } of found) {
      if (row < range.top || row > range.bottom || column < range.left || column > range.right || rule === last) continue;
      last = rule;
      const made = judgeRule(rule, value, { sheet, row, column }, judge);
      if (!made) continue;
      const { format, ...marks } = made;
      result = { ...marks, ...result, ...(format && { format: result?.format ? mergeFormat(format, result.format) : format }) };
      if (rule.condition.stop) break;
    }
    return result?.format ? { ...result, format: internFormat(result.format) } : result;
  };
}

function judgeRule({ condition, ranges }: Rule, value: Scalar | undefined, at: At, judge: Judge): CellConditions | undefined {
  const { rule } = condition;
  switch (rule.type) {
    case 'scale': {
      const color = typeof value === 'number' ? scaleColor(rule, value, ranges, at, judge) : undefined;
      return color && { format: { fill: { type: 'pattern', pattern: 'solid', color: { rgb: toHex(color) } } } };
    }
    case 'bar': {
      const bar = typeof value === 'number' ? barOf(rule, value, ranges, at, judge) : undefined;
      return bar && { bar, ...(rule.showValue === false && { hidesValue: true }) };
    }
    case 'icons': {
      const icon = typeof value === 'number' ? iconOf(rule, value, ranges, at, judge) : undefined;
      return icon && { ...(icon.set !== 'NoIcons' && { icon }), ...(rule.showValue === false && { hidesValue: true }) };
    }
    default: return holds(rule, value, ranges, at, judge) ? { format: condition.format ?? {} } : undefined;
  }
}

// ---- yes or no ----

type Plain = Exclude<ConditionalRule, { readonly type: 'scale' | 'bar' | 'icons' }>;

function holds(rule: Plain, value: Scalar | undefined, ranges: readonly CellRange[], at: At, judge: Judge): boolean {
  const isError = typeof value === 'object', text = (): string => textOf(value);
  switch (rule.type) {
    case 'cell': {
      if (isError) return false;
      const counted = <T>(value: T): T | number => (judge.counts && typeof value === 'boolean' ? Number(value) : value);
      const [a, b] = rule.formulas.map((formula) => counted(evaluate(formula, at, ranges, judge)));
      return a !== undefined && compares(rule.operator, counted(value), a, b);
    }
    case 'formula': return isTrue(evaluate(rule.formulas[0] ?? '', at, ranges, judge));
    case 'text': {
      if (rule.formulas?.[0] && judge.cells.evaluate !== undefined) {
        const result = evaluate(rule.formulas[0], at, ranges, judge);
        if (typeof result === 'boolean') return result;
      }
      if (isError) return false;
      const all = text().toLowerCase(), part = rule.text.toLowerCase();
      return rule.operator === 'contains' ? all.includes(part) : rule.operator === 'notContains' ? !all.includes(part)
        : rule.operator === 'beginsWith' ? all.startsWith(part) : all.endsWith(part);
    }
    case 'date': return typeof value === 'number' && isInPeriod(rule.period, value, judge);
    case 'blanks': return !isError && text().trim() === '';
    case 'noBlanks': return isError || text().trim() !== '';
    case 'errors': return isError;
    case 'noErrors': return !isError;
    case 'duplicates': case 'unique': {
      if (value === undefined || value === '') return false;
      const count = countsOf(judge.cells, judge.sheets, at.sheet, ranges).get(countKey(value)) ?? 0;
      return rule.type === 'unique' ? count === 1 : count > 1;
    }
    case 'top': {
      const { numbers } = statisticsOf(judge.cells, judge.sheets, at.sheet, ranges);
      const count = Math.min(numbers.length, Math.max(1, rule.percent ? Math.floor((numbers.length * rule.rank) / 100) : rule.rank));
      if (typeof value !== 'number' || !count) return false;
      return rule.bottom ? value <= numbers[count - 1]! : value >= numbers[numbers.length - count]!;
    }
    case 'average': {
      if (typeof value !== 'number') return false;
      const { average, deviation } = statisticsOf(judge.cells, judge.sheets, at.sheet, ranges);
      const limit = average + (rule.below ? -1 : 1) * (rule.deviations ?? 0) * deviation;
      return (rule.orEqual === true && value === limit) || (rule.below ? value < limit : value > limit);
    }
  }
}

const textOf = (value: Scalar | undefined): string =>
  (value === undefined ? '' : typeof value === 'number' ? generalText(value) ?? ''
    : typeof value === 'boolean' ? String(value).toUpperCase() : typeof value === 'object' ? value.error : value);

const isTrue = (value: Scalar | undefined): boolean => value === true || (typeof value === 'number' && value !== 0);

const LITERAL = /^=?\s*(?:([-+]?\d+(?:\.\d*)?(?:e[-+]?\d+)?)|"((?:[^"]|"")*)"|(true|false))\s*$/i;

// A formula's result. Most are constants, for which nothing has to be calculated.
function evaluate(formula: string, at: At, ranges: readonly CellRange[], { cells }: Judge): Scalar | undefined {
  const [, number, text, truth] = LITERAL.exec(formula) ?? [];
  if (number !== undefined) return Number(number);
  if (text !== undefined) return text.replaceAll('""', '"');
  if (truth !== undefined) return truth.toLowerCase() === 'true';
  const { top: row, left: column } = bounds(ranges)!; // that is where relative places count from
  const result = cells.evaluate(formula, at, { sheet: at.sheet, row, column });
  if (result === null) return undefined;
  if (typeof result === 'object' && 'values' in result) return result.values[0] ?? undefined;
  return result;
}

const RANK = { number: 0, string: 1, boolean: 2 } as const;

// As formulas compare: numbers come before text, text before truth values, and an empty cell is 0 or no text.
function compare(a: Scalar | undefined, b: Scalar): number {
  const left = a ?? (typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0);
  if (typeof left === 'object' || typeof b === 'object') return NaN;
  if (typeof left !== typeof b) return RANK[typeof left as 'number'] - RANK[typeof b as 'number'];
  if (typeof left === 'string') {
    return left.toLowerCase() === (b as string).toLowerCase() ? 0 : left.localeCompare(b as string, 'en', { sensitivity: 'accent' });
  }
  return Number(left) - Number(b);
}

function compares(operator: Comparison, value: Scalar | undefined, a: Scalar, b: Scalar = a): boolean {
  const first = compare(value, a), second = compare(value, b);
  switch (operator) {
    case 'lessThan': return first < 0;
    case 'lessThanOrEqual': return first <= 0;
    case 'equal': return first === 0;
    case 'notEqual': return first !== 0;
    case 'greaterThanOrEqual': return first >= 0;
    case 'greaterThan': return first > 0;
    case 'between': return (first >= 0 && second <= 0) || (first <= 0 && second >= 0);
    case 'notBetween': return !((first >= 0 && second <= 0) || (first <= 0 && second >= 0));
  }
}

const DAY = 86_400_000;

function isInPeriod(period: string, value: number, { now, date1904 }: Judge): boolean {
  const today = Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(1899, 11, 30)) / DAY) - (date1904 ? 1462 : 0);
  const day = Math.floor(value), away = day - today, week = today - now.getDay();     // weeks begin on Sunday
  const monthsAway = (): number => {
    const date = new Date(Date.UTC(1899, 11, 30) + (day + (date1904 ? 1462 : 0)) * DAY);
    return (date.getUTCFullYear() - now.getFullYear()) * 12 + date.getUTCMonth() - now.getMonth();
  };
  switch (period) {
    case 'today': return away === 0;
    case 'yesterday': return away === -1;
    case 'tomorrow': return away === 1;
    case 'last7Days': return away <= 0 && away > -7;
    case 'lastWeek': return day >= week - 7 && day < week;
    case 'thisWeek': return day >= week && day < week + 7;
    case 'nextWeek': return day >= week + 7 && day < week + 14;
    case 'lastMonth': return monthsAway() === -1;
    case 'thisMonth': return monthsAway() === 0;
    case 'nextMonth': return monthsAway() === 1;
    default: return false;
  }
}

// ---- scales, bars and icons ----

// Where a threshold is among the numbers of the range.
function limitOf({ type, value }: Threshold, ranges: readonly CellRange[], at: At, judge: Judge): number | undefined {
  const { numbers } = statisticsOf(judge.cells, judge.sheets, at.sheet, ranges);
  const min = numbers[0] ?? 0, max = numbers.at(-1) ?? 0;
  const own = (): number | undefined => {
    const { top: row, left: column } = bounds(ranges)!;
    const result = value === undefined ? undefined : evaluate(value, { sheet: at.sheet, row, column }, ranges, judge);
    return typeof result === 'number' ? result : undefined;
  };
  switch (type) {
    case 'min': return min;
    case 'max': return max;
    case 'autoMin': return Math.min(0, min);
    case 'autoMax': return Math.max(0, max);
    case 'percent': return min + ((max - min) * (own() ?? 0)) / 100;
    case 'percentile': return percentile(numbers, (own() ?? 0) / 100);
    default: return own();
  }
}

function scaleColor(
  { stops }: ConditionalRule & { readonly type: 'scale' }, value: number, ranges: readonly CellRange[], at: At, judge: Judge,
): Rgba | undefined {
  const places = stops.map(({ at: threshold, color }) => ({ limit: limitOf(threshold, ranges, at, judge) ?? 0, color: resolveColor(color, judge.colors) }));
  const next = places.findIndex(({ limit }) => value <= limit);
  if (next <= 0) return places.at(next)?.color;
  const a = places[next - 1]!, b = places[next]!, part = b.limit > a.limit ? (value - a.limit) / (b.limit - a.limit) : 1;
  return [0, 1, 2].map((i) => Math.round(a.color[i]! + (b.color[i]! - a.color[i]!) * part)).concat(1) as unknown as Rgba;
}

function barOf(rule: DataBar, value: number, ranges: readonly CellRange[], at: At, judge: Judge): Bar | undefined {
  const low = limitOf(rule.min, ranges, at, judge) ?? 0, high = limitOf(rule.max, ranges, at, judge) ?? 0;
  const [min, max] = low <= high ? [low, high] : [high, low], inside = Math.min(max, Math.max(min, value));
  const position = rule.axis?.position ?? 'automatic', negative = value < 0;
  const about = { negative, rule, reversed: rule.direction === 'rightToLeft' || (rule.direction !== 'leftToRight' && judge.rtl) };
  if (position !== 'none' && (min < 0 || position === 'middle')) {
    const axis = position === 'middle' ? 0.5 : max <= 0 ? 1 : -min / (max - min);
    const length = inside < 0 ? (axis * inside) / (min || -1) : max > 0 ? ((1 - axis) * inside) / max : 0;
    return { ...about, axis, from: inside < 0 ? axis - length : axis, to: inside < 0 ? axis : axis + length };
  }
  const shortest = (rule.minLength ?? 0) / 100, longest = (rule.maxLength ?? 100) / 100;
  return { ...about, from: 0, to: shortest + (longest - shortest) * (max > min ? (inside - min) / (max - min) : 1) };
}

type IconRule = ConditionalRule & { readonly type: 'icons' };
function iconOf(rule: IconRule, value: number, ranges: readonly CellRange[], at: At, judge: Judge): CellConditions['icon'] {
  const { set, thresholds, reverse, custom } = rule;
  let index = 0;
  thresholds.forEach((threshold, i) => {
    const limit = i && limitOf(threshold, ranges, at, judge);
    if (i && limit !== undefined && (threshold.exclusive ? value > limit : value >= limit)) index = i;
  });
  return custom ? custom[reverse ? custom.length - 1 - index : index] : { set, icon: reverse ? thresholds.length - 1 - index : index };
}
