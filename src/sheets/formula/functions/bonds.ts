// Securities: coupons, accrued interest, prices and yields, for each of the ways to count days.
import type { CellError } from '../../model.ts';
import { solveFor } from '../numeric/quantile.ts';
import { daysInMonth, fromSerial, LAST_DATE, toSerial } from '../dates.ts';
import { type At, type Functions, fnAt, integer, logical, number, omittable, optional, type Param, toolPak } from '../signature.ts';
import { NUM } from '../values.ts';
import { type Basis, bondDays, days360, isBasis, isLastOfMonth, yearFraction } from './daycount.ts';

type Answer = number | CellError;

// ---- coupon dates ----

// Coupons are paid this many months before or after a date; on the last day of the month if that is one.
function stepped(serial: number, months: number, date1904: boolean): number {
  const parts = fromSerial(serial, date1904);
  const index = parts.year * 12 + parts.month - 1 + months;
  const year = Math.floor(index / 12), month = index - year * 12 + 1, last = daysInMonth(year, month);
  return toSerial(year, month, isLastOfMonth(parts) ? last : Math.min(parts.day, last), date1904);
}

interface Terms { readonly settlement: number; readonly maturity: number; readonly frequency: number; readonly basis: Basis; readonly date1904: boolean }
interface Period {
  readonly previous: number;
  readonly next: number;
  readonly count: number;                  // of coupons from the settlement on
  readonly length: number;                 // in days
  readonly passed: number;                 // days since the last coupon
  readonly left: number;                   // days until the next one
  readonly apart: number;                  // the same, counted from one day to the other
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
  const previous = stepped(maturity, -(count + 1) * months, date1904), next = stepped(maturity, -count * months, date1904);
  const length = lengthOf(previous, next, frequency, basis);
  const passed = daysBetween(previous, settlement, basis, date1904);
  return { previous, next, count: count + 1, length, passed, left: basis === 0 || basis === 4 ? length - passed : next - settlement, apart: basis === 0 ? length - passed : daysBetween(settlement, next, basis, date1904) };
}

const isFrequency = (value: number): boolean => value === 1 || value === 2 || value === 4;
const isPlace = (serial: number): boolean => serial >= 0 && serial <= LAST_DATE;

const coupon = (answer: (period: Period, terms: Terms) => number) => fnAt([integer, integer, integer, optional(integer)], (at, settlement, maturity, frequency, basis = 0) => {
  if (!isPlace(settlement) || !isPlace(maturity) || settlement >= maturity || !isFrequency(frequency) || !isBasis(basis)) return NUM;
  const terms = { settlement, maturity, frequency, basis, date1904: at.book.date1904 };
  return answer(periodOf(terms), terms);
});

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
  if (!(priceAt(low) >= price)) return NUM;
  return solveFor(-price, (yearly) => -priceAt(yearly), (yearly) => (priceAt(yearly - 1e-6) - priceAt(yearly + 1e-6)) / 2e-6, low, high, guess);
}

function duration(terms: Terms, rate: number, yearly: number): number {
  const { count, length, passed } = periodOf(terms), left = length - passed; // not the days there are until the next coupon, unlike a price
  const { frequency } = terms;
  const payment = (100 * rate) / frequency, factor = 1 + yearly / frequency;
  let weighted = 0, value = 0;
  for (let k = 0; k < count; k++) {
    const time = k + left / length, worth = (payment + (k === count - 1 ? 100 : 0)) / factor ** time;
    weighted += time * worth;
    value += worth;
  }
  return weighted / value / frequency;
}

// ---- odd first and last periods ----

// How many coupon periods there are between two dates, counted in periods that begin or end at `anchor`. A whole one is 1,
// however many days it has, except the first if `how` is 'days'. With 'exact', part of a period is measured by the days
// that this one has.
function periodsBetween(from: number, to: number, anchor: number, { frequency, basis, date1904 }: Pick<Terms, 'frequency' | 'basis' | 'date1904'>, how?: 'days' | 'exact'): number {
  const months = 12 / frequency;
  let k = 0;
  while (stepped(anchor, k * months, date1904) > from) k--;
  while (stepped(anchor, (k + 1) * months, date1904) <= from) k++;
  let total = 0;
  for (; ; k++) {
    const start = stepped(anchor, k * months, date1904), end = stepped(anchor, (k + 1) * months, date1904);
    if (start >= to) return total;
    if (start >= from && end <= to && !(how === 'days' && total === 0)) total++;
    else total += daysBetween(Math.max(start, from), Math.min(end, to), basis, date1904) / (how === 'exact' ? daysBetween(start, end, basis, date1904) : lengthOf(start, end, frequency, basis));
  }
}

function oddFirstPrice(terms: Terms, issue: number, first: number, rate: number, yearly: number, redemption: number): number {
  const { settlement, maturity, frequency, date1904 } = terms;
  const payment = (100 * rate) / frequency, factor = 1 + yearly / frequency;
  let coupons = 0;
  while (stepped(maturity, (-coupons * 12) / frequency, date1904) > first) coupons++;
  const until = periodsBetween(settlement, first, first, terms, 'days');
  let value = redemption / factor ** (coupons + until) + (payment * periodsBetween(issue, first, first, terms)) / factor ** until;
  for (let k = 1; k <= coupons; k++) value += payment / factor ** (k + until);
  return value - payment * periodsBetween(issue, settlement, first, terms);
}

