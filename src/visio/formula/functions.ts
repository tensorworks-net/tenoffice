// The functions that go by their arguments alone. Those about shapes, pages and themes are for whoever knows these: see
// `Scope.call` and resolve/.
import { colorOf, colorText, fromParts, lighter, moved, toParts } from './colors.ts';
import { currencyOf } from './currency.ts';
import { dateOf, dayOf, daysOf } from './dates.ts';
import type { Scope } from './evaluate.ts';
import { fieldPicture, formatValue } from './format.ts';
import { unitNamed } from './units.ts';
import { booleanOf, errorOf, isPoint, numberOf, textOf, unknown, type Curve, type Value } from './value.ts';

type Given = readonly (Value | undefined)[];
export type PlainFunction = (given: Given, scope: Scope, firstUnit?: string) => Value;

const FIRST_DAY = dayOf(1899, 1, 1), AFTER_LAST_DAY = dayOf(10000, 1, 1);
const LONGEST = 32_767;                    // of a text that a formula makes, as in Excel

const need = (value: Value | undefined): Value => { if (value === undefined) throw errorOf('#VALUE!'); return value; };
const number = (given: Given, at: number, usual?: number): number => {
  const value = given[at];
  return value === undefined && usual !== undefined ? usual : numberOf(need(value));
};
const integer = (given: Given, at: number, usual?: number): number => Math.trunc(number(given, at, usual));
const text = (given: Given, at: number, usual?: string): string => (given[at] === undefined && usual !== undefined ? usual : textOf(need(given[at])));
const truth = (given: Given, at: number, usual?: boolean): boolean => (given[at] === undefined && usual !== undefined ? usual : booleanOf(need(given[at])));
const finite = (value: number): number => { if (!Number.isFinite(value)) throw errorOf('#NUM!'); return value; };

const maths = (compute: (value: number) => number): PlainFunction => (given) => finite(compute(number(given, 0)));
const first: PlainFunction = ([value = 0]) => value;
const component = (axis: 'x' | 'y'): PlainFunction => ([value]) => {
  if (typeof value === 'number') return value;
  if (value === undefined || !isPoint(value)) throw errorOf('#VALUE!');
  return value[axis];
};

const same = (a: string, b: string, anyCase: boolean): boolean => (anyCase ? a.toLowerCase() === b.toLowerCase() : a === b);
const TURN = 2 * Math.PI;
const within = (angle: number): number => ((angle % TURN) + TURN) % TURN;

// MS-VSDX 2.5.3.9 has no negative zero and excludes -pi from the range.
const angleOf: PlainFunction = (given) => {
  const y = number(given, 0), x = number(given, 1);
  if (!y) return x < 0 ? Math.PI : 0;
  const angle = Math.atan2(y, x);
  // A very small negative slope can round to -pi. Keep it on the
  // negative side of the axis at the nearest representable angle.
  return angle === -Math.PI ? -Math.PI + 2 * Number.EPSILON : angle;
};

// Older drawings call MOD by its stored name _MOD. They take the magnitude of the dividend first.
const legacyMod: PlainFunction = (given) => {
  const value = number(given, 0), by = number(given, 1);
  if (!by) throw errorOf('#DIV/0!');
  return Math.abs(value % by);
};

// Digits behind the point, or before it if negative.
const toDigits = (round: (value: number) => number) => (value: number, digits: number): number => {
  const scale = 10 ** Math.abs(digits);
  return digits >= 0 ? round(value * scale) / scale : round(value / scale) * scale;
};
const roundAway = toDigits((value) => Math.sign(value) * Math.round(Math.abs(value) + 1e-12)), cut = toDigits(Math.trunc);

function toMultiple(given: Given, round: (value: number) => number): number {
  const value = number(given, 0), step = number(given, 1, value < 0 ? -1 : 1);
  if (!value || !step) return 0;
  if (value * step < 0) throw errorOf('#NUM!');
  const times = value / step, whole = Math.round(times);
  return (Math.abs(times - whole) < 1e-9 ? whole : round(times)) * step;
}

// Two lines, each through a point at an angle.
function crossing(given: Given): readonly [number, number] {
  const [x1, y1, a1, x2, y2, a2] = [0, 1, 2, 3, 4, 5].map((at) => number(given, at)) as [number, number, number, number, number, number];
  const across = Math.sin(a2 - a1);
  if (Math.abs(across) < 1e-12) throw errorOf('#DIV/0!');
  const along = ((x2 - x1) * Math.sin(a2) - (y2 - y1) * Math.cos(a2)) / across;
  return [x1 + along * Math.cos(a1), y1 + along * Math.sin(a1)];
}

