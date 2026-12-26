import { expect, test } from 'vitest';
import { Sequence, type Id } from './sequence.ts';

const order = (sequence: Sequence<unknown>): string[] =>
  [...sequence.runs()].flatMap(({ client, counter, length }) => Array.from({ length }, (_, i) => `${client}.${counter + i}`));

// Someone who writes from the end to the beginning, or the other way, between the only two elements there are.
type Letter = readonly [client: number, counter: number, left: Id, right: Id];
const LEFT: Id = [0, 0], RIGHT: Id = [0, 1];
const backward = (client: number, count: number): Letter[] => Array.from({ length: count }, (_, i) => [client, i + 1, LEFT, i ? [client, i] : RIGHT]);
const forward = (client: number, count: number): Letter[] => Array.from({ length: count }, (_, i) => [client, i + 1, i ? [client, i] : LEFT, RIGHT]);

function sequenceOf(letters: readonly Letter[]): Sequence<unknown> {
  const sequence = new Sequence<unknown>(2, (value) => [value, value]);
  for (const [client, counter, left, right] of letters) sequence.integrate(client, counter, 1, left, right);
  return sequence;
}

test('what several people write at the same place is not mixed, in whatever direction and order', () => {
  const people = [backward(1, 3), forward(2, 3), backward(3, 2)];
  const wanted = ['0.0', '1.3', '1.2', '1.1', '2.1', '2.2', '2.3', '3.2', '3.1', '0.1'];
  for (const [a, b, c] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    expect(order(sequenceOf([...people[a!]!, ...people[b!]!, ...people[c!]!]))).toEqual(wanted);
  }
});

test('of two behind the same element, the one that knew less of what follows comes first', () => {
  // The two in the beginning were put between the same neighbors at the same time. One of the others knew only of one.
  const one: Letter = [1, 1, LEFT, RIGHT], two: Letter = [2, 1, LEFT, RIGHT], knowing: Letter = [4, 1, [1, 1], [2, 1]], other: Letter = [5, 1, [1, 1], RIGHT];
  const wanted = ['0.0', '1.1', '5.1', '4.1', '2.1', '0.1'];
  for (const letters of [[one, two, knowing, other], [one, other, two, knowing], [two, one, other, knowing]]) expect(order(sequenceOf(letters))).toEqual(wanted);
});

test('pairs of elements are found in one walk, with the index of each run, and refused if they are not in order', () => {
  const sequence = new Sequence<unknown>(1000, (value) => [value, value]), stretches = Array.from({ length: 200 }, (_, i) => [i * 5 + 1, 2] as const);
  const hidden = [...sequence.covering([0, 500, 100])];
  for (const run of hidden) sequence.setVisible(run, false);
  const pairs = sequence.endsOf(stretches.slice(0, 150));
  expect([pairs[0], pairs[1], pairs[199], pairs[200], pairs[299]]).toEqual([[0, 1], [0, 2], [0, 497], [0, 601], [0, 847]]);
  expect(sequence.arePairs(pairs)).toBe(true);
  const found = [...sequence.between(pairs)];
  expect(found.map(({ index }) => index)).toEqual(stretches.slice(0, 150).map(([at]) => at));
  expect(found.every(({ run, index }) => run.length === 2 && sequence.indexOf(run) === index)).toBe(true);
  expect([[[0, 1], [0, 2], [0, 2], [0, 3]], [[0, 3], [0, 2]], [[0, 9], [0, 9], [0, 1], [0, 2]], [[0, 1]]].map((ids) => sequence.arePairs(ids as never)))
    .toEqual([false, false, false, false]);
  expect(() => sequence.endsOf([[50, 1], [10, 1]])).toThrow(RangeError);
  expect(() => sequence.endsOf([[899, 2]])).toThrow(RangeError);
});

test('that takes no longer the more they write', () => { // the rule of YATA, taken literally, needs minutes for this
  const count = 20_000, sequence = sequenceOf([...backward(1, count), ...backward(2, count), ...forward(3, count)]);
  expect(order(sequence)).toHaveLength(3 * count + 2);
});
