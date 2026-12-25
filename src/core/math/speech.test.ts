import { expect, test } from 'vitest';
import { fromLinear } from './linear/read.ts';
import { toSpeech } from './speech.ts';

test.each([
  ['x^2+y^3', 'x squared plus y cubed'], ['1/2', '1 over 2'], ['(a+b)/c', 'the fraction a plus b over c, end fraction'], ['√x', 'the square root of x'], ['√(n&x)', 'the nth root of x'],
  ['∑_(k=0)^n▒a_k', 'the sum from k equals 0 to n of a sub k'], ['∫f', 'the integral of f'], ['sin x', 'sine of x'], ['lim┬(x→0) x', 'the limit as x goes to 0 of x'],
  ['(■(a&b@c&d))', 'the 2 by 2 matrix row 1: a, b; row 2: c, d, end matrix'], ['|x|', 'the absolute value of x'], ['α≤Γ', 'alpha is less than or equal to capital gamma'], ['v⃗', 'v vector'], ['x "if" y', 'x if y'],
  ['█(a&=b@c&=d)', 'line 1: a equals b; line 2: c equals d'], ['1/', '1 over'], ['ℝ', 'double-struck capital R'], ['1.5x', '1.5 x'], ['(n¦k)', 'n choose k'],
])('%s', (linear, spoken) => expect(toSpeech({ lines: [fromLinear(linear)] })).toBe(spoken));