// Visio compares angles after wrapping each operand into one turn. An inclusive
// bound snaps to the nearest allowed interval. For an exclusive bound the two
// candidates are the edges of the *union* that contains the requested value.
export function bound(given: Given, angle = false): number {
  const at = (index: number): number => angle ? within(number(given, index)) : number(given, index);
  const value = at(0), kind = integer(given, 1);
  if (kind === 2) return value;
  if (kind !== 0 && kind !== 1) throw errorOf('#VALUE!');
  let nearest = value, distance = Infinity;
  const ranges: [number, number, number][] = [];
  for (let i = 2; i + 2 < given.length; i += 3) {
    if (truth(given, i)) continue;
    const one = at(i + 1), two = at(i + 2), from = Math.min(one, two), to = Math.max(one, two);
    if (kind === 1) { if (from < to) ranges.push([from, to, i]); continue; }
    if (value >= from && value <= to) return value;
    const end = value < from ? from : to, delta = Math.abs(value - end);
    if (delta < distance) { nearest = end; distance = delta; }
  }
  if (kind === 0) return nearest;
  // Sort once, instead of testing every endpoint against every other interval.
  // Touching intervals have a legal point in common and must stay separate.
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < ranges.length;) {
    let [left, right, start] = ranges[i++]!, finish = start;
    while (i < ranges.length && ranges[i]![0] < right) {
      const [from, to, index] = ranges[i++]!;
      if (from === left) start = Math.max(start, index);
      if (to > right || (to === right && index > finish)) { right = to; finish = index; }
    }
    if (left < value && value < right) {
      const delta = (value - left) - (right - value);
      return delta < 0 || (delta === 0 && start > finish) ? left : right;
    }
  }
  return value;
}

// An ellipse with an axis at `angle` that is `ratio` times as long as the other one, stretched with the shape that it is
// part of: from the size it was drawn at to that of today.
interface Axes { readonly angle: number; readonly ratio: number }
export function stretched(given: Given, before?: Axes): Axes {
  const angle = number(given, 0), ratio = number(given, 1), width = number(given, 4), height = number(given, 5);
  // A common power of two leaves the mantissas alone and keeps very
  // large or very small dimensions in range when squaring.
  const x = width / number(given, 2), y = height / number(given, 3), size = Math.max(Math.abs(x), Math.abs(y));
  if (!Number.isFinite(size) || !size) throw errorOf('#DIV/0!');
  const scale = size < 1e-150 || size > 1e150 ? 2 ** Math.min(1023, Math.floor(Math.log2(size))) : 1;
  const across = x / scale, down = y / scale;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  // The matrix whose columns are the two axes, times its transpose
  const a = across * across * (ratio * ratio * cos * cos + sin * sin), d = down * down * (ratio * ratio * sin * sin + cos * cos), b = across * down * (ratio * ratio - 1) * sin * cos;
  const middle = (a + d) / 2, reach = Math.hypot((a - d) / 2, b), long = middle + reach;
  if (!Number.isFinite(long) || !long) throw errorOf('#DIV/0!');
  // On a circle the axis is indeterminate. Decimal approximations of
  // lengths and angles in the file should not turn it after an edit.
  if (reach < 1e-10 * long) return { angle: before?.angle ?? 0, ratio: 1 };
  // Visio measures the major axis in the negative half turn. A horizontal axis can point either
  // way. Near the seam use the original orientation, since the stored angles are decimal radians.
  const axis = Math.atan2(2 * b, a - d) / 2;
  const left = before ? before.angle < -Math.PI / 2 : cos < 0;
  const theta = Math.abs(axis) < 1e-12 ? (left ? -Math.PI : 0) : axis > 0 ? axis - Math.PI : axis;
  // The product of the two radii is the absolute determinant of the stretch. Subtracting reach
  // from middle instead loses the smaller radius of very thin ellipses.
  const area = Math.abs(across * down * ratio);
  const eccentricity = area ? finite(long / area) : 1;
  // Some Visio stencils keep the horizontal axis of a stretched
  // circle and write a ratio below one. Square BPMN icons instead
  // store the major/minor ratio with zero rotation. Do not carry that
  // convention over to a change in aspect or an exchange of axes.
  if (ratio === 1 && area && before && Math.abs(before.angle) < 1e-12 && Math.abs(across) < Math.abs(down)) {
    if (before.ratio < 1) return { angle: 0, ratio: 1 / eccentricity };
    if (width === height && Math.abs(before.ratio - eccentricity) < 1e-10) return { angle: 0, ratio: eccentricity };
  }
  return { angle: theta, ratio: eccentricity };
}

