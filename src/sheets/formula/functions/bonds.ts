// Securities: coupons, accrued interest, prices and yields, for each of the ways to count days.
import type { CellError } from '../../model.ts';
import { solveFor } from '../numeric/quantile.ts';
import { daysInMonth, fromSerial, LAST_DATE, offsetOf, toSerial } from '../dates.ts';
import {
  type At, type Definition, type Functions, fnAt, floored, integer, logical, noLogical, number, omittable, optional, type Param, toolPak,
} from '../signature.ts';
import { isError, NUM } from '../values.ts';
import { type Basis, bondDays, days360, isBasis, isLastOfMonth, periodDays, yearFraction } from './daycount.ts';

type Answer = number | CellError;

// ---- coupon dates ----

// Coupons are paid this many months before or after a date; on the last day of the month if that is one, unless a step `loses` that: 31 August,
// 28 February, 28 August.
function stepped(serial: number, months: number, date1904: boolean, loses = false): number {
  if (months === 0) return serial; // the fictitious 29 February 1900 would otherwise become the 28th
  const parts = fromSerial(serial, date1904);
  const index = parts.year * 12 + parts.month - 1 + months;
  const year = Math.floor(index / 12), month = index - year * 12 + 1, last = daysInMonth(year, month);
  return toSerial(year, month, !loses && isLastOfMonth(parts) ? last : Math.min(parts.day, last), date1904);
}

interface Terms { readonly settlement: number; readonly maturity: number; readonly frequency: number; readonly basis: Basis; readonly date1904: boolean }
interface Period {
  readonly previous: number;
  readonly next: number;
  readonly count: number;                  // of coupons from the settlement on
  readonly length: number;                 // in days
  readonly fits: number;                   // the same by the days from one coupon to the other
  readonly passed: number;                 // days since the last coupon
  readonly left: number;                   // days until the next one
  readonly apart: number;                  // the same, counted from one day to the other
  readonly isEarly: boolean;               // the last coupon would be before the first day that there is
}

const daysBetween = (from: number, to: number, basis: Basis, date1904: boolean): number => {
  if (basis !== 0 && basis !== 4) return to - from;
  const a = fromSerial(from, date1904), b = fromSerial(to, date1904);
  return basis === 0 ? bondDays(a, b) : days360(a, b, true);
};
const lengthOf = (from: number, to: number, frequency: number, basis: Basis): number => (basis === 1 ? to - from : (basis === 3 ? 365 : 360) / frequency);

function periodOf({ settlement, maturity, frequency, basis, date1904 }: Terms): Period {
  const months = 12 / frequency;
  const from = fromSerial(settlement, date1904), to = fromSerial(maturity, date1904);
  let count = Math.max(0, Math.floor(((to.year - from.year) * 12 + to.month - from.month) / months) - 1);
  while (stepped(maturity, -(count + 1) * months, date1904) > settlement) count++;
  while (count > 0 && stepped(maturity, -count * months, date1904) <= settlement) count--;
  const before = stepped(maturity, -(count + 1) * months, date1904), previous = Math.max(-offsetOf(date1904), before), next = stepped(maturity, -count * months, date1904);
  const length = lengthOf(previous, next, frequency, basis), fits = basis === 0 ? periodDays(fromSerial(previous, date1904), fromSerial(next, date1904)) : length;
  const passed = daysBetween(previous, settlement, basis, date1904);
  return { isEarly: before < 1 - offsetOf(date1904), previous, next, count: count + 1, length, fits, passed, left: basis === 0 || basis === 4 ? length - passed : next - settlement, apart: basis === 0 ? fits - passed : daysBetween(settlement, next, basis, date1904) };
}

const isFrequency = (value: number): boolean => value === 1 || value === 2 || value === 4;
const bondDate: Param<number> = { ...floored, convert: (result, at) => {
  const day = floored.convert(result, at);
  return typeof day === 'number' && (day < 0 || day > LAST_DATE - offsetOf(at.book.date1904)) ? NUM : day;
} };

