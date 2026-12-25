import { expect, test } from 'vitest';
import { memory } from './memory.ts';

// Remembers up to 100,000 pixels, and says what it had to make.
function setup() {
  const made: string[] = [], remember = memory<string>(100_000), one = {}, other = {};
  const ask = (of: object, key: string, pixels = 10_000): string => remember(of, key, (weigh) => { made.push(key); weigh(pixels); return key; });
  return { made, remember, one, other, ask };
}

test('what is asked for again is not made again, but for another object it is', () => {
  const { made, one, other, ask } = setup();
  expect([ask(one, 'a'), ask(one, 'a'), ask(one, 'b'), ask(other, 'a')]).toEqual(['a', 'a', 'b', 'a']);
  expect(made).toEqual(['a', 'b', 'a']);
});

test('what has not been used for longest goes first', () => {
  const { made, one, ask } = setup();
  ask(one, 'a', 40_000);
  ask(one, 'b', 40_000);
  ask(one, 'a');
  ask(one, 'c', 40_000);
  made.length = 0;
  ask(one, 'a');
  ask(one, 'c');
  ask(one, 'b', 40_000);
  expect(made).toEqual(['b']);
});

test('what is larger than all there is room for is not kept', () => {
  const { made, one, ask } = setup();
  expect(ask(one, 'a', 200_000)).toBe('a');
  ask(one, 'a', 200_000);
  expect(made).toEqual(['a', 'a']);
});

test('a weight that is only known later counts too', () => {
  const { made, remember, one, ask } = setup();
  let later = (_pixels: number): void => {};
  remember(one, 'a', (weigh) => { later = weigh; return 'a'; });
  ask(one, 'b', 60_000);
  later(60_000);
  made.length = 0;
  ask(one, 'b', 60_000);
  ask(one, 'a');
  expect(made).toEqual(['a']);
});
