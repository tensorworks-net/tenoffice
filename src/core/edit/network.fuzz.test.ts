// Three to six people on a bad network. Every change of everyone goes to all others by itself, and comes late, twice, or
// long after those that build on it. Some are away for a while and go on working. Whatever happens, a document is what the
// changes that have come make it (testing.ts has the plainest way to work that out), and in the end all have the same.
import { expect, test } from 'vitest';
import { applyAll } from '../document/op.ts';
import { decodeChanges, encodeChanges } from './binary/index.ts';
import { Replica } from './replica.ts';
import { NARROW, outcome, random, randomOp, spelled, START } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 30), FIRST = Number(process.env['SEED'] ?? 1);

interface Person {
  readonly replica: Replica<object>;
  readonly mail: Uint8Array[];             // what has been sent to them and has not come yet
  readonly own: Map<number, boolean>;      // changes by seq, and whether they are undone
  away: number;                            // for so many steps
}

test.each([['a document with something of everything', START], ['one in which all are at the same place', NARROW]])(`${RUNS} random sessions in %s`, (_, start) => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const dice = random(seed), label = `seed ${seed}`;
    const people = Array.from({ length: 3 + dice(4) }, (_, i): Person => ({ replica: new Replica<object>(start, 2 ** 40 * dice(2) + 7 - i), mail: [], own: new Map(), away: 0 }));
    for (let step = 0; step < 60; step++) {
      const me = people[dice(people.length)]!, { replica, mail, own } = me, action = dice(10), where = `${label}, step ${step}`;
      if (action < 4 || (action < 6 && !own.size)) {
        const before = replica.document, op = randomOp(before, dice), { change } = replica.commit([op]);
        expect(replica.document, `${where}: ${JSON.stringify(op)}`).toEqual(applyAll(before, [op]));
        if (!change.ops.length) continue;
        own.set(change.seq, false);
        for (const other of people) if (other !== me) other.mail.push(encodeChanges([change]));
      } else if (action < 6) {
        const seq = [...own.keys()][dice(own.size)]!, off = !own.get(seq), { change } = replica.toggle([seq], off);
        own.set(seq, off);
        for (const other of people) if (other !== me) other.mail.push(encodeChanges([change]));
      } else if (action === 9 && !me.away) me.away = 3 + dice(12);
      else if (me.away) me.away--;
      else if (mail.length) {
        // Any number of letters from anywhere in the pile. Some come once more later.
        const came = Array.from({ length: 1 + dice(4) }, () => (mail.length ? mail.splice(dice(mail.length), 1)[0]! : undefined)).filter((letter) => letter !== undefined);
        if (!dice(4)) mail.push(came[0]!);
        const before = replica.document, { ops, refused } = replica.merge(came.flatMap(decodeChanges));
        expect(refused, where).toEqual([]);
        expect(applyAll(before, ops), `${where}: what the operations say`).toEqual(replica.document);
        if (!dice(8)) expect(spelled(replica.document), `${where}: with ${mail.length} still to come`).toEqual(outcome(start, replica.changes()));
      }
    }
    for (const { replica, mail } of people) while (mail.length) replica.merge(decodeChanges(mail.splice(dice(mail.length), 1)[0]!));
    const [first, ...others] = people.map(({ replica }) => replica), wanted = outcome(start, first!.changes());
    expect(spelled(first!.document), `${label}: what the changes come to`).toEqual(wanted);
    for (const other of others) {
      expect(other.incomplete, label).toBe(false);
      expect(other.document, label).toEqual(first!.document);
    }
  }
}, 2_000 * RUNS);
