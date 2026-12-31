// The numeric part of Visio format pictures. A dimension can have several parts. Its precision belongs to the last one.
import { entryOf } from '../../core/entries.ts';
import { UNITS, type Unit } from './units.ts';
import { errorOf } from './value.ts';

const TOKEN = /"([^"]*)"|'([^']*)'|\\(.)|([0#]+(?:\s+[0#]+)?\/(?:[0#]*[1-9]\d*|[0#]+)|[0#][0#,]*(?:\.[0#]*)?(?:[eE][-+]?0+)?)(?:(\s*)(u{1,3}|U{1,3})\b)?|(u{1,3}|U{1,3})\b|(\$)/gsu;
const LONG: Readonly<Record<string, string>> = {
  'in.': 'inches', 'ft.': 'feet', 'yd.': 'yards', 'mi.': 'miles', 'nm.': 'nautical miles', mm: 'millimeters', cm: 'centimeters', m: 'meters', km: 'kilometers',
  pt: 'points', p: 'picas', d: 'didots', c: 'ciceros', acre: 'acres', ha: 'hectares', 'deg.': 'degrees', 'rad.': 'radians', "'": 'minutes', '"': 'seconds', '%': 'percent',
  'ed.': 'elapsed days', 'ew.': 'elapsed weeks', 'eh.': 'elapsed hours', 'em.': 'elapsed minutes', 'es.': 'elapsed seconds',
};

const CURRENCIES: Readonly<Record<string, string>> = {
  US: 'USD', GB: 'GBP', JP: 'JPY', CN: 'CNY', HK: 'HKD', TW: 'TWD', IN: 'INR', KR: 'KRW', CA: 'CAD', AU: 'AUD', NZ: 'NZD', CH: 'CHF', PL: 'PLN', CZ: 'CZK', HU: 'HUF',
  DK: 'DKK', NO: 'NOK', SE: 'SEK', TR: 'TRY', IL: 'ILS', UA: 'UAH', RU: 'RUB', BR: 'BRL', MX: 'MXN', ZA: 'ZAR', TH: 'THB', SG: 'SGD', RO: 'RON',
};
const currencies = new Map<string, readonly string[]>();

function currency(locale: string, length: number, given?: string): string {
  if (given === 'XXX') return '';
  const key = locale + (given ?? '');
  let labels = currencies.get(key);
  if (!labels) {
    const country = locale.split('-').at(-1)!, euro = /^(AT|BE|BG|CY|DE|EE|ES|FI|FR|GR|HR|IE|IT|LT|LU|LV|MT|NL|PT|SI|SK)$/.test(country);
    const code = given && given !== 'SYS' ? given : entryOf(CURRENCIES, country) ?? (euro ? 'EUR' : 'USD');
    const symbol = new Intl.NumberFormat(locale, { style: 'currency', currency: code }).formatToParts(1).find(({ type }) => type === 'currency')?.value;
    const long = locale === 'en-US' && code === 'USD' ? 'U.S. dollar' : new Intl.DisplayNames(locale, { type: 'currency' }).of(code);
    currencies.set(key, labels = [symbol ?? code, long ?? code, code]);
  }
  return labels[length - 1]!;
}

function label(short: string, marks: string, locale: string, code?: string): string {
  const upper = marks[0] === 'U';
  if (short === '$') {
    const name = currency(locale, marks.length, code);
    return upper ? name : name.toLocaleLowerCase(locale);
  }
  let name = short;
  if (marks.length === 2) {
    // Visio's space shapes use the long label in the displayed area,
    // then read the rounded label back into their numeric shape data.
    const square = /^(in|ft|yd|mi|nm|mm|cm|m|km)\.?\^2$/.exec(short);
    name = square ? `sq. ${square[1]}.` : entryOf(LONG, short) ?? short;
  }
  return upper ? name.toUpperCase() : name;
}

// Built-in fields switch to scientific notation when their entire numeric
// part would round to zero or a fixed representation needs over 15 digits.
// Pictures 2 and 3 always round to an integer. Odd numbers include a unit.
function fieldNumber(value: number, index: number, locale: string): string | undefined {
  if (!value || index > 9 || index === 2 || index === 3) return;
  const places = index <= 1 ? 4 : Math.floor(index / 2) - 1;
  if (value >= 0.5 / 10 ** places && value < 1e15) return;
  const [digits, power] = value.toExponential().split('e'), mantissa = Number(digits);
  let exponent = Number(power);
  // For small numbers the leading digit counts against the precision. A
  // carry to the next power restores the full number of decimal places.
  const optional = index <= 1, part = optional ? '#' : '0';
  const picture = (count: number) => `0.${part.repeat(count)}`;
  let count = places - (exponent < 0 ? 1 : 0);
  let rendered = digitsOf(mantissa, picture(count), locale);
  if (rendered === digitsOf(10, picture(count), locale)) {
    exponent++;
    count = places;
    rendered = digitsOf(1, picture(count), locale);
  }
  if (!count && !optional) rendered += separatorsOf(locale)[1];
  return `${rendered}${index % 2 ? 'e' : 'E'}${exponent}`;
}

