// Several people edit at random, undo at random, and hear of each other at random. In the end all have the same document,
// every replica's own operations did what they say, and taking everything back gives the document of the beginning.
import { expect, test } from 'vitest';
import { applyAll, get } from '../document/op.ts';
import { lengthOf } from './typing.ts';
import { opLength, type ChangeRange } from './change.ts';
import { Replica } from './replica.ts';
import { random, randomOp, START, type Item } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 30), FIRST = Number(process.env['SEED'] ?? 1);

// Who brought in and took out which items of the list, to know which have to be there.
interface Deed { readonly by: number; readonly seq: number; readonly brought: readonly string[]; readonly taken: readonly string[] }
const idsOf = (items: readonly unknown[]): string[] => (items as Item[]).map(({ id }) => id);

// Every letter and thing of others that is in the document.
function shownOfOthers(me: Replica<typeof START>): string[] {
  const counters = new Map<number, number>();
  return me.changes().flatMap((change) => {
    const { typed = '' } = change;         // letters behind its only operation
    let counter = counters.get(change.client) ?? 1;
    counters.set(change.client, counter + lengthOf(change.ops) + typed.length);
    return change.ops.flatMap((op): string[] => {
      const start = counter;
      counter += opLength(op);
      if (change.client === me.client || !('insert' in op || 'write' in op) || !me.find(op.object)) return [];
      const ids = Array.from({ length: opLength(op) + typed.length }, (_, i) => `@${change.client}.${start + i}`);
      return ids.filter((id) => me.position(id).shown);
    });
  });
}

test(`${RUNS} random sessions converge`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const dice = random(seed);
    const replicas = Array.from({ length: 2 + dice(3) }, (_, i) => new Replica(START, { client: i + 1, piece: 2 + dice(20) }));
    const own = replicas.map(() => new Map<number, { readonly count: number; off: boolean; instead?: readonly ChangeRange[] | undefined }>());
    const deeds: Deed[] = [];
    const label = `seed ${seed}`;
    for (let step = 0; step < 30; step++) {
      const who = dice(replicas.length), me = replicas[who]!, mine = own[who]!;
      const action = dice(10);
      if (action < 6) {
        const before = me.document, op = randomOp(before, dice);
        const expected = applyAll(me.document, [op]);
        const { changes } = me.commit([op]);
        expect(me.document, `${label}, step ${step}: ${JSON.stringify(op)}`).toEqual(expected);
        expect(new Set(idsOf(me.document.list)).size, `${label}, step ${step}: nothing twice`).toBe(me.document.list.length);
        if (changes.length) mine.set(changes[0]!.seq, { count: changes.length, off: false });
        if ('at' in op && op.path.join() === 'list') {
          deeds.push({
            by: who, seq: changes[0]?.seq ?? 0, brought: idsOf(op.insert),
            taken: idsOf((get(before, op.path) as unknown[]).slice(op.at, op.at + op.remove)),
          });
        }
      } else if (action < 8 && mine.size) {
        const [seq, edit] = [...mine][dice(mine.size)]!;
        const range: ChangeRange = [me.client, seq, edit.count], theirs = shownOfOthers(me);
        if (edit.instead) me.toggle(edit.instead, true);
        else if (edit.off || dice(2)) me.toggle([range], !edit.off);
        else {
          ({ instead: edit.instead } = me.undo([[range]]));
          expect(shownOfOthers(me), `${label}, step ${step}: what others have written stays`).toEqual(expect.arrayContaining(theirs));
        }
        edit.off = !edit.off;
        if (edit.instead && (!edit.off || !edit.instead.length)) Object.assign(edit, { instead: undefined, off: false });
      } else {
        const other = replicas[dice(replicas.length)]!;
        const before = me.document;
        const { ops, refused } = me.merge(structuredClone(other.changes(dice(4) ? me.version : {})));
        expect(refused, label).toEqual([]);
        expect(applyAll(before, ops), `${label}, step ${step}: merged operations`).toEqual(me.document);
      }
    }
    for (const from of replicas) for (const to of replicas) to.merge(from.changes(to.version));
    for (const from of replicas) for (const to of replicas) to.merge(from.changes(to.version));
    for (const replica of replicas) expect(replica.document, label).toEqual(replicas[0]!.document);
    const partly = new Set(deeds.filter(({ by, seq }) => own[by]!.get(seq)?.instead).flatMap(({ brought }) => brought)), known = (id: string): boolean => !partly.has(id);
    const standing = deeds.filter(({ by, seq }) => own[by]!.get(seq)?.off === false), taken = new Set(standing.flatMap((deed) => deed.taken));
    const all = [...idsOf(START.list), ...standing.flatMap(({ brought }) => brought)];
    expect(idsOf(replicas[0]!.document.list).filter(known).sort(), `${label}, items`).toEqual(all.filter((id) => !taken.has(id) && known(id)).sort());
    for (const [who, mine] of own.entries()) {
      for (const [seq, { count, off, instead = [] }] of mine) if (!off || instead.length) replicas[who]!.toggle([...instead, [replicas[who]!.client, seq, count]], true);
      for (const replica of replicas) replica.merge(replicas[who]!.changes(replica.version));
    }
    for (const replica of replicas) expect(replica.document, `${label}, all undone`).toEqual(START);
    expect(get(replicas[0]!.document, ['props', 'name'])).toBe('x');
  }
}, 1_000 * RUNS);
