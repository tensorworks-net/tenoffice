// The formats of Numbers as Excel's format codes. What Excel has no code for, such as weeks or a number to the base of 7, is shown as the
// next best thing.
import { currencySign, datePattern, decimalsOf, FORMAT, kindOf, numberPattern, unitsOf, type ValueFormat } from '../../core/iwa/format.ts';
import type { PackedCell } from '../../core/iwa/cell.ts';
import type { Message } from '../../core/iwa/message.ts';

// Undefined: as Excel would show it by itself.
export function codeOf(cell: PackedCell, by: ValueFormat | undefined): string | undefined {
  const { kind, number: value = 0 } = cell, format = by?.format;
  if (kind === 'date') return dateCode(format?.text(14) || format?.text(18) || 'yyyy-MM-dd');
  if (kind === 'duration') return durationCode(value, format);
  const code = format && numberCode(kind, value, format), rules = by?.rules ?? [];
  if (!rules.length) return code;
  // Excel has room for two rules, and what is left. Three that leave nothing out are the same as that.
  const named = rules.map((rule) => `[${rule.operator}${rule.than}]${numberCode(kind, value, rule.format) ?? 'General'}`);
  return [...named.slice(0, 2), named.length > 2 ? named[2]!.slice(named[2]!.indexOf(']') + 1) : code ?? 'General'].join(';');
}

function numberCode(kind: PackedCell['kind'], value: number, format: Message): string | undefined {
  const grouped = format.flag(5) ?? false, decimals = decimalsOf(format);
  const digits = (places: number): string => `${grouped ? '#,##0' : '0'}${places ? `.${'0'.repeat(places)}` : ''}`;
  switch (kindOf(format)) {
    case FORMAT.decimal: return decimals === undefined && !grouped ? undefined : withNegatives(digits(decimals ?? ownDecimals(value)), format);
    case FORMAT.percent: return withNegatives(`${digits(decimals ?? ownDecimals(value * 100))}%`, format);
    case FORMAT.currency: {
      const shown = currencyCode(format), number = digits(decimals ?? 2);
      return format.flag(6) ? `_(${shown}* ${number}_);_(${shown}* (${number});_(${shown}* "-"??_);_(@_)` : withNegatives(`${shown}${number}`, format);
    }
    case FORMAT.scientific: return scientific(decimals ?? 2);
    case FORMAT.fraction: return fractionCode(format);
    case FORMAT.text: return kind === 'text' || kind === 'rich' ? undefined : '@';
    case FORMAT.custom:
    case FORMAT.customCurrency: return customCode(value, format);
    case FORMAT.customText: { const [before = '', after = ''] = numberPattern(format.text(18) ?? '').before.split('\ue421'); return `${literal(before)}@${literal(after)}`; }
    default: return undefined;
  }
}

const literal = (text: string): string => (/^[ ,./:()-]*$/.test(text) ? text : text.split('"').map((part) => part && `"${part}"`).join('\\"'));
const currencyCode = (format: Message): string => { const sign = currencySign(format.text(3) ?? 'USD'); return sign === '$' ? '$' : `[$${sign}]`; };
const scientific = (places: number): string => `0${places ? `.${'0'.repeat(places)}` : ''}E+00`;
// As many as the number has: up to ten, beyond which there is only what computers add.
const ownDecimals = (value: number): number => Math.abs(value).toFixed(10).split('.')[1]?.replace(/(?<!0)0+$/, '').length ?? 0;

const FRACTIONS: Readonly<Record<number, string>> = { [-3]: '???/???', [-2]: '??/??', [-1]: '?/?' };
function fractionCode(format: Message): string {
  const accuracy = (format.number(11) ?? 0) | 0;
  return `# ${FRACTIONS[accuracy] ?? `${'?'.repeat(String(accuracy).length)}/${accuracy}`}`;
}

const NEGATIVE: Readonly<Record<number, (code: string) => string>> = { 1: (code) => `${code};[Red]${code}`, 2: (code) => `${code};(${code})`, 3: (code) => `${code};[Red](${code})` };
const withNegatives = (code: string, format: Message): string => NEGATIVE[format.number(4) ?? 0]?.(code) ?? code;