const odd: { readonly first: readonly Param<number>[]; readonly last: readonly Param<number>[] } = {
  first: [integer, integer, integer, integer, number, number, number, integer],
  last: [integer, integer, integer, number, number, number, integer],
};
const oddFirst = (answer: (terms: Terms, issue: number, first: number, rate: number, given: number, redemption: number) => Answer) =>
  fnAt([...odd.first, optional(integer)], (at, ...args) => {
    const [settlement, maturity, issue, first, rate, given, redemption, frequency, basis = 0] = args as number[] as [number, number, number, number, number, number, number, number, number?];
    if (!isFrequency(frequency) || !isBasis(basis) || rate < 0 || given < 0 || redemption <= 0) return NUM;
    if (!(maturity > first && first > settlement && settlement > issue && issue >= 0) || !isPlace(maturity)) return NUM;
    return answer({ settlement, maturity, frequency, basis, date1904: at.book.date1904 }, issue, first, rate, given, redemption);
  });
const oddLast = (answer: (shares: { readonly whole: number; readonly passed: number; readonly left: number }, payment: number, frequency: number, given: number, redemption: number) => Answer) =>
  fnAt([...odd.last, optional(integer)], (at, ...args) => {
    const [settlement, maturity, last, rate, given, redemption, frequency, basis = 0] = args as number[] as [number, number, number, number, number, number, number, number?];
    if (!isFrequency(frequency) || !isBasis(basis) || rate < 0 || given < 0 || redemption <= 0 || !(maturity > settlement && settlement > last && last >= 0) || !isPlace(maturity)) return NUM;
    const terms = { frequency, basis, date1904: at.book.date1904 };
    const whole = periodsBetween(last, maturity, last, terms, 'exact'), passed = periodsBetween(last, settlement, last, terms, 'exact');
    return answer({ whole, passed, left: whole - passed }, (100 * rate) / frequency, frequency, given, redemption);
  });

// ---- without coupons ----

// Two dates, two numbers and a basis: the answer from the numbers and the part of a year between the dates.
const simple = (answer: (years: number, a: number, b: number) => Answer) => fnAt([integer, integer, number, number, optional(integer)], (at, settlement, maturity, a, b, basis = 0) => {
  if (!isBasis(basis) || !isPlace(settlement) || !isPlace(maturity) || settlement >= maturity || a <= 0 || b <= 0) return NUM;
  return answer(yearFraction(settlement, maturity, basis, at.book.date1904), a, b);
});
// With the interest paid at maturity.
const atMaturity = (answer: (years: { readonly whole: number; readonly passed: number; readonly left: number }, rate: number, given: number) => Answer) =>
  fnAt([integer, integer, integer, number, number, optional(integer)], (at, settlement, maturity, issue, rate, given, basis = 0) => {
    if (!isBasis(basis) || !isPlace(issue) || !isPlace(maturity) || issue >= settlement || settlement >= maturity || rate < 0 || given < 0) return NUM;
    const between = (from: number, to: number): number => yearFraction(from, to, basis, at.book.date1904);
    return answer({ whole: between(issue, maturity), passed: between(issue, settlement), left: between(settlement, maturity) }, rate, given);
  });
const treasury = (answer: (days: number, given: number) => Answer) => fnAt([integer, integer, number], (at, settlement, maturity, given) => {
  const { year, month, day } = fromSerial(settlement, at.book.date1904);
  if (given <= 0 || settlement >= maturity || settlement < 0 || maturity > toSerial(year + 1, month, day, at.book.date1904)) return NUM;
  return answer(maturity - settlement, given);
});

const priced = (at: At, settlement: number, maturity: number, frequency: number, basis: number): Terms | undefined =>
  (isPlace(settlement) && isPlace(maturity) && settlement < maturity && isFrequency(frequency) && isBasis(basis) ? { settlement, maturity, frequency, basis, date1904: at.book.date1904 } : undefined);

const withYield = (answer: (terms: Terms, rate: number, yearly: number) => number) =>
  fnAt([integer, integer, number, number, integer, optional(integer)], (at, settlement, maturity, rate, yearly, frequency, basis = 0) => {
    const terms = priced(at, settlement, maturity, frequency, basis);
    return !terms || rate < 0 || yearly < 0 ? NUM : answer(terms, rate, yearly);
  });