// The abbreviations on the Field menu are localized. An explicit "0 u"
// picture has its own spacing and uses the ShapeSheet abbreviations.
function fieldUnit(short: string, locale: string): string {
  if (locale === 'en-US' && (short === 'mm' || short === 'cm')) return short + '.';
  if (locale === 'pl-PL') {
    if (short === 'acre') return 'acres';
    return short.replace(/^(in|ft|deg)\.(?=\^|$)/, '$1');
  }
  return short;
}

interface NumberFormat {
  readonly locale: string;
  readonly localized: boolean;
  readonly code?: string;
  readonly field?: number;
}

export function formatNumber(value: number, parts: readonly string[], unit: Unit | undefined, { locale, localized, code, field }: NumberFormat): string {
  const section = value < 0 && parts[1] ? parts[1] : value === 0 && parts[2] ? parts[2] : parts[0]!;
  const sign = value < 0 && !parts[1] ? '-' : '';
  const percent = section.includes('%') && /%/.test(section.replace(/"[^"]*"|'[^']*'|\\./gs, ''));
  const number = Math.abs(value * (percent && unit !== UNITS['PER'] ? 100 : 1));
  if (!Number.isFinite(number)) throw errorOf('#NUM!');
  const split = unit === UNITS['F_I'] ? ['ft.', 'in.'] : unit === UNITS['P_PT'] ? ['p', 'pt'] : unit === UNITS['C_D'] ? ['c', 'd'] : unit === UNITS['AD'] ? ['deg.', "'", '"'] : undefined;
  let done = false;
  const made = section.replace(TOKEN, (_, quoted?: string, single?: string, escaped?: string, digits?: string, space?: string, marks?: string, prefix?: string, dollar?: string) => {
    if (quoted !== undefined || single !== undefined) return quoted ?? single!;
    if (escaped !== undefined) return escaped;
    if (dollar) return currency(locale, 1, code);
    const short = code !== 'XXX' && unit?.shown.trim();
    if (digits === undefined) return short ? label(short, prefix!, locale, code) : '';
    if (done) return '';
    done = true;
    if (split && marks) {
      const dimensions = dimension(number, digits, split.length, locale);
      return dimensions.map((part, index) => part && `${part}${space}${label(split[index]!, marks, locale)}`).filter(Boolean).join(' ');
    }
    if ((unit === UNITS['IN_F'] || unit === UNITS['MI_F']) && !digits.includes('/')) digits = '# #/##';
    const text = (field === undefined || digits.includes('/') ? undefined : fieldNumber(number, field, locale)) ?? digitsOf(number, digits, locale);
    if (!short || !marks) return text;
    const suffix = label(short, marks, locale, code);
    if (field === undefined) return text + space + suffix;
    return text + (suffix === '%' ? '' : space) + (localized ? fieldUnit(suffix, locale) : suffix);
  });
  return `${/[1-9]/.test(made) ? sign : ''}${made}`;
}

function dimension(value: number, picture: string, count: number, locale: string): string[] {
  const base = count === 3 ? 60 : 12, whole = Math.trunc(value * base ** (count - 2));
  const least = (value * base ** (count - 2) - whole) * base;
  let left = whole, small = digitsOf(least, picture, locale);
  if (small === digitsOf(base, picture, locale)) { left++; small = digitsOf(0, picture, locale); }
  const suppress = picture.startsWith('#'), parts = [suppress && !/[1-9]/.test(small) ? '' : small];
  while (parts.length < count) {
    const next = parts.length === count - 1 ? left : left % base;
    parts.unshift(suppress && !next ? '' : String(next));
    left = Math.trunc(left / base);
  }
  return parts;
}

const separators = new Map<string, readonly [string, string]>([['en-US', [',', '.']]]);
function separatorsOf(locale: string): readonly [string, string] {
  let found = separators.get(locale);
  if (!found) {
    const parts = new Intl.NumberFormat(locale).formatToParts(12345.6);
    separators.set(locale, found = [parts.find(({ type }) => type === 'group')?.value ?? ',', parts.find(({ type }) => type === 'decimal')?.value ?? '.']);
  }
  return found;
}

function digitsOf(value: number, picture: string, locale: string): string {
  const by = picture.split('/')[1];
  if (by) return fraction(value, by, picture.includes(' '));
  const scientific = /^(.+)([eE])([+-]?)(0+)$/.exec(picture);
  if (scientific) {
    const [, mantissa, letter, sign, zeros] = scientific;
    const places = mantissa!.split('.')[0]!.replaceAll(',', '').length;
    const [coefficient, power] = value.toExponential().split('e');
    let exponent = value ? Number(power) - places + 1 : 0;
    let shown = digitsOf(Number(coefficient) * 10 ** (places - 1), mantissa!, locale);
    if (shown === digitsOf(10 ** places, mantissa!, locale)) { exponent++; shown = digitsOf(10 ** (places - 1), mantissa!, locale); }
    return `${shown}${letter}${exponent < 0 ? '-' : sign === '+' ? '+' : ''}${String(Math.abs(exponent)).padStart(zeros!.length, '0')}`;
  }
  const [front = '', behind = ''] = picture.split('.'), least = behind.lastIndexOf('0') + 1, [group, point] = separatorsOf(locale);
  // Converting stored inches back to metric can put a decimal tie a few ulps below the
  // midpoint. At 121.5 cm the dimension on the plan should read 122 cm.
  if (behind.length <= 15) {
    const factor = 10 ** behind.length, scaled = value * factor, gap = Math.floor(scaled) + 0.5 - scaled;
    if (gap >= 0 && gap <= Math.min(1e-7, Math.max(scaled, 1) * Number.EPSILON * 16)) value = Math.ceil(scaled) / factor;
  }
  let [integer = '0', decimals = ''] = value.toFixed(Math.min(100, behind.length)).split('.');
  if (value >= 1e21 && Number.isFinite(value)) {
    // toFixed switches to exponential notation at 10^21, including the exponent in the fractional digits.
    const [digits, power] = value.toExponential().split('e');
    integer = digits!.replace('.', '').padEnd(Number(power) + 1, '0');
    decimals = '0'.repeat(least);
  }
  while (decimals.length > least && decimals.endsWith('0')) decimals = decimals.slice(0, -1);
  integer = integer.padStart(front.replace(/[^0]/g, '').length, '0');
  if (front.includes(',') && integer.length > 3) {
    const first = integer.length % 3 || 3;
    let grouped = integer.slice(0, first);
    for (let at = first; at < integer.length; at += 3) grouped += group + integer.slice(at, at + 3);
    integer = grouped;
  }
  if (integer === '0' && !front.includes('0')) integer = '';
  return decimals ? `${integer}${point}${decimals}` : integer;
}

// A stencil can build the picture from the dimension's precision. Both /16 and /#16 round
// to sixteenths, but only the latter reduces 8/16 to 1/2 (Visio, About Format Pictures).
function fraction(value: number, by: string, hasWhole: boolean): string {
  const reduced = /^[0#]+([1-9]\d*)$/.exec(by), fixed = reduced ? Number(reduced[1]) : /^\d+$/.test(by) ? Number(by) : 0;
  if (fixed > 99999) throw errorOf('#VALUE!');
  let whole = hasWhole ? Math.floor(value) : 0;
  const part = value - whole;
  let above = Math.round(part * fixed), below = fixed;
  if (reduced && above) {
    if (!Number.isSafeInteger(above)) throw errorOf('#NUM!');
    let a = above, b = fixed;
    while (b) [a, b] = [b, a % b];
    above /= a;
    below /= a;
    if (below === 1) return String(whole + above);
  } else if (!fixed) {
    // Of the two nearest continued fractions whose denominators fit, keep the closer one.
    const most = 10 ** Math.min(5, by.length) - 1;
    let prior = 0, priorBy = 1, rest = part;
    above = 1;
    for (;;) {
      const next = Math.floor(rest);
      if (next * below + priorBy > most) {
        const step = Math.floor((most - priorBy) / below);
        prior += step * above;
        priorBy += step * below;
        if (Math.abs(part - prior / priorBy) < Math.abs(part - above / below)) { above = prior; below = priorBy; }
        break;
      }
      [prior, above] = [above, prior + next * above];
      [priorBy, below] = [below, priorBy + next * below];
      if (rest === next) break;
      rest = 1 / (rest - next);
    }
  }
  if (hasWhole && above === below) { whole++; above = 0; }
  return above ? `${whole ? `${whole} ` : ''}${above}/${below}` : String(whole);
}
