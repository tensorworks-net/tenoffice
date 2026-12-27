// Numbers as decimal digits, which is what formats are about. Excel keeps 15 of them, so 1.005 to two places is 1.01 though
// the nearest binary number is below it.

export interface Decimal {
  readonly whole: string;                  // '' for less than 1
  readonly fraction: string;               // as many digits as were asked for
}

// The size of a number times a power of ten, rounded to so many places.
export function toDecimal(value: number, power: number, places: number): Decimal {
  const [mantissa, exponent] = Math.abs(value).toExponential(14).split('e') as [string, string];
  const digits = mantissa.replace('.', '');
  const point = Number(exponent) + 1 + power, keep = point + places; // digits before the point, digits that stay
  if (value === 0 || keep < 0) return { whole: '', fraction: '0'.repeat(places) };
  let kept = digits.slice(0, keep);
  if (keep < digits.length && digits[keep]! >= '5') kept = String(Number(kept) + 1).padStart(keep, '0');
  kept = kept.padEnd(keep, '0').padStart(places, '0');
  const split = kept.length - places;
  return { whole: kept.slice(0, split).replace(/^0+/, ''), fraction: kept.slice(split) };
}

// The power of ten of a number's first digit.
export const magnitude = (value: number): number => (value === 0 ? 0 : Number(value.toExponential(14).split('e')[1]));

// A number the way General shows it, in at most so many characters without its sign: 11 where the cell is wide enough.
// Undefined if it cannot be shown in so few.
export function generalText(value: number, width = 11): string | undefined {
  if (value === 0) return '0';
  const sign = value < 0 ? '-' : '', plain = String(Math.abs(value));
  if (plain.length <= Math.min(width, 15) && !plain.includes('e')) return sign + plain; // nearly all are
  const power = magnitude(value);
  // Very small numbers are written out only if that shows all their digits.
  if (power < width && (power >= -4 || shortest(value).length - power <= width - 1)) {
    const { whole, fraction } = toDecimal(value, 0, Math.max(0, Math.min(width - Math.max(power, 0) - 2, 14 - power)));
    const text = (whole || '0') + (/[1-9]/.test(fraction) ? `.${fraction.replace(/(?<!0)0+$/, '')}` : '');
    if (text !== '0' && text.length <= width) return sign + text;
  }
  const places = Math.max(0, Math.min(5, width - (Math.abs(power) > 99 ? 7 : 6)));
  const [mantissa, exponent] = Math.abs(value).toExponential(places).split('e') as [string, string];
  const text = `${mantissa.replace(/\.0*$|(\.\d*?)(?<!0)0+$/, '$1')}E${exponent[0]}${exponent.slice(1).padStart(2, '0')}`;
  return text.length <= width ? sign + text : power < 0 ? '0' : undefined;
}

// The digits a number has.
const shortest = (value: number): string => Math.abs(value).toExponential().split('e')[0]!.replace('.', '');

// A fraction near to a number, with a denominator not above `most`. Not always the nearest: Excel takes the last convergent
// of the continued fraction that fits. Excel floors the actual remainders without a tolerance.
// With one digit it shows 0.3 as 2/7 and 0.1 + 0.2 as 1/3.
export function nearFraction(value: number, most: number): readonly [numerator: number, denominator: number] {
  let [n0, d0, n1, d1] = [0, 1, 1, 0], rest = value;
  for (;;) {
    const next = Math.floor(rest), n = next * n1 + n0, d = next * d1 + d0;
    if (d > most) return [n1, d1];
    if (rest <= next || Math.abs(value - n / d) < 1e-14 * Math.max(1, value)) return [n, d];
    [n0, d0, n1, d1] = [n1, d1, n, d];
    rest = 1 / (rest - next);
  }
}
