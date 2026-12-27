// Money over time: loans, savings, rates of return, depreciation. What is paid is negative, what is received positive.
import { entryOf } from '../../../core/entries.ts';
import type { CellError } from '../../model.ts';
import { toNumber } from '../coerce.ts';
import { solveFor } from '../numeric/quantile.ts';
import { normalShare } from '../numeric/special.ts';
import { raised } from '../operators.ts';
import { roundTo } from '../shown.ts';
import {
  arrayNumbers, factors, floored, type Functions, fn, integer, list, logical, matrix, number, optional, type Param, present, text, variadic, toolPak,
} from '../signature.ts';
import { DIV0, isError, Matrix, NA, NUM, VALUE } from '../values.ts';

type Answer = number | CellError;
const MOST_PERIODS = 1_000_000;            // that are gone through one by one

// What payments are worth at the end, for each unit paid per period: ((1+r)^n − 1) / r, exact for small rates too.
const isSmall = (rate: number): boolean => Math.abs(rate) < 1e-3;
const growth = (rate: number, periods: number): number => (isSmall(rate) ? Math.exp(periods * Math.log1p(rate)) : (1 + rate) ** periods);
const annuity = (rate: number, periods: number): number =>
  (rate === 0 ? periods : (isSmall(rate) ? Math.expm1(periods * Math.log1p(rate)) : (1 + rate) ** periods - 1) / rate);

const futureValue = (rate: number, periods: number, payment = 0, present = 0, early = 0): number =>
  -(present * growth(rate, periods) + payment * (early ? 1 + rate : 1) * annuity(rate, periods));
const presentValue = (rate: number, periods: number, payment = 0, future = 0, early = 0): Answer =>
  (rate === -1 ? DIV0 : -(future + payment * (early ? 1 + rate : 1) * annuity(rate, periods)) / growth(rate, periods));
// Excel discounts from the end. When the rate is negative this can overflow.
const noDiscount = (rate: number, periods: number): boolean =>
  rate <= -1 || (rate < 0 && -periods * Math.log1p(rate) > 1024 * Math.LN2);

function paymentOf(rate: number, periods: number, present: number, future = 0, early = 0): Answer {
  if (periods === 0 || noDiscount(rate, periods)) return NUM;
  const due = early ? 1 + rate : 1;
  return rate * periods > 0
    ? (present + future * growth(rate, -periods)) / (due * annuity(rate, -periods))
    : -(present * growth(rate, periods) + future) / (due * annuity(rate, periods));
}

function interest(rate: number, period: number, periods: number, present: number, future = 0, early = 0): Answer {
  if (period < 1 || period >= periods + 1) return NUM;
  if (early && period === 1) return 0;
  const payment = paymentOf(rate, periods, present, future, early);
  if (typeof payment !== 'number') return payment;
  if (rate > 0 && !isSmall(rate)) return payment - principalPart(rate, period, periods, present, future, early);
  return (futureValue(rate, period - 1, payment, present, early) * rate) / (early ? 1 + rate : 1);
}
// The principal part grows at the loan rate with each payment. Subtracting the interest from the payment
// would lose it entirely in the early periods of a long loan.
function principalPart(rate: number, period: number, periods: number, present: number, future: number, early: number): number {
  const share = rate > 0 ? growth(rate, period - 1 - periods) / annuity(rate, -periods)
    : -growth(rate, period - 1) / annuity(rate, periods);
  return ((present + future) * share) / (early ? 1 + rate : 1);
}
function principal(rate: number, period: number, periods: number, present: number, future = 0, early = 0): Answer {
  if (period < 1 || period >= periods + 1 || noDiscount(rate, periods)) return NUM;
  if (early && period === 1) return paymentOf(rate, periods, present, future, early);
  return principalPart(rate, period, periods, present, future, early);
}
const cumulated = (share: typeof interest) => fn([number, number, number, number, number, number], (rate, periods, present, from, to, early) => {
  if (rate <= 0 || periods <= 0 || present <= 0 || from < 1 || to < from || to > periods || to - from > MOST_PERIODS || (early !== 0 && early !== 1)) return NUM;
  let total = 0;
  for (let period = Math.ceil(from); period <= to; period++) total += share(rate, period, periods, present, 0, early) as number;
  return total;
});

