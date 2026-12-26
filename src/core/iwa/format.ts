// How the values of a table are shown: the formats of Apple's programs, which are a number for the kind and settings beside it. Dates have a
// pattern in the letters of ICU ('EEEE, d MMMM yyyy'), and formats of one's own a pattern that is kept in one place for all the tables.
import type { IwaPackage } from './archive.ts';
import type { PackedCell } from './cell.ts';
import type { Message } from './message.ts';

export const FORMAT = {
  general: 1, decimal: 256, currency: 257, percent: 258, scientific: 259, text: 260, date: 261, fraction: 262, checkbox: 263, stepper: 264, slider: 265, menu: 266,
  rating: 267, duration: 268, base: 269, custom: 270, customText: 271, customDate: 272, customCurrency: 274,
} as const;
const CUSTOM_FORMATS = 222, AUTOMATIC = 253, DAY = 86_400_000, EPOCH = Date.UTC(2001, 0, 1);

// A format, and for one of the document's own what it is instead where a rule applies to the value, such as that it is below 0.
export interface ValueFormat { readonly format: Message; readonly rules?: readonly FormatRule[] }
export interface FormatRule { readonly operator: '=' | '<' | '<=' | '>' | '>='; readonly than: number; readonly format: Message }
const OPERATORS = ['=', '<', '<=', '>', '>='] as const;
const APPLIES: Readonly<Record<FormatRule['operator'], (value: number, than: number) => boolean>> = {
  '=': (value, than) => value === than, '<': (value, than) => value < than, '<=': (value, than) => value <= than, '>': (value, than) => value > than, '>=': (value, than) => value >= than,
};

export function customFormats(file: IwaPackage): (format: Message | undefined) => ValueFormat | undefined {
  const formats = new Map<string, ValueFormat>(), key = (id: Message | undefined): string => `${id?.wide(1) ?? ''} ${id?.wide(2) ?? ''}`;
  for (const [, list] of file.ofType(CUSTOM_FORMATS)) {
    const ids = list.messages(1);
    for (const [i, entry] of list.messages(2).entries()) {
      const format = entry.message(3), rules = entry.messages(4).flatMap((rule): FormatRule[] => {
        const operator = OPERATORS[rule.number(1) ?? 0], pattern = rule.message(3);
        return operator && pattern ? [{ operator, than: rule.float(4) ?? 0, format: pattern }] : [];
      });
      if (format) formats.set(key(ids[i]), { format, ...(rules.length && { rules }) });
    }
  }
  return (format) => format && ((format.has(41) ? formats.get(key(format.message(41))) : undefined) ?? { format });
}

// A slider or a stepper says beside its own settings how the number in it looks.
export const kindOf = (format: Message | undefined): number => {
  const kind = format?.number(1) ?? FORMAT.general;
  return kind === FORMAT.stepper || kind === FORMAT.slider ? format?.number(24) ?? FORMAT.decimal : kind;
};
// Undefined: as many as the number has.
export const decimalsOf = (format: Message | undefined): number | undefined => { const places = format?.number(2); return places === undefined || places >= AUTOMATIC ? undefined : Math.min(places, 30); };

// ---- patterns ----

export type PatternPart = { readonly text: string } | { readonly letter: string; readonly count: number };

// 'd' of "d 'de' MMMM" is a letter, ' de ' is text.
export function* datePattern(pattern: string): Generator<PatternPart> {
  for (const [part] of pattern.matchAll(/'(?:[^']|'')*'?|([A-Za-z])\1*|[^A-Za-z']+/g)) {
    if (part.startsWith("'")) yield { text: part === "''" ? "'" : part.slice(1, part.length > 1 && part.endsWith("'") ? -1 : undefined).replaceAll("''", "'") };
    else if (/[A-Za-z]/.test(part)) yield { letter: part[0]!, count: part.length };
    else yield { text: part };
  }
}

