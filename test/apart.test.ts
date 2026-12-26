// People come together again after days, in small: apart.speed.ts does it with thousands of edits.
import { expect, test } from 'vitest';
import { equal } from '../src/core/equal.ts';
import { findings, meet, type Findings, type Trade } from './apart.ts';
import { ordering } from './apart-sheets.ts';
import { presenting } from './apart-slides.ts';
import { writing } from './apart-word.ts';

const RUNS = Number(process.env['FUZZ'] ?? 3), FIRST = Number(process.env['SEED'] ?? 1), DAYS = { alone: 80, together: 200, others: 5 };

// `allowed`: what may be found, and is right all the same.
function check<D>(trade: Trade<D>, allowed: readonly string[]): void {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const met = meet(trade, { ...DAYS, seed }), found: Findings = findings(trade, met);
    expect(equal(met.ann.document, met.room.document), `seed ${seed}`).toBe(true);
    expect(Object.fromEntries(Object.entries(found).filter(([what, all]) => all.length && !allowed.includes(what))), `seed ${seed}`).toEqual({});
  }
}

// Both have put another word in the place of the same one, so there are two of them.
test('in a text nothing is there twice, lost or torn apart', { timeout: 60_000 }, () => check(writing, ['words without a space between']));
test('in a list of orders neither', { timeout: 60_000 }, () => check(ordering, []));
test('nor in a presentation', { timeout: 60_000 }, () => check(presenting, ['gone with what it was in, which the others have deleted']));