function curve(kind: Curve['curve']): PlainFunction {
  return (given) => ({ curve: kind, numbers: given.map((value) => numberOf(need(value))) });
}

function replaced(given: Given): string {
  const source = text(given, 0), old = text(given, 1), by = text(given, 2), anyCase = truth(given, 4, false);
  if (given[3] !== undefined && integer(given, 3) === 0) throw errorOf('#VALUE!');
  if (!old) return source;
  const which = given[3] === undefined ? undefined : integer(given, 3), look = anyCase ? source.toLowerCase() : source, wanted = anyCase ? old.toLowerCase() : old;
  let made = '', from = 0;
  for (let at = look.indexOf(wanted), count = 1; at >= 0 && made.length <= LONGEST; at = look.indexOf(wanted, from), count++) {
    made += source.slice(from, at) + (which === undefined || which === count ? by : source.slice(at, at + old.length));
    from = at + old.length;
  }
  return made + source.slice(from);
}

const joined = (made: string): string => { if (made.length > LONGEST) throw errorOf('#VALUE!'); return made; };

// No color is more than 240 parts from another. What files have for more than that follows no rule.
function shifted(given: Given, scope: Pick<Scope, 'color'>, sign: 1 | -1): Value {
  const by = sign * integer(given, 1);
  if (Math.abs(by) > 200) throw unknown();
  return moved(colorOf(need(given[0]), scope), by);
}