const frequencyOf: Param<number> = { ...integer, convert: (result, at) => {
  const frequency = integer.convert(result, at);
  return typeof frequency === 'number' && !isFrequency(frequency) ? NUM : frequency;
} };
const deferred = <T>(param: Param<T>): Param<T | CellError> => ({ ...param, errors: true });

// COUP checks both dates together before it even reads the frequency or the basis.
const coupon = (answer: (period: Period, terms: Terms) => Answer) => fnAt(
  [bondDate, bondDate, deferred(frequencyOf), optional(deferred(floored))], (at, settlement, maturity, frequency, basis = 0) => {
  if (settlement >= maturity) return NUM;
  if (isError(frequency)) return frequency;
  if (isError(basis)) return basis;
  if (!isBasis(basis)) return NUM;
  const terms = { settlement, maturity, frequency, basis, date1904: at.book.date1904 };
  return answer(periodOf(terms), terms);
});

// The days of a period by the calendar as COUPDAYS has them, though prices do not go by it: the dates before maturity lose their day in a short
// month, and before a coupon at the end of a month was one at the end of a month.
function calendarDays({ settlement, maturity, frequency, date1904 }: Terms): number {
  const months = 12 / frequency;
  let next = maturity;
  for (let previous = maturity; previous > settlement; previous = stepped(next, -months, date1904, true)) next = previous;
  // COUPDAYS recognizes the 29th as February's last day, but counts real days if it has to go back to 1899.
  const before = (end: number): number => {
    if (!date1904 && end === 60) return toSerial(1900, 3 - months, 0);
    return stepped(end, -months, date1904, !date1904 && end === 59);
  };
  const start = before(next);
  if (!date1904 && start === 0 && settlement === 0) return -before(0); // a coupon on day zero ends this period
  if (settlement < start) return start - Math.max(-offsetOf(date1904), before(start));
  return next - start - (!date1904 && start < 1 && next >= 60 ? 1 : 0);
}

// ACCRINT walks forward to the coupon before settlement, then back to the issue. A short month changes the day
// of every following coupon unless the first payment was at month end. Excel measures the most recent fraction
// by the period before the first payment, even when that payment was years earlier.
function accruedPeriods(issue: number, first: number, settlement: number, frequency: number, basis: Basis, fromIssue: boolean, date1904: boolean): Answer {
  const months = 12 / frequency, loses = !isLastOfMonth(fromSerial(first, date1904));
  const step = (date: number, direction: number): number => stepped(date, direction * months, date1904, loses);
  const offset = offsetOf(date1904), before = step(first, -1);
  if (issue + offset < 1 || first + offset < 1) return NUM;
  let last = before;
  if (fromIssue) {
    for (let next = first; next < settlement; ) {
      last = next;
      next = step(last, 1);
      if (next + offset > LAST_DATE) return NUM;
    }
  }
  if (last + offset < 1) return NUM;
  const length = lengthOf(Math.max(-offset, before), first, frequency, basis);
  let total = daysBetween(Math.max(issue, last), settlement, basis, date1904) / length;
  while (last > issue) {
    const prior = step(last, -1);
    if (prior + offset < 1) return 0; // Excel drops the interest if an earlier coupon would precede 1900
    if (prior < issue) {
      const days = basis === 0 || basis === 2 ? periodDays(fromSerial(prior, date1904), fromSerial(last, date1904))
        : basis === 3 ? length : daysBetween(prior, last, basis, date1904);
      return total + daysBetween(issue, last, basis, date1904) / days;
    }
    if (fromIssue) total++;
    last = prior;
  }
  return total;
}

// ---- prices ----

function priceOf(terms: Terms, rate: number, yearly: number, redemption: number): number {
  const { count, length, passed } = periodOf(terms);
  const { frequency } = terms;
  const payment = (100 * rate) / frequency, step = yearly / frequency, share = 1 - passed / length;
  const accrued = (payment * passed) / length;
  if (count === 1) return (payment + redemption) / (1 + share * step) - accrued;
  let value = redemption / (1 + step) ** (count - 1 + share);
  for (let k = 0; k < count; k++) value += payment / (1 + step) ** (k + share);
  return value - accrued;
}