export interface NumberPattern { readonly before: string; readonly integer: string; readonly fraction: string; readonly after: string }
// '#,##0.00' with what is around it. Apple's programs put a number where one of these letters of theirs is: \ue421 is the text of a cell.
export function numberPattern(pattern: string): NumberPattern {
  const text = (part: string): string => part.replace(/'((?:[^']|'')*)'?/g, (all, inside: string) => (all === "''" ? "'" : inside.replaceAll("''", "'")));
  const outside = pattern.replace(/'(?:[^']|'')*'?/g, (part) => '\0'.repeat(part.length)), at = outside.search(/(?<![#0.,])[#0.,]*[#0]/);
  if (at < 0) return { before: text(pattern), integer: '', fraction: '', after: '' };
  const [, integer = '', fraction = ''] = /^([#0,]*)(?:\.([#0]*))?/.exec(outside.slice(at)) ?? [], end = at + integer.length + (outside[at + integer.length] === '.' ? 1 + fraction.length : 0);
  return { before: text(pattern.slice(0, at)), integer, fraction, after: text(pattern.slice(end)) };
}

// ---- values as text ----

export const dateOf = (seconds: number): Date => new Date(EPOCH + Math.round(seconds * 1000));

export function shownValue(cell: PackedCell, by: ValueFormat | undefined): string {
  const { kind, number: exact = 0 } = cell, rule = by?.rules?.find(({ operator, than }) => APPLIES[operator](exact, than)), format = rule?.format ?? by?.format, type = kindOf(format);
  if (cell.number === undefined) return '';
  const value = rule?.operator.startsWith('<') && rule.than === 0 ? Math.abs(exact) : exact; // it has a sign of its own
  if (kind === 'boolean') return type === FORMAT.checkbox ? (value ? '☑' : '☐') : value ? 'TRUE' : 'FALSE';
  if (kind === 'date') return shownDate(dateOf(value), format?.text(14) || format?.text(18) || 'yyyy-MM-dd');
  if (kind === 'duration') return shownDuration(value, format);
  const decimals = decimalsOf(format), grouped = format?.flag(5) ?? false, plain = Math.abs(value) >= 1e15 || (value !== 0 && Math.abs(value) < 1e-9) ? String(value) : undefined;
  const digits = (number: number, places = decimals, least = places ?? 0, whole = 1): string => {
    const text = new Intl.NumberFormat('en-US', { useGrouping: grouped, minimumIntegerDigits: whole, minimumFractionDigits: least, maximumFractionDigits: places ?? 13 }).format(Math.abs(number));
    return number < 0 && /[1-9]/.test(text) ? ((format?.number(4) ?? 0) >= 2 ? `(${text})` : `-${text}`) : text;
  };
  switch (type) {
    case FORMAT.percent: return `${digits(value * 100)}%`;
    case FORMAT.currency: return `${currencySign(format?.text(3) ?? 'USD')}${digits(value, decimals ?? 2)}`.replace(/^([^-]*)-/, '-$1');
    case FORMAT.scientific: return shownExponent(value, decimals);
    case FORMAT.base: return value.toString(Math.min(36, Math.max(2, format?.number(8) ?? 10))).toUpperCase().padStart(Math.min(64, format?.number(9) ?? 0), '0');
    case FORMAT.fraction: return shownFraction(value, (format?.number(11) ?? 0) | 0);
    case FORMAT.rating: return '★'.repeat(Math.max(0, Math.min(5, Math.round(value))));
    case FORMAT.custom:
    case FORMAT.customCurrency: {
      const { before, integer, fraction, after } = numberPattern(format?.text(18) ?? ''), around = `${before}\n${after}`, scaled = value * (format?.float(19) ?? 1) * (around.includes('%') ? 100 : 1);
      if (format?.flag(20)) return shownFraction(value, (format.number(11) ?? 0) | 0);
      if (!integer && !fraction) return around.trim() ? around.replace('\n', '') : digits(value);
      if (after.startsWith('E+00')) return `${before}${shownExponent(value, fraction.length)}${after.slice(4)}`;
      const [zeros, exact, places] = [format?.number(29) ?? 1, integer ? format?.number(30) ?? 0 : fraction.replaceAll('#', '').length, Math.min(fraction.length, 30)];
      return around.replaceAll('\xa4', () => currencySign(format?.text(3) ?? 'USD')).replace('\n', () => digits(scaled, places, Math.min(exact, places), Math.min(Math.max(zeros, 1), 21)));
    }
    default: return plain ?? digits(value);
  }
}

const shownExponent = (value: number, decimals: number | undefined): string => value.toExponential(decimals).toUpperCase().replace(/E([+-])(\d)$/, 'E$10$2');

// Of as many digits as -accuracy, or in parts of `accuracy`.
function shownFraction(value: number, accuracy: number): string {
  const size = Math.abs(value);
  let whole = Math.floor(size), best = 0, parts = Math.max(1, accuracy);
  const rest = size - whole;
  if (accuracy > 0) best = Math.round(rest * accuracy);
  else for (let count = 1, least = Infinity; count < 10 ** Math.min(3, -accuracy); count++) {
    const difference = Math.abs(rest - Math.round(rest * count) / count);
    if (difference < least - 1e-12) [least, best, parts] = [difference, Math.round(rest * count), count];
  }
  if (best === parts) { whole++; best = 0; }
  return `${value < 0 && (whole || best) ? '-' : ''}${whole || !best ? whole : ''}${best ? `${whole ? ' ' : ''}${best}/${parts}` : ''}`;
}

export function currencySign(code: string): string {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find(({ type }) => type === 'currency')?.value ?? code; } catch { return code; }
}

