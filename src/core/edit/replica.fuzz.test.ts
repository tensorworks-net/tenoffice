// Several people edit at random, undo at random, and hear of each other at random. In the end all have the same document,
// every replica's own operations did what they say, and taking everything back gives the document of the beginning.
import { expect, test } from 'vitest';
import { applyAll, get, type Op, type Path } from '../document/op.ts';
import type { DeltaItem } from '../text/delta.ts';
import { embeds, isRichText, paragraph, richText, run, textLength, type RichText } from '../text/text.ts';
import { Replica } from './replica.ts';

const RUNS = Number(process.env['FUZZ'] ?? 50);

function random(seed: number): (below: number) => number {
  return (below) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}

type Dice = (below: number) => number;
const table = (dice: Dice) =>
  ({ type: 'table', block: true as const, cells: [{ content: richText('cell') }, { content: richText(`c${dice(9)}`) }] });
interface Item { readonly id: string; readonly name: string; readonly items?: readonly unknown[] }
const start = {
  props: { name: 'x' } as Record<string, unknown>,
  list: [
    { id: 'a', name: 'a', items: [1, 2] }, { id: 'b', name: 'b', items: [] }, { id: 'c', name: 'c' }, { id: 'd', name: 'd' },
  ] as Item[],
  body: richText([
    paragraph([run('Hello '), run('bold', { bold: true })], { align: 'center' }), table(() => 1) as never,
    paragraph('second'), paragraph(''),
  ]),
};

// Every list and every text there is now.
function* places(value: unknown, path: Path = []): Generator<{ path: Path; value: unknown[] | RichText }> {
  if (Array.isArray(value) || isRichText(value)) yield { path, value };
  if (isRichText(value)) for (const { offset, embed } of embeds(value)) yield* places(embed, [...path, offset]);
  else if (Array.isArray(value)) for (const [i, item] of value.entries()) yield* places(item, [...path, i]);
  else if (typeof value === 'object' && value !== null) {
    for (const key in value) yield* places((value as Record<string, unknown>)[key], [...path, key]);
  }
}

function randomOp(document: unknown, dice: Dice): Op {
  const all = [...places(document)];
  const { path, value } = all[dice(all.length)]!;
  if (isRichText(value)) {
    const length = textLength(value), delta: DeltaItem[] = [];
    let at = 0;
    for (let i = 0; i <= dice(3); i++) {
      const skip = dice(length - at + 1);
      if (skip) delta.push({ retain: skip });
      at += skip;
      const count = Math.min(length - at, 1 + dice(4));
      const kind = dice(7);
      if (kind < 2) delta.push({ insert: 'abcdef'.slice(dice(5)), ...(dice(2) && { props: { size: dice(3) } }) });
      else if (kind === 2) delta.push({ insert: '\n', paragraph: { indentStart: dice(3) } });
      else if (kind === 3 && all.length < 40) delta.push({ insert: dice(2) ? table(dice) : ({ type: 'image' } as never) });
      else if (count > 0 && kind === 4) (delta.push({ delete: count }), (at += count));
      else if (count > 0) {
        delta.push({
          retain: count, props: dice(2) ? { bold: dice(2) ? true : null } : { size: dice(3) },
          ...(dice(2) && { paragraph: { align: 'end', indentStart: dice(2) ? null : 5 } }),
        });
        at += count;
      }
    }
    return { path, delta };
  }
  const list = value as unknown[];
  if (list.length > 1 && dice(3) === 0) {
    const count = 1 + dice(Math.min(3, list.length - 1));
    return { path, move: dice(list.length - count + 1), count, to: dice(list.length - count + 1) };
  }
  const at = dice(list.length + 1), remove = dice(Math.min(3, list.length - at + 1));
  const target = list[at];
  if (dice(4) === 0 && typeof target === 'object' && target !== null && !('items' in target)) {
    return { path: [...path, at, 'items'], at: 0, remove: 0, insert: [dice(9)] };
  }
  if (dice(2) && typeof target === 'object' && target !== null) {
    return {
      path: [...path, at, ['name', 'extra', 'items'][dice(3)]!],
      set: [undefined, dice(5), [dice(5), { name: 'n' }], { deep: { items: [1] } }][dice(4)],
    };
  }
  return {
    path, at, remove,
    insert: Array.from(
      { length: dice(3) },
      () => (path.at(-1) === 'cells' ? { content: richText('new') } : { id: `${dice(1e9)}`, name: `i${dice(99)}`, items: [dice(9)] }),
    ),
  };
}

// Who brought in and took out which items of the list, to know which have to be there.
interface Deed { readonly by: number; readonly seq: number; readonly brought: readonly string[]; readonly taken: readonly string[] }
const idsOf = (items: readonly unknown[]): string[] => (items as Item[]).map(({ id }) => id);

test(`${RUNS} random sessions converge`, () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const dice = random(seed);
    const replicas = Array.from({ length: 2 + dice(3) }, (_, i) => new Replica(start, i + 1));
    const own = replicas.map(() => new Map<number, boolean>());
    const deeds: Deed[] = [];
    const label = `seed ${seed}`;
    for (let step = 0; step < 30; step++) {
      const who = dice(replicas.length), me = replicas[who]!, mine = own[who]!;
      const action = dice(10);
      if (action < 6) {
        const before = me.document, op = randomOp(before, dice);
        const expected = applyAll(me.document, [op]);
        const { change } = me.commit([op]);
        expect(me.document, `${label}, step ${step}: ${JSON.stringify(op)}`).toEqual(expected);
        expect(new Set(idsOf(me.document.list)).size, `${label}, step ${step}: nothing twice`).toBe(me.document.list.length);
        if (change.ops.length) mine.set(change.seq, false);
        if ('at' in op && op.path.join() === 'list') {
          deeds.push({
            by: who, seq: change.seq, brought: idsOf(op.insert),
            taken: idsOf((get(before, op.path) as unknown[]).slice(op.at, op.at + op.remove)),
          });
        }
      } else if (action < 8 && mine.size) {
        const seq = [...mine.keys()][dice(mine.size)]!, off = !mine.get(seq);
        me.toggle([seq], off);
        mine.set(seq, off);
      } else {
        const other = replicas[dice(replicas.length)]!;
        const before = me.document;
        const ops = me.merge(structuredClone(other.changes(dice(4) ? me.version : {})));
        expect(applyAll(before, ops), `${label}, step ${step}: merged operations`).toEqual(me.document);
      }
    }
    for (const from of replicas) for (const to of replicas) to.merge(from.changes(to.version));
    for (const from of replicas) for (const to of replicas) to.merge(from.changes(to.version));
    for (const replica of replicas) expect(replica.document, label).toEqual(replicas[0]!.document);
    const standing = deeds.filter(({ by, seq }) => own[by]!.get(seq) === false), taken = new Set(standing.flatMap((deed) => deed.taken));
    const all = [...idsOf(start.list), ...standing.flatMap(({ brought }) => brought)];
    expect(idsOf(replicas[0]!.document.list).sort(), `${label}, items`).toEqual(all.filter((id) => !taken.has(id)).sort());
    for (const [who, mine] of own.entries()) {
      for (const [seq, off] of mine) if (!off) replicas[who]!.toggle([seq], true);
      for (const replica of replicas) replica.merge(replicas[who]!.changes(replica.version));
    }
    for (const replica of replicas) expect(replica.document, `${label}, all undone`).toEqual(start);
    expect(get(replicas[0]!.document, ['props', 'name'])).toBe('x');
  }
}, 1_000 * RUNS);