// RATE uses the secant through two trial rates a tenth of a percentage point apart. Intermediate rates
// can fall below -1. Starting again with other guesses would give answers where Excel gives #NUM!.
function loanRate(periods: number, payment: number, present: number, future = 0, early = 0, guess = 0.1): Answer {
  if (guess <= -1) return VALUE;
  if (periods === 0) return NUM;
  const balance = (rate: number): number => future - futureValue(rate, periods, payment, present, early);
  // Consecutive guesses can coincide far from a root after a very large trial rate.
  const answer = (rate: number, tolerance: number, residual = Math.abs(balance(rate))): Answer => {
    if (rate <= -1 + tolerance) return NUM;
    const scale = Math.max(1, Math.abs(present * growth(rate, periods)), Math.abs(future));
    return Number.isFinite(scale) && residual <= tolerance * scale ? rate : NUM;
  };
  let previous = guess, rate = guess - 0.001, before = balance(previous);
  for (let step = 0; step < 200; step++) {
    const here = balance(rate);
    if (here === before || !Number.isFinite(here)) return NUM;
    const next = previous - (before / (before - here)) * (previous - rate);
    if (Math.abs(next - rate) < 1e-7) {
      // On a long loan a small change in rate can still leave a substantial balance. Excel keeps
      // refining a viable rate until the balance is small too, or the rate no longer changes.
      const residual = Math.abs(balance(next)), result = answer(next, 1e-7, residual);
      if (isError(result) || residual <= 1e-7 || next === rate) return result;
    }
    previous = rate;
    rate = next;
    before = here;
  }
  // On the last attempt Excel allows a larger step, unless the rate is itself that close to -1.
  return Math.abs(rate - previous) < 1e-4 ? answer(rate, 1e-4) : NUM;
}

// Where a function of a rate is 0. Newton's method from the guess; if that leads nowhere, it is looked for between -1 and
// some large rate, nearest to the guess first.
function findRate(value: (rate: number) => number, guess = 0.1): Answer {
  let rate = guess;
  for (let i = 0; i < 60; i++) {
    const here = value(rate), step = Math.max(1e-7, Math.abs(rate) * 1e-7);
    const slope = (value(rate + step) - value(rate - step)) / (2 * step);
    const next = rate - here / slope;
    if (!Number.isFinite(next) || next <= -1) break;
    if (Math.abs(next - rate) <= 1e-14 * Math.max(1, Math.abs(next)) || (i > 30 && Math.abs(next - rate) < 1e-10)) return next;
    rate = next;
  }
  const places = [...Array.from({ length: 200 }, (_, i) => -0.9999 + i * 0.02), ...Array.from({ length: 60 }, (_, i) => 3 * 1.3 ** i)];
  let best: Answer = NUM;
  for (let i = 0; i + 1 < places.length; i++) {
    const [low, high] = [places[i]!, places[i + 1]!], a = value(low), b = value(high);
    if (!Number.isFinite(a) || !Number.isFinite(b) || Math.sign(a) === Math.sign(b)) continue;
    const found = solveFor(0, a < b ? value : (x) => -value(x), undefined, low, high);
    if (typeof best !== 'number' || Math.abs(found - guess) < Math.abs(best - guess)) best = found;
  }
  return best;
}

const presentOf = (rate: number, flows: readonly number[]): number => flows.reduceRight((total, flow) => (total + flow) / (1 + rate), 0);

// Excel reads a lone amount or date as a number before it compares the lengths of the two lists.
const cashList: Param<Matrix> = { ...matrix, convert: (result, at) => {
  const values = matrix.convert(result, at);
  if (isError(values) || values.size !== 1 || result instanceof Matrix) return values;
  const value = values.at(0, 0);
  const amount = typeof value === 'boolean' ? VALUE : toNumber(value, at.book.date1904);
  return isError(amount) ? amount : Matrix.row([amount]);
} };

