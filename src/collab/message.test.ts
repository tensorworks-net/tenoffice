import { expect, test } from 'vitest';
import { pack, unpack } from './message.ts';

const bytes = (...all: number[]): Uint8Array => new Uint8Array(all);

test('words and parts come out as they went in', () => {
  const { head, parts } = unpack(pack({ sign: { name: 'Zoë' } }, { changes: [bytes(1, 2), bytes(), bytes(3)], none: [], base: [bytes(9)] }));
  expect(head['sign']).toEqual({ name: 'Zoë' });
  expect(parts('changes')).toEqual([bytes(1, 2), bytes(), bytes(3)]);
  expect([parts('base'), parts('none'), parts('constructor')]).toEqual([[bytes(9)], [], []]);
});

test('what is damaged is no message', () => {
  const good = pack({ a: 1 }, { changes: [bytes(1, 2, 3)] });
  const said = (words: unknown): Uint8Array => pack(words as object);
  const bad = [
    bytes(), bytes(0, 0), bytes(255, 255, 255, 255, 1), good.subarray(0, good.length - 1), said(7), said([1]), said({ sizes: 'x' }), said({ sizes: [1] }),
    said({ sizes: [['a', -1]] }), said({ sizes: [['a', 1e9]] }), said({ sizes: [['a', '1']] }), said({ sizes: [['a', 0.5]] }),
  ];
  for (const one of bad) expect(() => unpack(one)).toThrow();
});