export const FUNCTIONS: Readonly<Record<string, PlainFunction>> = {
  // what only says how a cell is to be treated
  GUARD: first, THEMEGUARD: first, SETATREFEVAL: first, SETATREFEXPR: first, CELLISTHEMED: (given) => truth(given, 0), USE: () => 254,

  // numbers
  CY: (given) => {
    const [amount, code] = given;
    if ((typeof amount !== 'number' && typeof amount !== 'string') || (code !== undefined && typeof code !== 'number' && typeof code !== 'string')) throw errorOf('#VALUE!');
    const value = currencyOf(amount, code);
    if (!value) throw errorOf('#VALUE!');
    return value;
  },
  ABS: maths(Math.abs), SQRT: maths(Math.sqrt), EXP: maths(Math.exp), LN: maths(Math.log), LOG10: maths(Math.log10), INT: maths(Math.floor),
  INTUP: maths(Math.ceil), PI: () => Math.PI, SUM: (given) => given.reduce<number>((sum, value) => sum + (value === undefined ? 0 : numberOf(value)), 0),
  MIN: (given) => given.reduce<number>((least, value) => Math.min(least, numberOf(need(value))), Infinity),
  MAX: (given) => given.reduce<number>((most, value) => Math.max(most, numberOf(need(value))), -Infinity),
  POW: (given) => finite(number(given, 0) ** number(given, 1)),
  SIGN: (given) => { const value = number(given, 0), near = Math.abs(number(given, 1, 1e-9)); return value > near ? 1 : value < -near ? -1 : 0; },
  ROUND: (given) => { const digits = integer(given, 1, 0); return digits <= -9 || digits > 15 ? number(given, 0) : roundAway(number(given, 0), digits); },
  TRUNC: (given) => { const digits = integer(given, 1, 0); return digits < -300 || digits > 15 ? number(given, 0) : cut(number(given, 0), digits); },
  CEILING: (given) => toMultiple(given, Math.ceil), FLOOR: (given) => toMultiple(given, Math.floor),
  MOD: legacyMod, _MOD: legacyMod,
  MODULUS: (given) => { const by = number(given, 1), value = number(given, 0); if (!by) throw errorOf('#DIV/0!'); return value - by * Math.floor(value / by); },
  MAGNITUDE: (given) => Math.hypot(number(given, 0) * number(given, 1), number(given, 2) * number(given, 3)),
  BOUND: (given) => bound(given),
  _ADD: (given) => number(given, 0) + number(given, 1), _SUB: (given) => number(given, 0) - number(given, 1), _MUL: (given) => number(given, 0) * number(given, 1),
  _UMINUS: (given) => -number(given, 0), _UPLUS: (given) => number(given, 0), _CAT: (given) => joined(text(given, 0) + text(given, 1)),

  // angles
  SIN: maths(Math.sin), COS: maths(Math.cos), TAN: maths(Math.tan), COT: maths((angle) => 1 / Math.tan(angle)), ASIN: maths(Math.asin), ACOS: maths(Math.acos), ATAN: maths(Math.atan),
  SINH: maths(Math.sinh), COSH: maths(Math.cosh), TANH: maths(Math.tanh), ATAN2: angleOf,
  ANG360: (given) => within(number(given, 0)), DEG: maths((angle) => angle * 180 / Math.PI), RAD: maths((angle) => angle),
  GRAVITY: (given) => {
    const angle = within(number(given, 0)), from = within(number(given, 1, Math.PI / 2)), to = within(number(given, 2, Math.PI * 1.5));
    return angle > Math.min(from, to) && angle <= Math.max(from, to) ? Math.PI : 0;
  },
  INTERSECTX: (given) => crossing(given)[0], INTERSECTY: (given) => crossing(given)[1],

  // points and curves
  PNT: (given) => ({ x: number(given, 0), y: number(given, 1) }),
  PNTX: component('x'), PNTY: component('y'),
  POLYLINE: curve('POLYLINE'), NURBS: curve('NURBS'),
  _ELLIPSE_THETA: (given) => stretched(given).angle, _ELLIPSE_ECC: (given) => stretched(given).ratio,

  // truth
  NOT: (given) => !truth(given, 0), TRUE: () => true, FALSE: () => false,
  AND: (given) => given.every((value) => booleanOf(need(value))), OR: (given) => given.some((value) => booleanOf(need(value))),
  BITAND: (given) => (integer(given, 0) & integer(given, 1)) >>> 0, BITOR: (given) => (integer(given, 0) | integer(given, 1)) >>> 0,
  BITXOR: (given) => (integer(given, 0) ^ integer(given, 1)) >>> 0, BITNOT: (given) => ~integer(given, 0) & 0xffff,

  // texts
  LEN: (given) => text(given, 0).length, UPPER: (given) => text(given, 0).toUpperCase(), LOWER: (given) => text(given, 0).toLowerCase(),
  TRIM: (given) => text(given, 0).trim().replace(/ {2,}/g, ' '),
  LEFT: (given) => text(given, 0).slice(0, Math.max(0, integer(given, 1, 1))),
  RIGHT: (given) => { const all = text(given, 0), count = Math.max(0, integer(given, 1, 1)); return all.slice(Math.max(0, all.length - count)); },
  MID: (given) => { const from = integer(given, 1), count = integer(given, 2); if (from < 1 || count < 0) throw errorOf('#VALUE!'); return text(given, 0).slice(from - 1, from - 1 + count); },
  REPT: (given) => { const one = text(given, 0), times = Math.max(0, integer(given, 1)); if (one.length * times > LONGEST) throw errorOf('#VALUE!'); return one.repeat(times); },
  CHAR: (given) => { const code = integer(given, 0); if (code < 1 || code > 255) throw errorOf('#VALUE!'); return String.fromCharCode(code); },
  UNICHAR: (given) => { const code = integer(given, 0); if (code < 1 || code > 0xffff) throw errorOf('#VALUE!'); return String.fromCharCode(code); },
  LISTSEP: () => new Intl.NumberFormat().format(1.5).includes(',') ? ';' : ',',
  STRSAME: (given) => same(text(given, 0), text(given, 1), truth(given, 2, false)),
  STRSAMEEX: (given) => same(text(given, 0), text(given, 1), (integer(given, 3, 0) & 1) === 1),
  FIND: (given) => {
    const wanted = text(given, 0), all = text(given, 1), from = integer(given, 2, 1), anyCase = truth(given, 3, false);
    const at = from < 1 || (wanted && from > all.length) ? -1 : (anyCase ? all.toLowerCase() : all).indexOf(anyCase ? wanted.toLowerCase() : wanted, from - 1);
    if (at < 0) throw errorOf('#VALUE!');
    return at + 1;
  },
  REPLACE: (given) => { const all = text(given, 0), from = Math.max(1, integer(given, 1)) - 1; return joined(all.slice(0, from) + text(given, 3) + all.slice(from + Math.max(0, integer(given, 2)))); },
  SUBSTITUTE: (given) => joined(replaced(given)),
  INDEX: (given) => { const at = integer(given, 0), list = text(given, 1).split(text(given, 2, ';')); return list[at] ?? given[3] ?? ''; },
  LOOKUP: (given) => { const wanted = text(given, 0).trim().toLowerCase(); return text(given, 1).split(text(given, 2, ';')).findIndex((one) => one.trim().toLowerCase() === wanted); },
  FIELDPICTURE: (given) => fieldPicture(integer(given, 0)),
  FORMAT: (given, scope, unit) => formatValue(need(given[0]), text(given, 1), { unit: unitNamed(unit), example: scope.example?.() }),
  FORMATEX: (given, scope, unit) => formatValue(need(given[0]), text(given, 1), { unit: unitNamed(unit), example: scope.example?.(), from: text(given, 2, ''), to: text(given, 3, ''), language: text(given, 4, '') }),

  // dates
  DATE: (given) => {
    // DATE takes abbreviated years and offsets, unlike an ISO timestamp.
    const year = integer(given, 0), month = integer(given, 1), day = integer(given, 2);
    if (year < 0 || year > 9999) throw errorOf('#NUM!');
    if (month < -32768 || month > 32767 || day < -32768 || day > 32767) throw errorOf('#VALUE!');
    const result = dayOf(year <= 29 ? year + 2000 : year <= 100 ? year + 1900 : year, month, day);
    if (result < FIRST_DAY || result >= AFTER_LAST_DAY) throw errorOf('#NUM!');
    return result;
  },
  TIME: (given) => (integer(given, 0) * 3600 + integer(given, 1) * 60 + number(given, 2)) / 86400,
  DATETIME: (given) => (typeof given[0] === 'number' ? given[0] : dateValue(text(given, 0))), DATEVALUE: (given) => Math.floor(typeof given[0] === 'number' ? given[0] : dateValue(text(given, 0))),
  YEAR: (given) => dateOf(number(given, 0)).getUTCFullYear(), MONTH: (given) => dateOf(number(given, 0)).getUTCMonth() + 1, DAY: (given) => dateOf(number(given, 0)).getUTCDate(),
  HOUR: (given) => dateOf(number(given, 0)).getUTCHours(), MINUTE: (given) => dateOf(number(given, 0)).getUTCMinutes(), SECOND: (given) => dateOf(number(given, 0)).getUTCSeconds(),
  WEEKDAY: (given) => dateOf(number(given, 0)).getUTCDay() + 1,
  DAYOFYEAR: (given) => { const day = Math.floor(number(given, 0)); return day - dayOf(dateOf(day).getUTCFullYear(), 1, 1) + 1; },

  // colors
  RGB: (given) => colorText([integer(given, 0) & 255, integer(given, 1) & 255, integer(given, 2) & 255]),
  HSL: (given) => fromParts([Math.min(240, integer(given, 0) & 255), Math.min(240, integer(given, 1) & 255), Math.min(240, integer(given, 2) & 255)]),
  RED: (given, scope) => colorOf(need(given[0]), scope)[0], GREEN: (given, scope) => colorOf(need(given[0]), scope)[1], BLUE: (given, scope) => colorOf(need(given[0]), scope)[2],
  HUE: (given, scope) => toParts(colorOf(need(given[0]), scope))[0], SAT: (given, scope) => toParts(colorOf(need(given[0]), scope))[1], LUM: (given, scope) => toParts(colorOf(need(given[0]), scope))[2],
  HUEDIFF: (given, scope) => toParts(colorOf(need(given[0]), scope))[0] - toParts(colorOf(need(given[1]), scope))[0],
  SATDIFF: (given, scope) => toParts(colorOf(need(given[0]), scope))[1] - toParts(colorOf(need(given[1]), scope))[1],
  LUMDIFF: (given, scope) => toParts(colorOf(need(given[0]), scope))[2] - toParts(colorOf(need(given[1]), scope))[2],
  TINT: (given, scope) => shifted(given, scope, 1), SHADE: (given, scope) => shifted(given, scope, -1),
  TONE: (given, scope) => { const [hue, saturation, light] = toParts(colorOf(need(given[0]), scope)); return fromParts([hue, saturation - integer(given, 1), light]); },
  MSOTINT: (given, scope) => lighter(colorOf(need(given[0]), scope), integer(given, 1)), MSOSHADE: (given, scope) => lighter(colorOf(need(given[0]), scope), -integer(given, 1)),
  BLEND: (given, scope) => {
    const from = colorOf(need(given[0]), scope), to = colorOf(need(given[1]), scope), part = number(given, 2);
    if (part < 0 || part > 1) throw errorOf('#VALUE!');
    return colorText([0, 1, 2].map((at) => from[at]! + (to[at]! - from[at]!) * part) as [number, number, number]);
  },
};

// Dates in words are in the language of whoever wrote them; only those that all read the same are read here.
function dateValue(written: string): number {
  const days = daysOf(written.trim());
  if (days === undefined) throw unknown();
  return days;
}