function datedFlows(flows: Matrix, dates: Matrix, forRate: boolean): { readonly flows: number[]; readonly years: number[] } | CellError {
  if (flows.size !== dates.size) return NUM;
  const amounts: number[] = [], days: number[] = [];
  // Only XIRR accepts numbers or dates written as text inside a list.
  for (const [values, numbers] of [[flows, amounts], [dates, days]] as const) {
    for (const value of values.values) {
      if (isError(value)) return value;
      if (!forRate && typeof value !== 'number') return numbers.length === 0 ? VALUE : NUM;
      const n = typeof value === 'boolean' ? VALUE : toNumber(value);
      if (isError(n)) return n;
      numbers.push(numbers === days ? Math.floor(n) : n);
    }
    if (!forRate && !values.isFull) return NUM;
  }
  if (days[0]! < 0 || days.some((day, i) => day < days[0]! && (!forRate || amounts[i] !== 0))) return NUM;
  return { flows: amounts, years: days.map((day) => (day - days[0]!) / 365) };
}
const datedValue = (rate: number, { flows, years }: { readonly flows: readonly number[]; readonly years: readonly number[] }): number =>
  flows.reduce((total, flow, i) => total + flow / (1 + rate) ** years[i]!, 0);

// ---- depreciation ----

function fixedDeclining(cost: number, salvage: number, life: number, period: number, months = 12): Answer {
  if (cost < 0 || salvage < 0 || life <= 0 || life >= 2 ** 31 || period < 1 || months < 1 || months > 12 || period > life + (months < 12 ? 1 : 0)) return NUM;
  if (cost === 0) return 0;
  const rate = roundTo(1 - (salvage / cost) ** (1 / life), 3);
  const first = (cost * rate * months) / 12;
  if (period === 1) return first;
  const left = (cost - first) * (1 - rate) ** (period - 2);
  return period > life ? (left * rate * (12 - months)) / 12 : left * rate;
}
function doubleDeclining(cost: number, salvage: number, life: number, period: number, factor = 2): number {
  const rate = Math.min(1, factor / life);
  const before = rate === 1 ? (period === 1 ? cost : 0) : cost * (1 - rate) ** (period - 1);
  const after = Math.max(salvage, cost * (1 - rate) ** period);
  return Math.max(0, before - after);
}
// Declining, until depreciating what is left in equal parts gives more.
function variableDeclining(cost: number, salvage: number, life: number, from: number, to: number, factor = 2, keep = false): Answer {
  if (cost < 0 || salvage < 0 || life <= 0 || from < 0 || to < from || from > life || to > life || to > MOST_PERIODS || factor < 0) return NUM;
  if (cost < salvage) return keep || from >= 1 ? 0 : (cost - salvage) * Math.min(1, to - from);
  let total = 0, left = cost, straight = false;
  for (let period = 0; period < Math.ceil(to); period++) {
    const even = (left - salvage) / (life - period);
    let amount = Math.max(0, Math.min((left * factor) / life, left - salvage));
    if (!keep && (straight || even > amount)) [amount, straight] = [even, true];
    if (period + 1 > life) amount = Math.min(amount, left - salvage);
    total += Math.max(0, amount) * Math.max(0, Math.min(to, period + 1) - Math.max(from, period));
    left -= Math.max(0, amount);
  }
  return total;
}

// ---- options on currencies, as LibreOffice has them ----

interface Market { readonly spot: number; readonly volatility: number; readonly rate: number; readonly foreign: number; readonly time: number }
const chanceBetween = ({ spot, volatility, time }: Market, drift: number, low: number, high: number): number => {
  const spread = volatility * Math.sqrt(time);
  const z = (level: number): number => (Math.log(level / spot) - drift * time) / spread;
  return (high > 0 && high < Infinity ? normalShare(z(high)) : 1) - (low > 0 ? normalShare(z(low)) : 0);
};
// The chance to stay between two levels all the time and end between two others, by adding up mirror images.
function chanceStaying(market: Market, drift: number, low: number, high: number, from: number, to: number): number {
  const { spot, volatility, time } = market;
  const a = low > 0 ? Math.log(low / spot) : -Infinity, b = high > 0 ? Math.log(high / spot) : Infinity;
  if (a >= 0 || b <= 0) return 0;
  const start = Math.max(a, from > 0 ? Math.log(from / spot) : -Infinity), end = Math.min(b, to > 0 && to < Infinity ? Math.log(to / spot) : Infinity);
  if (start >= end) return 0;
  const spread = volatility * Math.sqrt(time), variance = volatility * volatility;
  const image = (shift: number, sign: number): number =>
    sign * Math.exp((drift * shift) / variance) * (normalShare((end - shift - drift * time) / spread) - normalShare((start - shift - drift * time) / spread));
  if (a === -Infinity && b === Infinity) return image(0, 1);
  if (a === -Infinity || b === Infinity) return image(0, 1) + image(2 * (b === Infinity ? a : b), -1);
  let total = 0;
  const width = b - a;
  for (let n = -20; n <= 20; n++) total += image(2 * n * width, 1) + image(2 * a - 2 * n * width, -1);
  return total;
}
const driftOf = ({ rate, foreign, volatility }: Market, inAsset: boolean): number => rate - foreign + ((inAsset ? 1 : -1) * volatility * volatility) / 2;

