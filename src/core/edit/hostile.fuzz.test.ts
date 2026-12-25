// Changes that come damaged, or from someone who means harm, among those of honest people: see `strangers` in testing.ts.
import { expect, test } from 'vitest';
import { Replica } from './replica.ts';
import { NARROW, random, randomOp, START, strangers, typed } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 25), FIRST = Number(process.env['SEED'] ?? 1);

test.each([['a document with something of everything', START], ['one in which all are at the same place', NARROW]])(`${RUNS} random sessions in %s`, (_, start) => {
  let taken = 0, refused = 0;
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const met = strangers({
      dice: random(seed),
      make: (client) => new Replica<typeof NARROW>(start, client),
      edit: (document, dice) => [randomOp(document, dice)],
      type: typed,
      same: (actual, wanted, where) => expect(actual, `seed ${seed}, ${where}`).toEqual(wanted),
    });
    taken += met.taken;
    refused += met.refused;
  }
  // Or this is a test of nothing.
  expect(refused).toBeGreaterThan(RUNS);
  expect(taken).toBeGreaterThan(RUNS / 4);
}, 2_000 * RUNS);