// Prices fall as yields rise.
function yieldFor(price: number, priceAt: (yearly: number) => number, guess = 0.05): Answer {
  let low = -0.99, high = Math.max(1, guess * 2);
  while (priceAt(high) > price && high < 1e6) high *= 4;
  if (!(priceAt(low) >= price && priceAt(high) <= price)) return NUM;
  return solveFor(-price, (yearly) => -priceAt(yearly), (yearly) => (priceAt(yearly - 1e-6) - priceAt(yearly + 1e-6)) / 2e-6, low, high, guess);
}

function duration(terms: Terms, rate: number, yearly: number): number {
  const { count, length, passed } = periodOf(terms), left = length - passed; // not the days there are until the next coupon, unlike a price
  const { frequency } = terms;
  const payment = (100 * rate) / frequency, factor = 1 + yearly / frequency;
  let weighted = 0, value = 0;
  for (let k = 0; k < count; k++) {
    const time = k + left / length, discount = factor ** time;
    if (!Number.isFinite(discount)) return NaN;
    const worth = (payment + (k === count - 1 ? 100 : 0)) / discount;
    weighted += time * worth;
    value += worth;
  }
  return weighted / value / frequency;
}

// ---- odd first and last periods ----

// How many coupon periods there are between two dates, counted in periods that begin or end at `anchor`. A whole one is 1,
// however many days it has, except the first if it `startsInDays`.
function periodsBetween(from: number, to: number, anchor: number, { frequency, basis, date1904 }: Pick<Terms, 'frequency' | 'basis' | 'date1904'>, startsInDays = false): number {
  const months = 12 / frequency;
  let k = 0;
  while (stepped(anchor, k * months, date1904) > from) k--;
  while (stepped(anchor, (k + 1) * months, date1904) <= from) k++;
  let total = 0;
  for (; ; k++) {
    const start = stepped(anchor, k * months, date1904), end = stepped(anchor, (k + 1) * months, date1904);
    if (start >= to) return total;
    if (start >= from && end <= to && !(startsInDays && total === 0)) total++;
    else total += daysBetween(Math.max(start, from), Math.min(end, to), basis, date1904) / lengthOf(start, end, frequency, basis);
  }
}

function oddFirstPrice(terms: Terms, issue: number, first: number, rate: number, yearly: number, redemption: number): number {
  const { settlement, maturity, frequency, date1904 } = terms;
  const payment = (100 * rate) / frequency, factor = 1 + yearly / frequency;
  let coupons = 0;
  while (stepped(maturity, (-coupons * 12) / frequency, date1904) > first) coupons++;
  const until = periodsBetween(settlement, first, first, terms, true);
  let value = redemption / factor ** (coupons + until) + (payment * periodsBetween(issue, first, first, terms)) / factor ** until;
  for (let k = 1; k <= coupons; k++) value += payment / factor ** (k + until);
  return value - payment * periodsBetween(issue, settlement, first, terms);
}

interface Shares { readonly whole: number; readonly passed: number; readonly left: number }

// The time from the last coupon to maturity, until the settlement and after it, in periods that go on from the last coupon. Measured with
// Excel: only the first two take a period that is over for a whole one, and only the first knows the end of a month at maturity.
function afterLast(last: number, settlement: number, maturity: number, { frequency, basis, date1904 }: Pick<Terms, 'frequency' | 'basis' | 'date1904'>): Shares {
  const months = 12 / frequency, from = fromSerial(last, date1904), to = fromSerial(maturity, date1904), dayOf = (one: typeof to): number => (isLastOfMonth(one) ? 31 : one.day);
  const apart = (to.year - from.year) * 12 + to.month - from.month, count = Math.ceil(apart / months) + (apart % months === 0 && dayOf(to) > dayOf(from) ? 1 : 0);
  const between = (a: number, b: number): number => daysBetween(a, b, basis, date1904);
  const period = (a: number, b: number): number => (basis === 0 ? periodDays(fromSerial(a, date1904), fromSerial(b, date1904)) : between(a, b));
  let whole = count - 1, passed = 0, left = 0;
  for (let k = 0, start = last; k < count; k++) {
    const end = stepped(start, months, date1904, true), length = period(start, end);
    // A February coupon can put even the last period's end before settlement. Then that period, too, is over.
    if (k === count - 1) whole += settlement > end ? 1 : period(start, maturity) / length;
    passed += settlement > end ? 1 : settlement > start ? between(start, settlement) / length : 0;
    if (settlement < end) left += between(Math.max(settlement, start), Math.min(end, maturity)) / length;
    start = end;
  }
  return { whole, passed, left };
}

