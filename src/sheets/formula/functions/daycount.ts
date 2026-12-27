// How long it is from one date to another, by the rules that bonds go by: 0 is 30 days a month (US), 1 the days there are,
// 2 those of a year of 360, 3 of 365, and 4 is 30 days a month (Europe).
import { type DateParts, daysInMonth, fromSerial, isLeap } from '../dates.ts';

export type Basis = 0 | 1 | 2 | 3 | 4;
export const isBasis = (value: number): value is Basis => Number.isInteger(value) && value >= 0 && value <= 4;

// Bonds and YEARFRAC use the real calendar. Only DAYS360 counts the fictitious 29 February 1900 as the last day.
export const isLastOfMonth = ({ year, month, day }: DateParts): boolean => day === daysInMonth(year, month);

export function days360(a: DateParts, b: DateParts, european: boolean): number {
  let first = a.day, second = b.day;
  if (european) [first, second] = [Math.min(first, 30), Math.min(second, 30)];
  else {
    if (first === 31 || (a.month === 2 && (a.year === 1900 ? first === 29 : isLastOfMonth(a)))) first = 30;
    if (second === 31 && first === 30) second = 30;
  }
  return (b.year - a.year) * 360 + (b.month - a.month) * 30 + second - first;
}

// 30/360 for bonds: the end of February is the 30th at both ends, but a 31st after it stays one, unlike in DAYS360.
export function bondDays(a: DateParts, b: DateParts): number {
  const isEnd = (one: DateParts): boolean => one.month === 2 && isLastOfMonth(one), first = isEnd(a) || a.day === 31 ? 30 : a.day;
  const second = (isEnd(a) && isEnd(b)) || (b.day === 31 && a.day >= 30) ? 30 : b.day;
  return (b.year - a.year) * 360 + (b.month - a.month) * 30 + second - first;
}

// How long a period between coupons is: both ends of it may be the end of a month.
export const periodDays = (a: DateParts, b: DateParts): number => bondDays(a, isLastOfMonth(b) && (b.day === 31 || b.month === 2) ? { ...b, day: 30 } : b);

export function yearFraction(from: number, to: number, basis: Basis, date1904: boolean): number {
  if (from === to) return 0;
  const [start, end] = from < to ? [from, to] : [to, from];
  const a = fromSerial(start, date1904), b = fromSerial(end, date1904);
  const days = end - start;
  switch (basis) {
    case 0: return bondDays(a, b) / 360;
    case 2: return days / 360;
    case 3: return days / 365;
    case 4: return days360(a, b, true) / 360;
    case 1: {
      const within = a.year === b.year || (a.year + 1 === b.year && (a.month > b.month || (a.month === b.month && a.day >= b.day)));
      if (!within) {
        let total = 0;
        for (let year = a.year; year <= b.year; year++) total += isLeap(year) ? 366 : 365;
        return days / (total / (b.year - a.year + 1));
      }
      const leap = a.year === b.year ? isLeap(a.year) : (isLeap(a.year) && a.month <= 2) || (isLeap(b.year) && (b.month > 2 || (b.month === 2 && b.day === 29)));
      return days / (leap ? 366 : 365);
    }
  }
}
