// The formats of Numbers as Excel's format codes. What Excel has no code for, such as weeks or a number to the base of 7, is shown as the
// next best thing.
import { currencySign, datePattern, decimalsOf, FORMAT, kindOf, numberPattern, unitsOf } from '../../core/iwa/format.ts';
import type { PackedCell } from '../../core/iwa/cell.ts';
import type { Message } from '../../core/iwa/message.ts';

const FRACTIONS: Readonly<Record<number, string>> = { [-3]: '???/???', [-2]: '??/??', [-1]: '?/?' };
const literal = (text: string): string => (/^[ ,./:()-]*$/.test(text) ? text : text.replace(/[^"]+/g, '"$&"').replaceAll('"\\""', '\\"').replace(/(?<!["\w])"(?!")/g, '"'));

// Undefined: as Excel would show it by itself.
export function codeOf(cell: PackedCell, format: Message | undefined): string | undefined {
  const type = kindOf(format), { kind, number: value = 0 } = cell;
  if (kind === 'date') return dateCode(format?.text(14) || format?.text(18) || 'yyyy-MM-dd');
  if (kind === 'duration') return durationCode(value, format);
  if (!format) return undefined;
  const grouped = format.flag(5) ?? false, decimals = decimalsOf(format);
  const digits = (places: number, isGrouped = grouped): string => `${isGrouped ? '#,##0' : '0'}${places ? `.${'0'.repeat(places)}` : ''}`;
  switch (type) {
    case FORMAT.decimal: return decimals === undefined && !grouped ? undefined : withNegatives(digits(decimals ?? ownDecimals(value)), format);
    case FORMAT.percent: return withNegatives(`${digits(decimals ?? ownDecimals(value * 100))}%`, format);
    case FORMAT.currency: {
      const shown = currencyCode(format), number = digits(decimals ?? 2);
      return format.flag(6) ? `_(${shown}* ${number}_);_(${shown}* (${number});_(${shown}* "-"??_);_(@_)` : withNegatives(`${shown}${number}`, format);
    }
    case FORMAT.scientific: return `0${(decimals ?? 2) ? `.${'0'.repeat(decimals ?? 2)}` : ''}E+00`;
    case FORMAT.fraction: { const accuracy = (format.number(11) ?? 0) | 0; return `# ${FRACTIONS[accuracy] ?? `${'?'.repeat(Math.min(String(accuracy).length, 9))}/${accuracy}`}`; }
    case FORMAT.text: return kind === 'text' || kind === 'rich' ? undefined : '@';
    case FORMAT.custom: return customCode(format);
    case FORMAT.customText: { const [before = '', after = ''] = numberPattern(format.text(18) ?? '').before.split('\ue421'); return `${literal(before)}@${literal(after)}`; }
    default: return undefined;
  }
}

const currencyCode = (format: Message): string => { const sign = currencySign(format.text(3) ?? 'USD'); return sign === '$' ? '$' : `[$${sign}]`; };
// As many as the number has: up to ten, beyond which there is only what computers add.
const ownDecimals = (value: number): number => (Number.isInteger(value) ? 0 : (Math.abs(value).toFixed(10).split('.')[1] ?? '').replace(/(?<!0)0+$/, '').length);

const NEGATIVE: Readonly<Record<number, (code: string) => string>> = { 1: (code) => `${code};[Red]${code}`, 2: (code) => `${code};(${code})`, 3: (code) => `${code};[Red](${code})` };
const withNegatives = (code: string, format: Message): string => NEGATIVE[format.number(4) ?? 0]?.(code) ?? code;

function customCode(format: Message): string | undefined {
  const { before, integer, fraction, after } = numberPattern(format.text(18) ?? ''), scale = format.float(19) ?? 1;
  if (!integer && !fraction) return before ? literal(before) : undefined;
  const thousands = Math.round(Math.log10(1 / scale) * 1000) / 3000;
  if (format.flag(20)) { const accuracy = (format.number(11) ?? 0) | 0; return `# ${FRACTIONS[accuracy] ?? `${'?'.repeat(Math.min(String(accuracy).length, 9))}/${accuracy}`}`; }
  // The pattern has the same letter for a zero and a space that fill the number up. How many there are of both, and of them zeros, is beside it.
  const count = (field: number, most: number): number => Math.min(format.number(field) ?? most, most, 30), length = integer.replaceAll(',', '').length;
  const width = count(28, length), zeros = count(29, width), places = count(27, fraction.length), exact = count(30, fraction.length);
  const whole = '?'.repeat(Math.max(0, width - zeros)) + '0'.repeat(zeros) || (integer ? '0' : '#'), rest = '0'.repeat(exact) + '?'.repeat(Math.max(0, places - exact));
  const around = (text: string): string => text.split(/([%\xa4])/).map((part) => (part === '%' ? '%' : part === '\xa4' ? currencyCode(format) : literal(part))).join('');
  return `${around(before)}${format.flag(5) ? withGroups(whole) : whole}${fraction && `.${rest.padEnd(fraction.length, '#')}`}${Number.isInteger(thousands) && thousands > 0 ? ','.repeat(thousands) : ''}${around(after)}`;
}
function withGroups(digits: string): string {
  const all = digits.padStart(4, '#');
  return all.slice(0, all.length % 3 || 3) + all.slice(all.length % 3 || 3).replace(/.{3}/g, ',$&');
}

// ---- dates ----

const LETTERS: Readonly<Record<string, (count: number) => string>> = {
  y: (count) => (count === 2 ? 'yy' : 'yyyy'), M: (count) => 'm'.repeat(Math.min(count, 5)), d: (count) => 'd'.repeat(Math.min(count, 2)), E: (count) => (count === 4 ? 'dddd' : 'ddd'),
  H: (count) => 'h'.repeat(Math.min(count, 2)), h: (count) => 'h'.repeat(Math.min(count, 2)), m: (count) => 'm'.repeat(Math.min(count, 2)), s: (count) => 's'.repeat(Math.min(count, 2)),
  S: (count) => '0'.repeat(Math.min(count, 3)), a: () => 'AM/PM',
};
const SAME: Readonly<Record<string, string>> = { L: 'M', c: 'E', e: 'E', u: 'y', Y: 'y', k: 'H', K: 'h' };

function dateCode(pattern: string): string {
  return Array.from(datePattern(pattern), (part) => ('text' in part ? literal(part.text) : LETTERS[SAME[part.letter] ?? part.letter]?.(part.count) ?? '')).join('') || 'yyyy-mm-dd';
}

// ---- durations ----

// In days, of which Excel shows hours, minutes and seconds. Weeks and days it cannot count, so these become hours.
function durationCode(seconds: number, format: Message | undefined): string {
  const flags = unitsOf(seconds, format).map(([flag]) => Math.max(4, flag)), style = format?.number(7) ?? 1, has = (flag: number): boolean => flags.includes(flag);
  const names: Readonly<Record<number, string>> = style === 0 ? {} : style === 1 ? { 4: '"h"', 8: '"m"', 16: '"s"' } : { 4: '" hours"', 8: '" minutes"', 16: '" seconds"' };
  const shown = [4, 8, 16].filter((flag) => has(flag) || (flag === 16 && has(32))), letters: Readonly<Record<number, string>> = { 4: 'h', 8: 'm', 16: 's' };
  const parts = shown.map((flag, i) => `${i ? (style ? letters[flag] : `${letters[flag]}${letters[flag]}`) : `[${letters[flag]}]`}${flag === 16 && has(32) ? '.000' : ''}${names[flag] ?? ''}`);
  return parts.join(style === 0 ? ':' : ' ') || '[h]:mm:ss';
}
