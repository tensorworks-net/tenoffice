// Strangers among honest people. Each of them knows what someone else does, makes a change to it as anyone would, and sends
// it damaged. It comes to the others at different times, when each knows of other things that happened meanwhile. All must
// refuse the same ones, and have the same document in the end, in which one can go on working.
import { expect, test } from 'vitest';
import { applyAll } from '../document/op.ts';
import { decodeChanges, encodeChanges } from './binary/index.ts';
import type { Change } from './change.ts';
import { Replica } from './replica.ts';
import { damaged, NARROW, random, randomOp, START } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 40), FIRST = Number(process.env['SEED'] ?? 1);

interface Person {
  readonly replica: Replica<object>;
  readonly refused: Set<number>;           // clients
}

test.each([['a document with something of everything', START], ['one in which all are at the same place', NARROW]])(`${RUNS} random sessions in %s`, (_, start) => {
  let taken = 0, refusals = 0;
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const dice = random(seed), forged: Change[] = [];
    const people = Array.from({ length: 3 }, (_, i): Person => ({ replica: new Replica<object>(start, 10 + i), refused: new Set() }));
    const merge = ({ replica, refused }: Person, changes: readonly Change[], where: string): void => {
      const before = replica.document, result = replica.merge(changes);
      for (const { change, reason } of result.refused) {
        refused.add(change.client);
        if (change.client === replica.client || people.some((one) => one.replica.client === change.client)) throw new Error(`${where}: ${reason}: ${JSON.stringify(change)}`);
      }
      expect(applyAll(before, result.ops), where).toEqual(replica.document);
    };
    const edit = ({ replica }: Person): void => void replica.commit([randomOp(replica.document, dice)]);
    for (let step = 0; step < 40; step++) {
      const me = people[dice(3)]!, other = people[dice(3)]!, where = `seed ${seed}, step ${step}`;
      if (dice(3)) edit(me);
      else if (dice(2)) merge(me, other.replica.changes(me.replica.version), where);
      else {
        const stranger = new Replica<object>(start, dice(2) ? 1 + forged.length : 100 + forged.length);
        stranger.merge(me.replica.changes());
        const { change } = stranger.commit(Array.from({ length: 1 + dice(3) }, () => randomOp(start === NARROW || !dice(3) ? stranger.document : me.replica.document, dice)).slice(0, 1));
        const bad = { ...damaged(change, stranger.changes(), dice), client: stranger.client };
        forged.push(bad);
        for (const person of people) if (dice(3)) merge(person, [bad], `${where}: ${JSON.stringify(bad)}`);
      }
    }
    // Everyone hears of everything, one of them in the form of bytes, and goes on.
    for (let round = 0; round < 2; round++) {
      for (const person of people) merge(person, forged, `seed ${seed}, at the end`);
      for (const to of people) for (const from of people) {
        const news = from.replica.changes(to.replica.version);
        merge(to, dice(2) ? news : decodeChanges(encodeChanges(news)), `seed ${seed}, at the end`);
      }
      const [first, ...others] = people;
      for (const { replica, refused } of others) {
        expect([...refused].sort(), `seed ${seed}: who is refused`).toEqual([...first!.refused].sort());
        expect(replica.document, `seed ${seed}`).toEqual(first!.replica.document);
      }
      for (const person of people) edit(person);
    }
    refusals += people[0]!.refused.size;
    taken += forged.filter(({ client }) => people[0]!.replica.version[client]).length;
  }
  // Or this is a test of nothing.
  expect(refusals).toBeGreaterThan(RUNS);
  expect(taken).toBeGreaterThan(RUNS / 4);
}, 2_000 * RUNS);