function customCode(value: number, format: Message): string | undefined {
  const { before, integer, fraction, after } = numberPattern(format.text(18) ?? ''), scale = format.float(19) ?? 1, thousands = Math.round(Math.log10(1 / scale) * 1000) / 3000;
  if (format.flag(20)) return fractionCode(format);
  if (!integer && !fraction) return before.trim() ? literal(before) : undefined;
  // Excel divides by thousands, and multiplies by a hundred with a percent sign. Other scales would show a wrong number.
  const isExpressible = scale === 1 || (thousands > 0 && Number.isInteger(thousands));
  if (!isExpressible) return undefined;
  if (after.startsWith('E+00')) return `${literal(before)}${scientific(fraction.length)}${literal(after.slice(4))}`;
  // The pattern has the same letter for a zero and a space that fill the number up. How many there are of both, and of them zeros, is beside it.
  const count = (field: number, most: number): number => Math.min(format.number(field) ?? most, most, 30);
  const width = count(28, integer.replaceAll(',', '').length), zeros = count(29, width), places = count(27, fraction.length), exact = integer ? count(30, fraction.length) : fraction.replaceAll('#', '').length;
  const whole = '?'.repeat(Math.max(0, width - zeros)) + '0'.repeat(zeros) || (!integer && format.flag(36) ? '#' : '0');
  // Excel would leave the point standing if there is nothing behind it.
  const rest = ('0'.repeat(exact) + '?'.repeat(Math.max(0, places - exact))).padEnd(Math.min(fraction.length, ownDecimals(value * scale)), '#');
  const around = (text: string): string => text.split(/([%\xa4])/).map((part) => (part === '%' ? '%' : part === '\xa4' ? currencyCode(format) : literal(part))).join('');
  return `${around(before)}${format.flag(5) ? withGroups(whole) : whole}${rest && `.${rest}`}${','.repeat(thousands)}${around(after)}`;
}
const withGroups = (digits: string): string =>
  Array.from(digits.padStart(4, '#'), (digit, i) => (i && (Math.max(digits.length, 4) - i) % 3 === 0 ? `,${digit}` : digit)).join('');

// ---- dates ----

const LETTERS = new Map<string, (count: number) => string>([
  ['y', (count) => (count === 2 ? 'yy' : 'yyyy')], ['M', (count) => 'm'.repeat(Math.min(count, 5))], ['d', (count) => 'd'.repeat(Math.min(count, 2))],
  ['E', (count) => (count === 4 ? 'dddd' : 'ddd')], ['H', (count) => 'h'.repeat(Math.min(count, 2))], ['h', (count) => 'h'.repeat(Math.min(count, 2))],
  ['m', (count) => 'm'.repeat(Math.min(count, 2))], ['s', (count) => 's'.repeat(Math.min(count, 2))], ['S', (count) => '0'.repeat(Math.min(count, 3))], ['a', () => 'AM/PM'],
]);
const SAME: ReadonlyMap<string, string> = new Map([['L', 'M'], ['c', 'E'], ['e', 'E'], ['u', 'y'], ['Y', 'y'], ['k', 'H'], ['K', 'h']]);

function dateCode(pattern: string): string {
  return Array.from(datePattern(pattern), (part) => ('text' in part ? literal(part.text) : LETTERS.get(SAME.get(part.letter) ?? part.letter)?.(part.count) ?? '')).join('') || 'yyyy-mm-dd';
}

// ---- durations ----

const HOUR = 4, MINUTE = 8, SECOND = 16, MILLISECOND = 32;
const LETTER: Readonly<Record<number, string>> = { [HOUR]: 'h', [MINUTE]: 'm', [SECOND]: 's' }, NAME: Readonly<Record<number, string>> = { [HOUR]: 'hours', [MINUTE]: 'minutes', [SECOND]: 'seconds' };

// In days, of which Excel shows hours, minutes and seconds. Weeks and days it cannot count, so these become hours.
function durationCode(seconds: number, format: Message | undefined): string {
  const flags = new Set(unitsOf(seconds, format).map(([flag]) => Math.max(HOUR, flag))), style = format?.number(7) ?? 1, isExact = flags.has(MILLISECOND);
  const parts = [HOUR, MINUTE, SECOND].filter((flag) => flags.has(flag) || (flag === SECOND && isExact)).map((flag, i) => {
    const letter = LETTER[flag]!, name = style === 0 ? '' : style === 1 ? `"${letter}"` : `" ${NAME[flag]}"`;
    return `${i ? letter.repeat(style ? 1 : 2) : `[${letter}]`}${flag === SECOND && isExact ? '.000' : ''}${name}`;
  });
  return parts.join(style === 0 ? ':' : ' ') || '[h]:mm:ss';
}