export const functions: Functions = toolPak({
  COUPPCD: coupon(({ previous }) => previous),
  COUPNCD: coupon(({ next }) => next),
  COUPNUM: coupon(({ count }) => count),
  // With the days there are, to the same day of the month: 30 August and half a year is 1 March.
  COUPDAYS: coupon(({ length }) => length),
  COUPDAYBS: coupon(({ passed }) => passed),
  COUPDAYSNC: coupon(({ apart }) => apart),

  PRICE: fnAt([integer, integer, number, number, number, integer, optional(integer)], (at, settlement, maturity, rate, yearly, redemption, frequency, basis = 0) => {
    const terms = priced(at, settlement, maturity, frequency, basis);
    return !terms || rate < 0 || yearly < 0 || redemption <= 0 ? NUM : priceOf(terms, rate, yearly, redemption);
  }),
  YIELD: fnAt([integer, integer, number, number, number, integer, optional(integer)], (at, settlement, maturity, rate, price, redemption, frequency, basis = 0) => {
    const terms = priced(at, settlement, maturity, frequency, basis);
    return !terms || rate < 0 || price <= 0 || redemption <= 0 ? NUM : yieldFor(price, (yearly) => priceOf(terms, rate, yearly, redemption), rate || 0.05);
  }),
  DURATION: withYield(duration),
  MDURATION: withYield((terms, rate, yearly) => duration(terms, rate, yearly) / (1 + yearly / terms.frequency)),

  ODDFPRICE: oddFirst(oddFirstPrice),
  ODDFYIELD: oddFirst((terms, issue, first, rate, price, redemption) => yieldFor(price, (yearly) => oddFirstPrice(terms, issue, first, rate, yearly, redemption), rate || 0.05)),
  ODDLPRICE: oddLast(({ whole, passed, left }, payment, frequency, yearly, redemption) => (redemption + whole * payment) / (1 + (left * yearly) / frequency) - passed * payment),
  ODDLYIELD: oddLast(({ whole, passed, left }, payment, frequency, price, redemption) =>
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

  ACCRINTM: fnAt([integer, integer, number, omittable(number), optional(integer)], (at, issue, settlement, rate, par = 1000, basis = 0) =>
    (!isBasis(basis) || !isPlace(issue) || !isPlace(settlement) || issue >= settlement || rate <= 0 || par <= 0 ? NUM : par * rate * yearFraction(issue, settlement, basis, at.book.date1904))),
  ACCRINT: fnAt([integer, integer, integer, number, omittable(number), integer, optional(integer), optional(logical)],
    (at, issue, first, settlement, rate, par = 1000, frequency, basis = 0, fromIssue = true) => {
      if (!isBasis(basis) || !isFrequency(frequency) || ![issue, first, settlement].every(isPlace) || issue >= settlement || rate <= 0 || par <= 0) return NUM;
      const { date1904 } = at.book, months = 12 / frequency;
      // Excel counts from the coupon dates before the first payment. If interest is counted from the issue, it goes on with
      // those after it; if not, all since `last` is one long period. What is not a whole period is measured by the one
      // before the first payment.
      const couponDate = (n: number): number => stepped(first, n * months, date1904);
      if (couponDate(-1) < 0) return NUM;
      let whole = 0, later = 0;
      while (couponDate(-whole - 1) >= issue) whole++;
      if (fromIssue && whole) while (couponDate(later) < settlement) later++;
      if (couponDate(later) > LAST_DATE) return NUM;
      const last = couponDate(later - 1), before = couponDate(-1);
      const share = (from: number, to: number, start: number, end: number): number => daysBetween(from, to, basis, date1904) / lengthOf(start, end, frequency, basis);
      const earliest = couponDate(-whole);
      const periods = !whole ? share(issue, settlement, before, first)
        : share(issue, earliest, couponDate(-whole - 1), earliest) + share(last, settlement, before, first) + (fromIssue ? whole - 1 + later : 0);
      return ((par * rate) / frequency) * periods;
    }),

  AMORLINC: fnAt([number, integer, integer, number, integer, number, optional(integer)], (at, cost, purchased, first, salvage, period, rate, basis = 0) => {
    if (!isBasis(basis) || !isPlace(purchased) || !isPlace(first) || purchased > first || rate <= 0 || cost <= 0 || salvage < 0 || salvage > cost || period < 0) return NUM;
    const each = cost * rate, start = each * yearFraction(purchased, first, basis, at.book.date1904);
    const left = cost - salvage - start, whole = Math.floor(left / each);
    return period === 0 ? start : period <= whole ? each : period === whole + 1 ? Math.max(0, left - each * whole) : 0;
  }),
  AMORDEGRC: fnAt([number, integer, integer, number, integer, number, optional(integer)], (at, cost, purchased, first, salvage, period, rate, basis = 0) => {
    if (!isBasis(basis) || !isPlace(purchased) || !isPlace(first) || purchased > first || rate <= 0 || cost <= 0 || salvage < 0 || salvage > cost || period < 0) return NUM;
    const life = 1 / rate, share = rate * (life < 3 ? 1 : life < 5 ? 1.5 : life <= 6 ? 2 : 2.5);
    const round = (value: number): number => Math.floor(value + 0.5);
    let amount = round(yearFraction(purchased, first, basis, at.book.date1904) * share * cost), left = cost - amount;
    for (let n = 0; n < period; n++) {
      amount = round(share * left);
      if (!amount) return 0;               // and so it stays
      if (left - amount < salvage) return period - n <= 1 ? round(left * 0.5) : 0;
      left -= amount;
    }
    return amount;
  }),
});
