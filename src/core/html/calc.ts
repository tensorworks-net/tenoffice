// What calc(), min(), max() and clamp() come to, where everything in them is known.
import { entryOf } from '../entries.ts';

const MOST_DEEP = 20;                      // brackets in each other
const VALUE = /\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:[a-z]+|%)?)/iy, OPEN = /\s*(calc|min|max|clamp|)\(/iy, SIGN = /\s*([-+*/,)])/y;
const CHOICES: Readonly<Record<string, (values: readonly number[]) => number>> = {
  min: (values) => values.reduce((a, b) => Math.min(a, b)), max: (values) => values.reduce((a, b) => Math.max(a, b)),
  clamp: ([least = Number.NaN, value = Number.NaN, most = Number.NaN]) => Math.max(least, Math.min(value, most)),
};

export const isCalculated = (text: string): boolean => /^(?:calc|min|max|clamp)\(/i.test(text);

// `lengthOf` is for a number with its unit. A number alone is only a factor.
export function calculated(text: string, lengthOf: (text: string) => number | undefined): number | undefined {
  let at = 0;
  const next = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (match) at = pattern.lastIndex;
    return match?.[1];
  };
  const value = (depth: number): number => {
    const name = next(OPEN)?.toLowerCase();
    if (name === undefined) {
      const number = next(VALUE);
      return number === undefined ? Number.NaN : Number.isNaN(Number(number)) ? lengthOf(number) ?? Number.NaN : Number(number);
    }
    if (depth > MOST_DEEP) return Number.NaN;
    const values: number[] = [];
    let sign: string | undefined;
    do {
      let sum = 0, term = value(depth + 1);
      for (sign = next(SIGN); sign !== undefined && sign !== ',' && sign !== ')'; sign = next(SIGN)) {
        const other = value(depth + 1);
        if (sign === '*') term *= other;
        else if (sign === '/') term /= other;
        else [sum, term] = [sum + term, sign === '-' ? -other : other];
      }
      values.push(sum + term);
    } while (sign === ',');
    if (sign === undefined) return Number.NaN;
    return entryOf(CHOICES, name)?.(values) ?? (values.length === 1 ? values[0]! : Number.NaN);
  };
  const result = value(0);
  return Number.isFinite(result) && !text.slice(at).trim() ? result : undefined;
}