type Pricing = (market: Market) => number;
// The value, or how it changes with one of the things it depends on.
const GREEKS: Readonly<Record<string, (price: Pricing, market: Market) => number>> = {
  value: (price, market) => price(market),
  delta: (price, m) => slope((spot) => price({ ...m, spot }), m.spot),
  gamma: (price, m) => slope((spot) => slope((other) => price({ ...m, spot: other }), spot), m.spot),
  theta: (price, m) => -slope((time) => price({ ...m, time }), m.time),
  vega: (price, m) => slope((volatility) => price({ ...m, volatility }), m.volatility),
  volga: (price, m) => slope((volatility) => slope((other) => price({ ...m, volatility: other }), volatility), m.volatility),
  vanna: (price, m) => slope((volatility) => slope((spot) => price({ ...m, spot, volatility }), m.spot), m.volatility),
  rho: (price, m) => slope((rate) => price({ ...m, rate }), m.rate, 1),
  rhof: (price, m) => slope((foreign) => price({ ...m, foreign }), m.foreign, 1),
};
const slope = (value: (x: number) => number, x: number, scale = x): number => {
  const step = Math.abs(scale) * 1e-4;
  return (8 * (value(x + step) - value(x - step)) - (value(x + 2 * step) - value(x - 2 * step))) / (12 * step);
};
const GREEK_NAMES: Readonly<Record<string, string>> = { '': 'value', v: 'value', d: 'delta', g: 'gamma', t: 'theta', e: 'vega', o: 'volga', r: 'rho' };
const greek = (name = '', price: Pricing, market: Market): Answer => {
  const lower = name.toLowerCase();
  const found = entryOf(GREEKS, lower) ?? entryOf(GREEKS, entryOf(GREEK_NAMES, lower) ?? '');
  return found && market.spot > 0 && market.volatility > 0 && market.time > 0 ? found(price, market) : VALUE;
};