const two = (value: number, count: number): string => String(value).padStart(count, '0');
const named = (date: Date, options: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(date);
const width = (count: number): 'short' | 'long' | 'narrow' => (count === 5 ? 'narrow' : count === 4 ? 'long' : 'short');
const LETTERS = new Map<string, (date: Date, count: number) => string>(Object.entries({
  y: (date: Date, count: number) => (count === 2 ? two(date.getUTCFullYear() % 100, 2) : two(date.getUTCFullYear(), count)),
  M: (date: Date, count: number) => (count > 2 ? named(date, { month: width(count) }) : two(date.getUTCMonth() + 1, count)),
  d: (date: Date, count: number) => two(date.getUTCDate(), count),
  E: (date: Date, count: number) => named(date, { weekday: width(count) }),
  H: (date: Date, count: number) => two(date.getUTCHours(), count),
  k: (date: Date, count: number) => two(date.getUTCHours() || 24, count),
  h: (date: Date, count: number) => two(date.getUTCHours() % 12 || 12, count),
  K: (date: Date, count: number) => two(date.getUTCHours() % 12, count),
  m: (date: Date, count: number) => two(date.getUTCMinutes(), count),
  s: (date: Date, count: number) => two(date.getUTCSeconds(), count),
  S: (date: Date, count: number) => two(date.getUTCMilliseconds(), 3).padEnd(count, '0').slice(0, count),
  a: (date: Date) => (date.getUTCHours() < 12 ? 'am' : 'pm'),
  G: (date: Date) => (date.getUTCFullYear() > 0 ? 'AD' : 'BC'),
  D: (date: Date, count: number) => two(Math.floor((date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / DAY) + 1, count),
  Q: (date: Date) => String(Math.floor(date.getUTCMonth() / 3) + 1),
  F: (date: Date) => String(Math.ceil(date.getUTCDate() / 7)),
}));
for (const [other, same] of [['L', 'M'], ['c', 'E'], ['e', 'E'], ['u', 'y'], ['Y', 'y']] as const) LETTERS.set(other, LETTERS.get(same)!);

export const dateText = (seconds: number | undefined, pattern: string): string => (seconds === undefined ? '' : shownDate(dateOf(seconds), pattern));

function shownDate(date: Date, pattern: string): string {
  if (Number.isNaN(date.getTime())) return '';
  return Array.from(datePattern(pattern), (part) => ('text' in part ? part.text : LETTERS.get(part.letter)?.(date, Math.min(part.count, 9)) ?? '')).join('');
}

// ---- durations ----

const UNITS: readonly (readonly [flag: number, milliseconds: number, short: string, long: string, width: number])[] = [
  [1, 7 * DAY, 'w', 'week', 1], [2, DAY, 'd', 'day', 1], [4, 3_600_000, 'h', 'hour', 1], [8, 60_000, 'm', 'minute', 2], [16, 1000, 's', 'second', 2], [32, 1, 'ms', 'millisecond', 3],
];
// From which unit to which it goes. Those that choose by themselves begin with the largest that is not 0 and end with the smallest.
export function unitsOf(seconds: number, format: Message | undefined): typeof UNITS {
  const rest = Math.round(Math.abs(seconds) * 1000);
  let [largest, smallest] = [format?.number(15) ?? 4, format?.number(16) ?? 16];
  if (!format || format.flag(40)) {
    const first = UNITS.find(([, size]) => rest >= size) ?? UNITS[4]!, last = UNITS.find(([, size]) => rest % size === 0) ?? first;
    [largest, smallest] = [first[0], Math.max(first[0], last[0])];
  }
  return UNITS.filter(([flag]) => flag >= largest && flag <= smallest);
}

function shownDuration(seconds: number, format: Message | undefined): string {
  const style = format?.number(7) ?? 1, units = unitsOf(seconds, format);
  let rest = Math.round(Math.abs(seconds) * 1000);
  const parts = units.map(([, size, short, long, wide], i) => {
    const count = Math.floor(rest / size);
    rest -= count * size;
    return style === 2 ? `${count} ${long}${count === 1 ? '' : 's'}` : style === 1 ? `${count}${short}` : two(count, i ? wide : 1);
  });
  return `${seconds < 0 ? '-' : ''}${style === 0 ? parts.join(':').replace(/:(\d{3})$/, '.$1') : parts.join(' ')}`;
}