const odd: { readonly first: readonly Param<number>[]; readonly last: readonly Param<number>[] } = {
  first: [bondDate, bondDate, bondDate, bondDate, number, number, number, frequencyOf],
  last: [bondDate, bondDate, bondDate, number, number, number, frequencyOf],
};
const oddFirst = (answer: (terms: Terms, issue: number, first: number, rate: number, given: number, redemption: number) => Answer) =>
  fnAt([...odd.first, optional(floored)], (at, ...args) => {
    const [settlement, maturity, issue, first, rate, given, redemption, frequency, basis = 0] = args as number[] as [number, number, number, number, number, number, number, number, number?];
    if (!isBasis(basis) || rate < 0 || given < 0 || redemption <= 0) return NUM;
    if (!(maturity > first && first > settlement && settlement > issue)) return NUM;
    const { date1904 } = at.book;
    for (let k = 1, date = maturity; date !== first; k++) if ((date = stepped(maturity, (-12 * k) / frequency, date1904)) < first) return NUM; // it is no date of a coupon
    return answer({ settlement, maturity, frequency, basis, date1904 }, issue, first, rate, given, redemption);
  });
const oddLast = (answer: (shares: Shares, payment: number, frequency: number, given: number, redemption: number) => Answer) =>
  fnAt([...odd.last, optional(floored)], (at, ...args) => {
    const [settlement, maturity, last, rate, given, redemption, frequency, basis = 0] = args as number[] as [number, number, number, number, number, number, number, number?];
    if (!isBasis(basis) || rate < 0 || given < 0 || redemption <= 0 || !(maturity > settlement && settlement > last)) return NUM;
    const terms = { settlement: last, maturity, frequency, basis, date1904: at.book.date1904 };
    if (periodOf(terms).isEarly) return NUM;
    return answer(afterLast(last, settlement, maturity, terms), (100 * rate) / frequency, frequency, given, redemption);
  });

// ---- without coupons ----

// In the price and discount functions the last argument is checked first. If it is good, the first error
// among the others counts as usual.
const dayBasis: Param<Basis> = { ...floored, convert: (result, at) => {
  const basis = floored.convert(result, at);
  return typeof basis !== 'number' || isBasis(basis) ? basis : NUM;
} };
const basisFirst = (definition: Definition): Definition => ({
  ...definition,
  params: definition.params.map((param) => param.optional ? param : deferred(param)),
  run: (...args) => args.find(isError) ?? definition.run(...args),
});

// Two dates, two numbers and a basis: the answer from the numbers and the part of a year between the dates.
const simple = (answer: (years: number, a: number, b: number) => Answer) => basisFirst(fnAt(
  [bondDate, bondDate, number, number, optional(dayBasis)], (at, settlement, maturity, a, b, basis = 0) => {
    if (settlement >= maturity || a <= 0 || b <= 0) return NUM;
    return answer(yearFraction(settlement, maturity, basis, at.book.date1904), a, b);
  },
));
// With the interest paid at maturity. Years have the length of those from the issue to the settlement, where that differs.
const atMaturity = (answer: (years: Shares, rate: number, given: number) => Answer) =>
  basisFirst(fnAt([bondDate, bondDate, bondDate, number, number, optional(dayBasis)], (at, settlement, maturity, issue, rate, given, basis = 0) => {
    if (issue >= settlement || settlement >= maturity || rate < 0 || given < 0) return NUM;
    const { date1904 } = at.book, passed = yearFraction(issue, settlement, basis, date1904);
    const whole = basis === 1 ? (passed * (maturity - issue)) / (settlement - issue) : yearFraction(issue, maturity, basis, date1904);
    return answer({ whole, passed, left: whole - passed }, rate, given);
  }));
