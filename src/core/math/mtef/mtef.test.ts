import { describe, expect, test } from 'vitest';
import { toLinear } from '../linear/write.ts';
import { readEquationObject } from './read.ts';

// The stream of an object: a header of 28 bytes, then the equation.
const object = (...mtef: readonly number[]): Uint8Array => new Uint8Array([28, 0, 0, 0, 2, 0, 0, 0, mtef.length, 0, 0, 0, ...Array.from({ length: 16 }, () => 0), ...mtef]);
const said = (data: Uint8Array): string | undefined => {
  const equation = readEquationObject(data);
  return equation && toLinear(equation);
};

// ---- version 3: Equation Editor ----

const END = 0, NONE = 0x11;                // a line that is not there
const line = (...items: (number | number[])[]): number[] => [1, ...items.flat(), END];
const char = (letter: string, face = 3): number[] => [2, face + 128, letter.charCodeAt(0) & 255, letter.charCodeAt(0) >> 8];
const template = (selector: number, variation: number, ...parts: (number | number[])[]): number[] => [3, selector, variation, 0, ...parts.flat(), END];
const old = (...items: (number | number[])[]): Uint8Array => object(3, 1, 1, 3, 0, 10, ...line(...items), END);

describe('Equation Editor 3', () => {
  const [x, n, one, two] = [char('x'), char('n'), char('1', 8), char('2', 8)];
  test.each<[string, (number | number[])[], string]>([
    ['letters and signs', [x, char('+', 6), one], 'x+1'],
    ['a fraction', [template(14, 0, line(x), line(two))], 'x/2'],
    ['a power and an index', [x, template(15, 0, NONE, line(two)), n, template(15, 1, line(one), NONE), x, template(15, 2, line(one), line(two))], 'x^2 n_1 x_1^2'],
    ['a power of a number', [one, two, template(15, 0, NONE, line(n))], '12^n'],
    ['brackets, and one alone', [template(1, 0, line(x)), template(3, 1, line(n))], '(x)[n┤'],
    ['a root', [template(13, 0, line(x), NONE), template(13, 1, line(x), line(n))], '√x√(n&x)'],
    ['a sum, and one with a sign of its own', [template(29, 1, line(x), line(one), line(n), char('å', 6)), template(43, 1, NONE, line(one), NONE, line(char('Å', 6))), n], '∑_1^n▒x⊕_1▒n'],
    ['scripts before a letter', [template(15, 0, NONE, line(two)), x, template(44, 1, line(one), NONE), n], '(_\u200b^2)x(_1^\u200b)n'],
    ['spaces of its own', [x, [2, 152, 4, 235], n], 'x\u2004n'],
    ['a function', [char('s', 2), char('i', 2), char('n', 2), x], 'sin x'],
    ['Greek letters by their place in the font', [char('a', 4), char('W', 5), char('³', 6)], 'αΩ≥'],
    ['a letter with a prime and an index', [[0x22, 131, 120, 0, 6, 5, 0, END], template(15, 1, line(one), NONE)], "x_1^′"],
    ['what was moved by hand', [[0x82, 100, 130, 131, 120, 0], [0x82, 128, 128, 1, 2, 3, 4, 131, 110, 0]], 'xn'],
    ['a size in between', [[9, 101, 0, 1], x, [9, 1, 130], n], 'xn'],
    ['words', [char('i', 1), char('f', 1), char(' ', 1), x], '"if "x'],
  ])('%s', (_, items, expected) => expect(said(old(...items))).toBe(expected));

  test('lines under each other line up at their relations', () => {
    const pile = [0x24, 4, 0, 7, 1, 0, 200, 1, ...line(x, char('=', 6), one), ...line(n, char('=', 6), two), END];
    expect(said(old(pile))).toBe('█(x&=1@n&=2)');
  });
  test('a matrix, without the lines between its cells', () => {
    expect(said(old([5, 1, 2, 0, 2, 2, 0, 0, ...line(x), ...line(one), ...line(two), ...line(n), END]))).toBe('■(x&1@2&n)');
  });
});

// ---- version 5: MathType ----

describe('MathType', () => {
  const text = (value: string): number[] => [...Array.from(value, (letter) => letter.charCodeAt(0)), 0];
  // The start of the quadratic formula in the documentation of the format, with fonts, sizes and styles before it.
  const start = [5, 1, 0, 4, 0, ...text('DSMT4'), 0, 19, ...text('WinAllBasicCodePages'), 17, 5, ...text('Times New Roman'), 17, 3, ...text('Symbol'),
    18, 0, 8, 33, 47, 69, 143, 68, 47, 65, 80, 244, 16, 15, 71, 95, 65, 80, 242, 31, 1, 65, 80, 244, 3, 1, 0, 1, 2, 0, 10];
  const root = [3, 0, 10, 0, 0, 1, 0, 2, 0, 131, 98, 0, 3, 0, 28, 0, 0, 11, 1, 1, 1, 0, 2, 0, 136, 50, 0, 0, 0, 10, 2, 4, 134, 18, 34, 45, 2, 0, 136, 52, 0, 2, 0, 131, 97, 0,
    2, 0, 131, 99, 0, 0, 1, 1, 0];
  const over = [1, 0, 2, 4, 134, 18, 34, 45, 2, 0, 131, 98, 0, 2, 4, 134, 177, 0, 177, ...root, 0], under = [1, 0, 2, 0, 136, 50, 0, 2, 0, 131, 97, 0, 0];

  test('the quadratic formula', () => {
    expect(said(object(...start, 1, 0, 3, 0, 11, 0, 0, ...over, ...under, 0, 0, 0))).toBe('(−b±√(b^2−4ac))/2a');
  });
  test('stops for tabs, what later versions add, and what was in memory after the end', () => {
    const extras = [101, 3, 1, 2, 3, 1, 2, 2, 0, 236, 4, 0, 36, 15, 2, 0, 131, 120, 0, 2, 0, 151, 9, 0, 2, 0, 131, 110, 0, 0, 0];
    expect(said(object(...start, ...extras, 5, 0, 2, 0))).toBe('x\u2003n');
  });
  test('letters in a font of the equation', () => {
    const own = [8, 1, 1, 2, 0, 127, 120, 0]; // bold, Times New Roman
    expect(readEquationObject(object(...start, ...own, 0))?.lines[0]).toEqual([{ type: 'run', text: 'x', style: 'bold' }]);
  });
  test('an integral with a loop, and one side of a bracket', () => {
    const letter = [1, 0, 2, 0, 131, 120, 0, 0], none = [1, 1];
    expect(said(object(...start, 1, 0, 3, 0, 15, 5, 0, ...letter, ...letter, ...none, 0, 3, 0, 2, 1, 0, ...letter, 0, 0, 0))).toBe('∮_x▒x{x┤');
  });
});

test('version 2 has a byte for a character, in the code page of Windows', () => {
  expect(said(object(2, 0, 1, 12, 1, 10, 1, 0x32, 131, 120, 6, 9, END, 2, 134, 163, 2, 129, 133, END, END))).toBe('x̂≤"…"');
});

test('what is no equation, or cut off, does not throw', () => {
  for (const data of [new Uint8Array(), new Uint8Array(40), object(), object(1, 0), object(4, 1, 1, 3, 0)]) expect(readEquationObject(data)).toBeUndefined();
  const whole = old(char('x'), template(14, 0, line(char('a')), line(char('b'))));
  for (let length = 30; length < whole.length; length++) expect(readEquationObject(whole.subarray(0, length))).toBeDefined();
  expect(readEquationObject(old(...Array.from({ length: 5000 }, () => 1)))).toBeDefined();
});