export const functions: Functions = {
  FV: fn([number, number, number, optional(number), optional(number)], (rate, periods, ...others) => (rate === -1 && periods < 0 ? DIV0 : futureValue(rate, periods, ...others))),
  PV: fn([number, number, number, optional(number), optional(number)], presentValue),
  PMT: fn([number, number, number, optional(number), optional(number)], paymentOf),
  IPMT: fn([number, number, number, number, optional(number), optional(number)], interest),
  PPMT: fn([number, number, number, number, optional(number), optional(number)], principal),
  NPER: fn([number, number, number, optional(number), optional(number)], (rate, payment, present, future = 0, early = 0) => {
    if (rate === 0) return payment === 0 ? DIV0 : -(present + future) / payment;
    const each = (payment * (early ? 1 + rate : 1)) / rate;
    const share = (each - future) / (each + present);
    return share > 0 && rate > -1 ? Math.log(share) / Math.log1p(rate) : NUM;
  }),
  RATE: fn([number, number, number, optional(number), optional(number), optional(number)], loanRate),
  CUMIPMT_ADD: cumulated(interest),
  CUMPRINC_ADD: cumulated(principal),
  ISPMT: fn([number, number, number, number], (rate, period, periods, present) => (periods === 0 ? DIV0 : present * rate * (period / periods - 1))),

  NPV: variadic([number], arrayNumbers, (rate, ...lists) => (rate === -1 ? DIV0 : presentOf(rate, lists.flat()))),
  IRR: fn([list, optional(number)], (flows, guess = 0.1) => {
    if (guess <= -1) return VALUE;
    if (!flows.some((flow) => flow > 0) || !flows.some((flow) => flow < 0)) return NUM;
    return findRate((rate) => presentOf(rate, flows) * (1 + rate), guess);
  }),
  MIRR: fn([present({ ...list, takes: 'array' }), number, number], (flows, borrowing, investing) => {
    if (investing === -1 || (borrowing === -1 && flows.some((flow, i) => i > 0 && flow < 0))) return DIV0;
    // What is paid as of the first period, what is received as of the last.
    let paid = 0, got = 0;
    flows.forEach((flow, i) => {
      if (flow < 0) paid -= flow / (1 + borrowing) ** i;
      else if (flow > 0) got += flow * (1 + investing) ** (flows.length - 1 - i);
    });
    return paid === 0 || flows.length < 2 ? DIV0 : (got / paid) ** (1 / (flows.length - 1)) - 1;
  }),
  RRI: fn([number, number, number], (periods, present, future) => {
    if (periods <= 0) return NUM;
    return present === 0 ? (future === 0 ? 0 : NUM) : future / present < 0 ? NUM : (future / present) ** (1 / periods) - 1;
  }),
  PDURATION: fn([number, number, number], (rate, present, future) => {
    if (rate <= 0 || present <= 0 || future <= 0) return NUM;
    // Excel rounds the growth factor before taking its log. The ratio itself could overflow.
    const growth = Math.log(1 + rate);
    return growth === 0 ? DIV0 : (Math.log(future) - Math.log(present)) / growth;
  }),
  EFFECT_ADD: fn([number, integer], effective),
  NOMINAL_ADD: fn([number, integer], nominal),
  SLN: fn([number, number, number], (cost, salvage, life) => (life === 0 ? DIV0 : (cost - salvage) / life)),
  SYD: fn([number, number, number, number], (cost, salvage, life, period) => (life <= 0 || period <= 0 || period > life || salvage < 0 ? NUM : ((cost - salvage) * (life - period + 1) * 2) / (life * (life + 1)))),
  DB: fn([number, number, number, integer, optional(integer)], fixedDeclining),
  DDB: fn([number, number, number, number, optional(number)], (cost, salvage, life, period, factor = 2) =>
    (cost < 0 || salvage < 0 || life <= 0 || period < 1 || period > life || factor <= 0 ? NUM : cost <= salvage ? 0 : doubleDeclining(cost, salvage, life, period, factor))),
  VDB: fn([number, number, number, number, number, optional(number), optional(logical)], variableDeclining),

  // LibreOffice's: spot, volatility, the two interest rates, time, strike, barriers, rebate, 'c' or 'p', 'o' or 'i'.
  OPT_BARRIER: fn([number, number, number, number, number, number, number, number, number, text, text, text, optional(text)],
    (spot, volatility, rate, foreign, time, strike, low, high, rebate, kind, knock, when, what) => {
      const put = /^p/i.test(kind), into = /^i/i.test(knock);
      if (!/^[cp]/i.test(kind) || !/^[oi]/i.test(knock) || !/^[ce]/i.test(when) || strike < 0) return VALUE;
      const watched = /^c/i.test(when);
      const price: Pricing = (market) => {
        const discount = Math.exp(-market.rate * market.time), carry = market.spot * Math.exp(-market.foreign * market.time);
        const worth = (asset: number, cash: number): number => (put ? strike * discount * cash - carry * asset : carry * asset - strike * discount * cash);
        const [from, to] = put ? [0, strike] : [strike, Infinity];
        const plain = worth(chanceBetween(market, driftOf(market, true), from, to), chanceBetween(market, driftOf(market, false), from, to));
        const share = (inAsset: boolean, a: number, b: number): number => {
          const drift = driftOf(market, inAsset);
          if (watched) return chanceStaying(market, drift, low, high, a, b);
          const start = Math.max(a, low), end = Math.min(b, high > 0 ? high : Infinity);
          return start < end ? chanceBetween(market, drift, start, end) : 0;
        };
        const out = worth(share(true, from, to), share(false, from, to)), alive = share(false, 0, Infinity);
        return into ? plain - out + rebate * discount * alive : out + rebate * discount * (1 - alive);
      };
      return greek(what, price, { spot, volatility, rate, foreign, time });
    }),
  OPT_TOUCH: fn([number, number, number, number, number, number, number, text, text, text, optional(text)],
    (spot, volatility, rate, foreign, time, low, high, currency, knock, when, what) => {
      const inAsset = /^f/i.test(currency), into = /^i/i.test(knock), watched = /^c/i.test(when);
      if (!/^[fd]/i.test(currency) || !/^[oi]/i.test(knock) || !/^[ce]/i.test(when)) return VALUE;
      const price: Pricing = (market) => {
        const unit = inAsset ? market.spot * Math.exp(-market.foreign * market.time) : Math.exp(-market.rate * market.time);
        const drift = driftOf(market, inAsset);
        const stays = watched ? chanceStaying(market, drift, low, high, 0, Infinity) : chanceBetween(market, drift, low, high);
        return unit * (into ? 1 - stays : stays);
      };
      return greek(what, price, { spot, volatility, rate, foreign, time });
    }),
  OPT_PROB_HIT: fn([number, number, number, number, number, number], (spot, volatility, drift, time, low, high) => {
    if (spot <= 0 || volatility <= 0 || time < 0 || low < 0 || high < 0) return VALUE;
    return 1 - chanceStaying({ spot, volatility, rate: drift, foreign: 0, time }, drift - (volatility * volatility) / 2, low, high, 0, Infinity);
  }),
  OPT_PROB_INMONEY: fn([number, number, number, number, number, number, optional(number), optional(text)], (spot, volatility, drift, time, low, high, strike = 0, kind = '') => {
    if (spot <= 0 || volatility <= 0 || time < 0 || low < 0 || high < 0 || strike < 0) return VALUE;
    const [from, to] = !strike || !kind ? [0, Infinity] : /^p/i.test(kind) ? [0, strike] : [strike, Infinity];
    return chanceStaying({ spot, volatility, rate: drift, foreign: 0, time }, drift - (volatility * volatility) / 2, low, high, from, to);
  }),

  ...toolPak({
    CUMIPMT: cumulated(interest),
    CUMPRINC: cumulated(principal),
    XNPV: fn([number, cashList, cashList], (rate, flows, dates) => {
      if (rate <= 0) return NUM;
      const dated = datedFlows(flows, dates, false);
      return isError(dated) ? dated : datedValue(rate, dated);
    }),
    XIRR: fn([cashList, cashList, optional(number)], (flows, dates, guess = 0.1) => {
      if (guess <= -1) return NUM;
      const dated = datedFlows(flows, dates, true);
      if (isError(dated)) return dated;
      if (dated.flows.length < 2) return NA;
      if (!dated.flows.some((flow) => flow > 0) || !dated.flows.some((flow) => flow < 0)) return NUM;
      const rate = findRate((rate) => (rate <= -1 ? NaN : datedValue(rate, dated)), guess);
      return guess < 0 && typeof rate === 'number' && rate > 0 ? NUM : rate;
    }),
    FVSCHEDULE: fn([number, factors], (present, rates) => rates.reduce((value, rate) => value * (1 + rate), present)),
    EFFECT: fn([number, integer], effective),
    NOMINAL: fn([number, integer], nominal),
    DOLLARDE: fn([number, floored], (price, parts) => {
      if (parts < 1) return parts < 0 ? NUM : DIV0;
      const whole = Math.trunc(price);
      return whole + ((price - whole) * 10 ** Math.ceil(Math.log10(parts))) / parts;
    }),
    DOLLARFR: fn([number, floored], (price, parts) => {
      if (parts < 1) return parts < 0 ? NUM : DIV0;
      const whole = Math.trunc(price);
      return whole + ((price - whole) * parts) / 10 ** Math.ceil(Math.log10(parts));
    }),
  }),
};

function effective(rate: number, periods: number): Answer {
  return rate <= 0 || periods < 1 ? NUM : raised(1 + rate / periods, periods) - 1;
}
function nominal(rate: number, periods: number): Answer {
  return rate <= 0 || periods < 1 ? NUM : periods * ((1 + rate) ** (1 / periods) - 1);
}