const treasury = (answer: (days: number, given: number) => Answer) => fnAt([bondDate, bondDate, number], (at, settlement, maturity, given) => {
  const { year, month, day } = fromSerial(settlement, at.book.date1904);
  if (given <= 0 || settlement >= maturity || maturity > toSerial(year + 1, month, day, at.book.date1904)) return NUM;
  return answer(maturity - settlement, given);
});

const priced = (at: At, settlement: number, maturity: number, frequency: number, basis: number): Terms | undefined => {
  if (settlement >= maturity || !isFrequency(frequency) || !isBasis(basis)) return undefined;
  const terms = { settlement, maturity, frequency, basis, date1904: at.book.date1904 };
  return periodOf(terms).isEarly ? undefined : terms;
};

const withYield = (answer: (terms: Terms, rate: number, yearly: number) => number) =>
  fnAt([bondDate, bondDate, number, number, frequencyOf, optional(floored)], (at, settlement, maturity, rate, yearly, frequency, basis = 0) => {
    const terms = priced(at, settlement, maturity, frequency, basis);
    return !terms || rate < 0 || yearly < 0 ? NUM : answer(terms, rate, yearly);
  });

export const functions: Functions = toolPak({
  COUPPCD: coupon(({ previous }) => previous),
  COUPNCD: coupon(({ next }) => next),
  COUPNUM: coupon(({ count, isEarly }) => (isEarly ? NUM : count)),
  COUPDAYS: coupon(({ length }, terms) => (terms.basis === 1 ? calendarDays(terms) : length)),
  COUPDAYBS: coupon(({ passed }) => passed),
  COUPDAYSNC: coupon(({ apart }) => apart),

  PRICE: basisFirst(fnAt([bondDate, bondDate, number, number, number, integer, optional(dayBasis)], (at, settlement, maturity, rate, yearly, redemption, frequency, basis = 0) => {
    const terms = priced(at, settlement, maturity, frequency, basis);
    return !terms || rate < 0 || yearly < 0 || redemption <= 0 ? NUM : priceOf(terms, rate, yearly, redemption);
  })),
  YIELD: basisFirst(fnAt([bondDate, bondDate, number, number, number, integer, optional(dayBasis)], (at, settlement, maturity, rate, price, redemption, frequency, basis = 0) => {
    const terms = priced(at, settlement, maturity, frequency, basis);
    if (!terms || rate < 0 || price <= 0 || redemption <= 0) return NUM;
    const { count, previous, passed } = periodOf(terms);
    if (count > 1) return yieldFor(price, (yearly) => priceOf(terms, rate, yearly, redemption), rate || 0.05);
    // With only one coupon left, Excel uses the actual period for all three actual-day bases.
    const left = daysBetween(settlement, maturity, basis, terms.date1904);
    const length = basis === 0 || basis === 4 ? 360 / frequency : maturity - previous;
    const payment = (100 * rate) / frequency;
    return left === 0 ? 0 : ((redemption + payment) / (price + payment * passed / length) - 1) * frequency * length / left;
  })),
  DURATION: withYield(duration),
  MDURATION: withYield((terms, rate, yearly) => duration(terms, rate, yearly) / (1 + yearly / terms.frequency)),

  ODDFPRICE: oddFirst(oddFirstPrice),
  ODDFYIELD: oddFirst((terms, issue, first, rate, price, redemption) => price === 0 ? NUM : yieldFor(price, (yearly) => oddFirstPrice(terms, issue, first, rate, yearly, redemption), rate || 0.05)),
  ODDLPRICE: oddLast(({ whole, passed, left }, payment, frequency, yearly, redemption) => (redemption + whole * payment) / (1 + (left * yearly) / frequency) - passed * payment),
  ODDLYIELD: oddLast(({ whole, passed, left }, payment, frequency, price, redemption) => price === 0 ? NUM : left === 0 ? 0 :
    (((redemption + whole * payment) / (price + passed * payment) - 1) * frequency) / left),

  DISC: simple((years, price, redemption) => (redemption - price) / redemption / years),
  INTRATE: simple((years, investment, redemption) => (redemption - investment) / investment / years),
  RECEIVED: simple((years, investment, discount) => (discount * years >= 1 ? NUM : investment / (1 - discount * years))),
  PRICEDISC: simple((years, discount, redemption) => redemption * (1 - discount * years)),
  YIELDDISC: simple((years, price, redemption) => (redemption / price - 1) / years),
  PRICEMAT: atMaturity(({ whole, passed, left }, rate, yearly) => (100 + whole * rate * 100) / (1 + left * yearly) - passed * rate * 100),
  YIELDMAT: atMaturity(({ whole, passed, left }, rate, price) => (price <= 0 ? NUM : ((1 + whole * rate) / (price / 100 + passed * rate) - 1) / left)),
  TBILLPRICE: treasury((days, discount) => (discount * days >= 360 ? NUM : 100 * (1 - (discount * days) / 360))),
  TBILLYIELD: treasury((days, price) => ((100 - price) / price) * (360 / days)),
  TBILLEQ: treasury((days, discount) => {
    if (days <= 182) return (365 * discount) / (360 - discount * days);
    // Over half a year the interest of the first half earns interest.
    const price = (100 - (discount * 100 * days) / 360) / 100, share = days / (days === 366 ? 366 : 365);
    const root = share * share - (2 * share - 1) * (1 - 1 / price);
    return root < 0 ? NUM : (2 * (Math.sqrt(root) - share)) / (2 * share - 1);
  }),

  ACCRINTM: fnAt([bondDate, bondDate, number, omittable(noLogical(number)), optional(floored)], (at, issue, settlement, rate, par = 1000, basis = 0) =>
    (!isBasis(basis) || issue >= settlement || rate <= 0 || par <= 0 ? NUM : par * rate * yearFraction(issue, settlement, basis, at.book.date1904))),
  ACCRINT: fnAt([bondDate, bondDate, bondDate, number, omittable(noLogical(number)), frequencyOf, optional(floored), optional(logical)],
    (at, issue, first, settlement, rate, par = 1000, frequency, basis = 0, fromIssue = true) => {
      if (!isBasis(basis) || issue >= settlement || rate <= 0 || par <= 0) return NUM;
      const periods = accruedPeriods(issue, first, settlement, frequency, basis, fromIssue, at.book.date1904);
      return typeof periods === 'number' ? ((par * rate) / frequency) * periods : periods;
    }),

  AMORLINC: fnAt([number, bondDate, bondDate, number, integer, number, optional(deferred(dayBasis))], (at, cost, purchased, first, salvage, period, rate, basis = 0) => {
    if (basis === 2 || purchased > first || rate <= 0 || cost <= 0 || salvage < 0 || salvage > cost || period < 0) return NUM;
    if (isError(basis)) return basis;
    const each = cost * rate, start = Math.min(cost - salvage, each * yearFraction(purchased, first, basis, at.book.date1904));
    const left = cost - salvage - start, whole = Math.floor(left / each);
    return period === 0 ? start : period <= whole ? each : period === whole + 1 ? Math.max(0, left - each * whole) : 0;
  }),
  AMORDEGRC: fnAt([number, bondDate, bondDate, number, integer, number, optional(deferred(dayBasis))], (at, cost, purchased, first, salvage, period, rate, basis = 0) => {
    if (basis === 2 || purchased > first || rate <= 0 || cost <= 0 || salvage < 0 || salvage > cost || period < 0) return NUM;
    if (isError(basis)) return basis;
    const life = 1 / rate, times = life <= 4 ? 1.5 : life <= 6 ? 2 : 2.5, last = Math.ceil(life) - 1;
    if (life <= 2) return NUM;
    if (salvage === cost) return 0;
    const round = (value: number): number => Math.floor(value + 0.5);
    let amount = round(Math.min(cost - salvage, yearFraction(purchased, first, basis, at.book.date1904) * cost * rate * times)), left = cost - amount;
    // Only the first is rounded before it goes on. Half of what is left goes in the last period but one, and the rest in the last.
    for (let n = 1; n <= period; n++) {
      if (n > last || left < salvage) return 0;
      amount = n === last ? left : n === last - 1 ? left / 2 : left * rate * times;
      left -= amount;
    }
    return round(amount);
  }),
});
