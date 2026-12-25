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
  kept = kept.padEnd(keep, '0');
  const whole = kept.slice(0, kept.length - places).replace(/^0+/, '');
  return { whole, fraction: places ? kept.slice(-places).padStart(places, '0') : '' };
}

// The power of ten of a number's first digit.
export const magnitude = (value: number): number => (value === 0 ? 0 : Number(value.toExponential(14).split('e')[1]));

// A number the way General shows it, in at most so many characters without its sign: 11 where the cell is wide enough.
// Undefined if it cannot be shown in so few.
export function generalText(value: number, width = 11): string | undefined {
  if (value === 0) return '0';
  const power = magnitude(value), sign = value < 0 ? '-' : '';
  if (power < width && (power >= -4 || shortest(value).length <= width - 2 - (-power - 1))) {
    const places = Math.max(0, Math.min(width - Math.max(power + 1, 1) - 1, 14 - power));
    const { whole, fraction } = toDecimal(value, 0, places);
    const text = (whole || '0') + (/[1-9]/.test(fraction) ? `.${fraction.replace(/0+$/, '')}` : '');
    if (text.length <= width && (text !== '0' || width < 7)) return sign + text;
  }
  const size = Math.abs(power) > 99 ? 5 : 4;   // of 'E+05'
  for (let places = Math.min(5, width - size - 2); places >= 0 || width - size >= 1; places = 0) {
    const [mantissa, exponent] = Math.abs(value).toExponential(Math.max(0, places)).split('e') as [string, string];
    const text = `${mantissa.replace(/\.?0+$/, '')}E${exponent[0]}${exponent.slice(1).padStart(2, '0')}`;
    if (text.length <= width) return sign + text;
    if (places <= 0) break;
  }
  return undefined;
}

// The digits a number has.
const shortest = (value: number): string => Math.abs(value).toExponential().split('e')[0]!.replace('.', '');

// The fraction nearest to a number whose denominator is not above `most`.
export function nearestFraction(value: number, most: number): readonly [numerator: number, denominator: number] {
  let [n0, d0, n1, d1] = [0, 1, 1, 0], rest = value;
  for (;;) {
    const next = Math.floor(rest);
    if (next * d1 + d0 > most) {
      const step = Math.floor((most - d0) / d1), n = step * n1 + n0, d = step * d1 + d0;
      return Math.abs(value - n / d) < Math.abs(value - n1 / d1) ? [n, d] : [n1, d1];
    }
    [n0, d0, n1, d1] = [n1, d1, next * n1 + n0, next * d1 + d0];
    if (Math.abs(value - n1 / d1) < 1e-14 * Math.max(1, value) || rest === next) return [n1, d1];
    rest = 1 / (rest - next);
  }
}
