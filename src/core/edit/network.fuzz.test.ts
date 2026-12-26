// Three to six people on a bad network. Every change of everyone goes to all others by itself, and comes late, twice, or
// long after those that build on it. Some are away for a while and go on working. Everyone undoes and redoes what they did,
// undoings too, and one of them may do that to the others. Whatever happens, a document is what the changes that have come
// make it (testing.ts has the plainest way to work that out), and in the end all have the same.
import { expect, test } from 'vitest';
import { applyAll } from '../document/op.ts';
import { textLength } from '../text/text.ts';
import { decodeChanges, encodeChanges } from './binary/index.ts';
import type { Change } from './change.ts';
import { Replica } from './replica.ts';
import { NARROW, outcome, random, randomOp, spelled, START } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 30), FIRST = Number(process.env['SEED'] ?? 1);

interface Person {
  readonly replica: Replica<typeof NARROW>;
  readonly mail: Uint8Array[];             // what has been sent to them and has not come yet
  away: number;                            // for so many steps
  caret: number;                           // where they type
}

test.each([['a document with something of everything', START], ['one in which all are at the same place', NARROW]])(`${RUNS} random sessions in %s`, (_, start) => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const dice = random(seed), label = `seed ${seed}`;
    const mayUndo = (who: number): boolean => who % 2 ** 40 === 7; // the first
    const people = Array.from({ length: 3 + dice(4) }, (_, i): Person =>
      ({ replica: new Replica<typeof NARROW>(start, { client: 2 ** 40 * dice(2) + 7 - i, mayUndo, piece: 2 + dice(20) }), mail: [], away: 0, caret: 0 }));
    const tell = (me: Person, changes: readonly Change[]): void => {
      for (const other of people) if (other !== me) other.mail.push(encodeChanges(changes));
    };
    // What is several changes need not come together either.
    const tellAll = (me: Person, changes: readonly Change[]): void => { for (const change of changes) tell(me, [change]); };
    for (let step = 0; step < 60; step++) {
      const me = people[dice(people.length)]!, { replica, mail } = me, action = dice(10), where = `${label}, step ${step}`;
      if (action < 2) {
        // A few letters, which are sent one by one, or as one stretch that others may have a part of.
        const since = replica.version, length = textLength(replica.document.body), isStretch = !dice(2);
        me.caret = dice(3) ? Math.min(me.caret, length) : dice(length + 1);
        for (let i = 1 + dice(6); i; i--) {
          const { changes } = replica.commit([{ path: ['body'], delta: [{ retain: me.caret++ }, { insert: 'abcdefgh'[dice(8)]! }] }]);
          if (!isStretch) tell(me, changes);
        }
        if (isStretch) tell(me, replica.changes(dice(2) ? since : { ...since, [replica.client]: dice((since[replica.client] ?? 0) + 1) }));
      } else if (action < 4) {
        const before = replica.document, op = randomOp(before, dice), { changes } = replica.commit([op]);
        expect(replica.document, `${where}: ${JSON.stringify(op)}`).toEqual(applyAll(before, [op]));
        tellAll(me, changes);
      } else if (action < 6) {
        const { version } = replica, whose = me === people[0] ? Number(Object.keys(version)[dice(Object.keys(version).length)] ?? 0) : replica.client;
        if (!version[whose]) continue;
        const seq = 1 + dice(version[whose]), count = 1 + dice(Math.min(version[whose] - seq + 1, 8)), before = replica.document;
        const { changes, ops } = dice(3) ? replica.toggle([[whose, seq, count]], dice(3) > 0) : replica.undo([[[whose, seq, count]]]);
        expect(applyAll(before, ops), `${where}: what undoing says`).toEqual(replica.document);
        tellAll(me, changes);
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
