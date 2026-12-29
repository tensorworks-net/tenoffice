// For the tests: documents and edits at random, and what a set of changes comes to, worked out in the plainest way there
// is. `outcome` knows nothing of how a replica works. It goes through all changes from the first to the last, letter by
// letter and without anything to make it quick, and must come to the same as every replica did in whatever order.
import { applyAll, type Op, type Path } from '../document/op.ts';
import { equal } from '../equal.ts';
import { toDelta, type DeltaItem } from '../text/delta.ts';
import { embeds, isRichText, paragraph, richText, run, textLength, type RichText } from '../text/text.ts';
import { bornId, elementId, isPlainObject, opLength, propertyId, type Change, type ObjectId, type Version } from './change.ts';
import type { Replica } from './replica.ts';
import type { Id } from './sequence.ts';
import { countOf, lengthOf, partOf } from './typing.ts';

export type Dice = (below: number) => number;

export function random(seed: number): Dice {
  return (below) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}

// ---- a document with something of everything ----

const table = (dice: Dice) =>
  ({ type: 'table', block: true as const, cells: [{ content: richText('cell') }, { content: richText(`c${dice(9)}`) }] });

export interface Item { readonly id: string; readonly name: string; readonly items?: readonly unknown[] }
export const START = {
  props: { name: 'x' } as Record<string, unknown>,
  list: [
    { id: 'a', name: 'a', items: [1, 2] }, { id: 'b', name: 'b', items: [] }, { id: 'c', name: 'c' }, { id: 'd', name: 'd' },
  ] as Item[],
  body: richText([
    paragraph([run('Hello '), run('bold', { bold: true })], { align: 'center' }), table(() => 1) as never,
    paragraph('second'), paragraph(''),
  ]),
};

// One in which people are always at the same place.
export const NARROW = { body: richText('ab'), list: [] as Item[] };

// Every list and every text there is now.
function* places(value: unknown, path: Path = []): Generator<{ path: Path; value: unknown[] | RichText }> {
  if (Array.isArray(value) || isRichText(value)) yield { path, value };
  if (isRichText(value)) for (const { offset, embed } of embeds(value)) yield* places(embed, [...path, offset]);
  else if (Array.isArray(value)) for (const [i, item] of value.entries()) yield* places(item, [...path, i]);
  else if (typeof value === 'object' && value !== null) {
    for (const key in value) yield* places((value as Record<string, unknown>)[key], [...path, key]);
  }
}

// Some letters, one by one, as someone types them.
export function typed(document: { readonly body: RichText }, dice: Dice): Op[] {
  const at = dice(textLength(document.body) + 1);
  return Array.from({ length: 1 + dice(6) }, (_, i) => ({ path: ['body'], delta: [{ retain: at + i }, { insert: 'abcdefgh'[dice(8)]! }] }));
}

// Letters of two halves, and marks that belong to the letter before them, among others.
const WORDS = ['a', 'bc', 'def', '\u{1f600}', 'e\u0301', '\u{1f469}\u200d\u{1f680}', ''];

export function randomOp(document: unknown, dice: Dice): Op {
  const all = [...places(document)];
  const { path, value } = all[dice(all.length)]!;
  if (isRichText(value)) {
    const length = textLength(value), delta: DeltaItem[] = [];
    if (length && !dice(5)) {
      const count = 1 + dice(Math.min(6, length));
      return { path, move: dice(length - count + 1), count, to: dice(length - count + 1) };
    }
    let at = 0;
    for (let i = 0; i <= dice(3); i++) {
      const skip = dice(length - at + 1);
      if (skip) delta.push({ retain: skip });
      at += skip;
      const count = Math.min(length - at, 1 + dice(4));
      const kind = dice(7);
      if (kind < 2) delta.push({ insert: WORDS[dice(WORDS.length)]!, ...(dice(2) && { props: { size: dice(3) } }) });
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
  if (dice(4) === 0 && isPlainObject(target) && !('items' in target)) {
    return { path: [...path, at, 'items'], at: 0, remove: 0, insert: [dice(9)] };
  }
  if (dice(2) && isPlainObject(target)) {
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

// ---- damage ----

const JUNK: readonly unknown[] = [
  null, undefined, true, -1, 0, 1, 1.5, 2 ** 40, 2 ** 53, NaN, '', 'x', 'blocks', 'type', '__proto__', 'constructor', '/body', '/list#0', '/body/blocks', '/body/blocks#0/content', '/props#0', '/list/0', [], [[0, 0, 1]], {},
  { type: 'paragraph' }, { type: 'image' }, { blocks: [] }, richText('junk'),
];

// A change as it comes out of a broken program, or from someone who wants to do harm: mostly right, or nobody would look at
// it. Parts of it are exchanged for junk, for something near, or for what stands in the same place in `others`.
export function damaged(change: Change, others: readonly Change[], dice: Dice): Change {
  const copy = structuredClone(change) as unknown as Record<string, unknown>;
  for (let times = 1 + dice(2); times; times--) {
    let holder = copy, key = dice(8) ? 'ops' : ['client', 'seq', 'after', 'ops', 'typed', 'heard'][dice(6)]!;
    // Down into it, to anywhere.
    for (let inner = holder[key]; typeof inner === 'object' && inner !== null && Object.keys(inner).length && dice(6); inner = holder[key]) {
      holder = inner as Record<string, unknown>;
      key = Object.keys(inner)[dice(Object.keys(inner).length)]!;
    }
    const old = holder[key], all = others.flatMap(({ ops }) => ops), other = all[dice(all.length)] as unknown as Record<string, unknown> | undefined;
    const way = dice(5);
    if (way === 0) holder[key] = structuredClone(JUNK[dice(JUNK.length)]);
    else if (way === 1 && Array.isArray(old)) holder[key] = dice(2) ? old.slice(1) : [...old, ...old];
    else if (way === 2 && other) copy['ops'] = [...copy['ops'] as unknown[], structuredClone(other)];
    else if (typeof old === 'number') holder[key] = old + [-1, 1, 2, -old][dice(4)]!;
    else if (other && key in other) holder[key] = structuredClone(other[key]);
    else delete holder[key];
    if (!Array.isArray(copy['ops'])) break;
  }
  return copy as unknown as Change;
}

// Strangers among honest people. Each of them knows what someone else does, makes a change to it as anyone would, and sends
// it damaged. It comes to the others at different times, when each knows of other things that happened meanwhile. All must
// refuse the same ones, and have the same document in the end, in which one can go on working.
interface Session<D> {
  readonly dice: Dice;
  make(client: number): Pick<Replica<D>, 'document' | 'version' | 'changes' | 'commit' | 'merge'>;
  edit(document: D, dice: Dice): readonly Op[];
  type?(document: D, dice: Dice): readonly Op[];               // letters, each a change of its own
  same(actual: unknown, wanted: unknown, where: string): void; // or an error
}

export function strangers<D>({ dice, make, edit, type, same }: Session<D>): { readonly taken: number; readonly refused: number } {
  const HONEST = 50, forged: Change[] = [];
  const people = [0, 1, 2].map((i) => ({ copy: make(HONEST + i), refused: new Set<number>() }));
  type Person = (typeof people)[number];
  const merge = ({ copy, refused }: Person, changes: readonly Change[], where: string): void => {
    const before = copy.document, result = copy.merge(changes);
    for (const { change: { client }, reason } of result.refused) {
      refused.add(client);
      if (client >= HONEST && client < HONEST + people.length) throw new Error(`${where}: an honest one is refused: ${reason}`);
      // An error while it was being done. Then all of the history has to be gone through once more, which anyone could abuse.
      if (/Error/.test(reason)) throw new Error(`${where}: refused too late: ${reason}`);
    }
    same(applyAll(before, result.ops), copy.document, `${where}: what is told`);
  };
  const work = ({ copy }: Pick<Person, 'copy'>): void => {
    if (type && !dice(3)) for (const op of type(copy.document, dice)) copy.commit([op]);
    else copy.commit(edit(copy.document, dice));
  };
  for (let step = 0; step < 40; step++) {
    const me = people[dice(3)]!, other = people[dice(3)]!;
    if (dice(3)) work(me);
    else if (dice(2)) merge(me, other.copy.changes(me.copy.version), `step ${step}`);
    else {
      const client = forged.length + (dice(2) ? 1 : 100), stranger = make(client);
      stranger.merge(me.copy.changes());
      work({ copy: stranger });
      const all = stranger.changes(), own = all.find((change) => change.client === client);
      if (!own) continue;
      const bad = { ...damaged(own, all, dice), client };
      forged.push(bad);
      for (const person of people) if (dice(3)) merge(person, [bad], `step ${step}: ${JSON.stringify(bad)}`);
    }
  }
  // Everyone hears of everything, and goes on.
  for (let round = 0; round < 2; round++) {
    for (const person of people) merge(person, forged, 'at the end');
    for (const to of people) for (const from of people) merge(to, from.copy.changes(to.copy.version), 'at the end');
    for (const { copy, refused } of people) {
      same([...refused].sort(), [...people[0]!.refused].sort(), 'who is refused');
      same(copy.document, people[0]!.copy.document, 'the same for all');
    }
    for (const person of people) work(person);
  }
  return { refused: people[0]!.refused.size, taken: forged.filter(({ client }) => people[0]!.copy.version[client]).length };
}

// ---- what a set of changes comes to ----

// Each letter as the change of its own that it is, with what is not said but follows: the counter it begins at, and how many
// changes its maker knew when they last heard of others.
export interface Single extends Change { readonly start: number; readonly time: number; readonly knows: Version }
export function singles(changes: Iterable<Change>): Single[] {
  const people = new Map<number, Change[]>();
  for (const change of changes) people.set(change.client, [...(people.get(change.client) ?? []), change]);
  let left = [...people.values()].flatMap((own) => {
    let start = 1;
    return own.sort((a, b) => a.seq - b.seq).flatMap((change) => Array.from({ length: countOf(change) }, (_, i) => {
      const one = partOf(change, start, i, i + 1), first = i ? start + lengthOf(change.ops) + i - 1 : start;
      if (i === countOf(change) - 1) start += lengthOf(change.ops) + i;
      return { ...one, start: first };
    }));
  });
  // Whoever knows a change knows what its maker knew. All are gone through again and again, until nothing is missing.
  const known = new Map<string, Pick<Single, 'knows' | 'time'>>(), result: Single[] = [];
  while (left.length) {
    const { length } = result;
    left = left.filter((one) => {
      const before = [[one.client, one.seq - 1], ...Object.entries(one.after)].filter(([, count]) => count).map(([other, count]) => known.get(`${other}.${count}`));
      if (before.includes(undefined)) return true;
      const knows: Record<number, number> = {}, last = known.get(`${one.client}.${one.seq - 1}`);
      for (const { knows: version } of before as readonly Pick<Single, 'knows'>[]) for (const [other, count] of Object.entries(version)) knows[Number(other)] = Math.max(knows[Number(other)] ?? 0, count);
      knows[one.client] = one.seq;
      const sum = (all: Version): number => Object.values(all).reduce((sum, count) => sum + count, 0);
      const time = last && sum(last.knows) + 1 === sum(knows) ? last.time : sum(knows);
      known.set(`${one.client}.${one.seq}`, { knows, time });
      result.push({ ...one, knows, time });
      return false;
    });
    if (result.length === length) throw new Error('Some of them build on others that are not there');
  }
  return result.sort((a, b) => a.time - b.time || a.client - b.client || a.seq - b.seq);
}

interface Deed {
  readonly change: Single;
  readonly knows: Version;
  readonly switches: { readonly by: Deed; readonly off: boolean }[];
  off: boolean;
}
interface Value { readonly id: Id; readonly by: Deed; readonly value: unknown }
// A place in a sequence: of an element, or one that an element has been moved to.
interface Slot { readonly id: Id; readonly left: Id | null; readonly right: Id | null; readonly by?: Deed; readonly value: unknown; readonly moves?: Id; readonly brings?: readonly [after: Id | null, last: Id]; readonly around?: Around }
// What a letter has got from its neighbors, for each property: how it was before the formatting, and that.
type Around = ReadonlyMap<string, { readonly birth: unknown; readonly formats: readonly Format[] }>;
interface Format { readonly id: Id; readonly by: Deed; readonly from: Id; readonly to: Id; readonly props: object; readonly paragraph: object }
interface Elements { readonly slots: Slot[]; readonly moves: Slot[]; readonly deleted: { readonly id: Id; readonly by: Deed }[]; readonly formats: Format[] }

type Kind = 'props' | 'paragraph';
const valueOf = (look: object | undefined, key: string): unknown => (look as Readonly<Record<string, unknown>> | undefined)?.[key] ?? null;
const isId = (a: Id | null, b: Id | null): boolean => a?.[0] === b?.[0] && a?.[1] === b?.[1];
const isOn = ({ by }: { readonly by?: Deed }): boolean => !by?.off;
// All are gone through from the first change to the last, so the latest of several is the one that came last.
const latest = <T>(items: readonly T[]): T | undefined => items.at(-1);

// One letter, object or paragraph mark of a text. Those of a list are its items.
type Letter = Extract<DeltaItem, { insert: unknown }>;
const lettersOf = (items: readonly DeltaItem[]): Letter[] => items.flatMap((item): Letter[] =>
  (!('insert' in item) ? [] : typeof item.insert === 'string' ? item.insert.split('').map((insert) => ({ ...item, insert })) : [item]));
const partsOf = (value: unknown): readonly unknown[] => (isRichText(value) ? lettersOf(toDelta(value)) : Array.isArray(value) ? value : []);

export function outcome(start: unknown, changes: Iterable<Change>): unknown {
  const deeds = new Map<string, Deed>(), registers = new Map<ObjectId, Value[]>(), sequences = new Map<ObjectId, Elements>();
  const beginnings = new Map<ObjectId, unknown>(); // of the values that came in later
  const beginningOf = (object: ObjectId): unknown => {
    if (beginnings.has(object)) return beginnings.get(object);
    const cut = Math.max(object.lastIndexOf('/'), object.lastIndexOf('#'));
    if (cut < 0) return object ? undefined : start;
    const inner = beginningOf(object.slice(0, cut)), last = object.slice(cut + 1);
    if (object[cut] === '/') return (inner as Record<string, unknown> | undefined)?.[last];
    const part = partsOf(inner)[Number(last)];
    return isRichText(inner) ? (part as Letter).insert : part;
  };
  const elementsOf = (object: ObjectId): Elements => {
    let elements = sequences.get(object);
    if (!elements) {
      const slots = partsOf(beginningOf(object)).map((value, i, { length }): Slot => ({ id: [0, i], left: i ? [0, i - 1] : null, right: i + 1 < length ? [0, i + 1] : null, value }));
      sequences.set(object, (elements = { slots, moves: [], deleted: [], formats: [] }));
    }
    return elements;
  };
  // In the same gap, a replacement of the letter at the left belongs
  // before an addition after that letter. Break ties by writer, then time.
  const replacements = new Set<Slot>();
  const isEarlier = (a: Slot, b: Slot): boolean => {
    if (replacements.has(a) !== replacements.has(b)) return replacements.has(a);
    return a.id[0] < b.id[0] || (a.id[0] === b.id[0] && a.id[1] < b.id[1]);
  };
  // The rule of YATA as Joseph Gentle has it, for one element.
  const integrate = (slots: Slot[], slot: Slot): void => {
    const at = (id: Id | null, none: number): number => (id ? slots.findIndex((other) => isId(other.id, id)) : none);
    const left = at(slot.left, -1), right = at(slot.right, slots.length);
    let place = left + 1;
    for (let i = left + 1, isScanning = false; ; i++) {
      if (!isScanning) place = i;
      if (i === right) break;
      const other = slots[i]!, theirLeft = at(other.left, -1), theirRight = at(other.right, slots.length);
      if (theirLeft < left || (theirLeft === left && theirRight === right && isEarlier(slot, other))) break;
      if (theirLeft === left) isScanning = theirRight < right;
    }
    slots.splice(place, 0, slot);
  };

  // How a letter was before anyone formatted it, and what was said of it after that, on or off, the latest at the end.
  const saidOf = ({ slots, formats }: Elements, slot: Slot, kind: Kind, key: string): { readonly birth: unknown; readonly formats: readonly Format[] } => {
    const at = (id: Id): number => slots.findIndex((other) => isId(other.id, id)), place = at(slot.id), around = slot.around?.get(`${kind}.${key}`);
    const isOver = (format: Format): boolean => at(format.from) <= place && place <= at(format.to) && !isBehind(slot, format);
    return {
      birth: around ? around.birth : valueOf((slot.value as Letter)[kind], key),
      formats: formats.filter((format) => key in format[kind] && (around?.formats.includes(format) || isOver(format))),
    };
  };
  // What someone writes between two letters that were formatted, looking as they do, goes the way of these.
  const lookAround = (elements: Elements, after: Id, before: Id, letter: Letter, { knows, change: { client } }: Deed): Around => {
    const result = new Map<string, { birth: unknown; formats: readonly Format[] }>(), [left, right] = [after, before].map((id) => elements.slots.find((slot) => isId(slot.id, id))!) as [Slot, Slot];
    for (const kind of ['props', 'paragraph'] as const) for (const key of new Set(elements.formats.flatMap((format) => Object.keys(format[kind])))) {
      if (kind === 'paragraph' && letter.insert !== '\n') continue;
      const { birth, formats } = saidOf(elements, left, kind, key), others = saidOf(elements, right, kind, key).formats;
      const isKnown = ({ change }: Deed): boolean => change.client === client || (knows[change.client] ?? 0) >= change.seq;
      const wasOn = (deed: Deed): boolean => !(latest(deed.switches.filter((one) => isKnown(one.by) && wasOn(one.by)))?.off ?? false);
      const both = formats.filter((format) => others.includes(format) && isKnown(format.by)), seen = latest(both.filter(({ by }) => wasOn(by)));
      if (seen && equal(valueOf(seen[kind], key), valueOf(letter[kind], key))) result.set(`${kind}.${key}`, { birth, formats: both });
    }
    return result;
  };
  // Whether someone typed this knowing of the formatting: then it looks as they wanted it.
  const isBehind = ({ id, by }: Slot, format: Format): boolean =>
    by !== undefined && (id[0] === format.id[0] ? id[1] > format.id[1] : (by.knows[format.id[0]] ?? 0) >= format.by.change.seq);

  for (const change of singles(changes)) {
    const by: Deed = { change, knows: change.knows, switches: [], off: false };
    deeds.set(`${change.client}.${change.seq}`, by);
    let counter = change.start;
    for (const op of change.ops) {
      const id: Id = [change.client, counter];
      counter += opLength(op);
      if ('undo' in op) {
        for (const [client, seq, count] of op.undo) for (let i = 0; i < count; i++) deeds.get(`${client}.${seq + i}`)!.switches.push({ by, off: op.off });
      }
      else if ('key' in op) {
        const property = propertyId(op.object, op.key);
        beginnings.set(bornId(id), op.set);
        registers.set(property, [...(registers.get(property) ?? []), { id, by, value: op.set }]);
      } else if ('delete' in op) {
        for (const [client, first, length] of op.delete) for (let i = 0; i < length; i++) elementsOf(op.object).deleted.push({ id: [client, first + i], by });
      } else if ('format' in op) {
        const { formats } = elementsOf(op.object), { format: ends, props = {}, paragraph = {} } = op;
        for (let i = 0; i < ends.length; i += 2) formats.push({ id, by, from: ends[i]!, to: ends[i + 1]!, props, paragraph });
      } else if ('bring' in op) {
        const { slots, moves } = elementsOf(op.object), slot: Slot = { id, left: op.after, right: op.before, by, value: { insert: '' }, brings: op.bring };
        integrate(slots, slot);
        moves.push(slot);
      } else if (!('cells' in op || 'carry' in op)) {
        const { slots, moves } = elementsOf(op.object), moved = 'move' in op ? op.move.flatMap(([client, first, length]) => Array.from({ length }, (_, i): Id => [client, first + i])) : undefined;
        const values = moved ?? ('insert' in op ? op.insert : 'write' in op ? lettersOf(op.write) : []);
        for (const [i, value] of values.entries()) {
          const own: Id = [change.client, id[1] + i], left: Id | null = i ? [change.client, own[1] - 1] : op.after;
          if (!moved) beginnings.set(bornId(own), 'write' in op ? (value as Letter).insert : value);
          const around = 'write' in op && op.after && op.before ? lookAround(elementsOf(op.object), op.after, op.before, value as Letter, by) : undefined;
          const slot: Slot = { id: own, left, right: op.before, by, value, ...(moved && { moves: moved[i]! }), ...(around && { around }) };
          if (!i && 'write' in op && left && elementsOf(op.object).deleted.some((d) => d.by === by && isId(d.id, left))) replacements.add(slot);
          integrate(slots, slot);
          if (moved) moves.push(slot);
        }
      }
    }
  }

  // Whoever undoes something comes after it.
  for (const deed of [...deeds.values()].reverse()) deed.off = latest(deed.switches.filter(isOn))?.off ?? false;

  // The value of an object, from what it was at first.
  const read = (object: ObjectId, value: unknown): unknown => {
    const sequence = sequences.get(object);
    if (isRichText(value)) return lettersRead(object, elementsOf(object));
    if (sequence && (Array.isArray(value) || sequence.slots.some((slot) => !slot.moves && isOn(slot)))) return shownIn(sequence).map(({ id, value }) => read(elementId(object, id), value));
    if (sequence) return undefined;
    if (Array.isArray(value)) return value.map((item, i) => read(elementId(object, [0, i]), item));
    if (typeof value !== 'object' || value === null) return value;
    const keys = new Set([...Object.keys(value), ...propertiesOf(object)]), result: Record<string, unknown> = {};
    for (const key of keys) {
      const id = propertyId(object, key), winner = latest((registers.get(id) ?? []).filter(isOn));
      const now = winner ? read(bornId(winner.id), winner.value) : read(id, (value as Record<string, unknown>)[key]);
      if (now !== undefined) result[key] = now;
    }
    return result;
  };
  const propertiesOf = (object: ObjectId): string[] =>
    [...registers.keys(), ...sequences.keys()].flatMap((id) => (id.startsWith(`${object}/`) && !/[/#]/.test(id.slice(object.length + 1)) ? [id.slice(object.length + 1)] : []));

  // The letters of a text as they are shown: each is somewhere by itself, or was taken by the last move that is about it.
  const inOrder = ({ slots, moves }: Elements): readonly Slot[] => {
    const at = (id: Id | null): number => (id ? slots.findIndex((other) => isId(other.id, id)) : -1);
    const ends = (move: Slot): readonly [number, number] => [at(move.brings![0]) + 1, at(move.brings![1])];
    let places = new Map<Slot, Slot>();    // with which move each letter goes
    for (const move of moves) {
      if (!move.brings || !isOn(move)) continue;
      const [from, to] = ends(move), now = new Map(places);
      for (const slot of slots.slice(from, to + 1)) {
        const [theirFrom, theirTo] = places.has(slot) ? ends(places.get(slot)!) : [-1, slots.length];
        if (theirFrom < from || theirTo > to || (theirFrom === from && theirTo === to)) now.set(slot, move);
      }
      // Whether it would be somewhere in itself.
      let outer = now.get(move);
      while (outer && outer !== move) outer = now.get(outer);
      if (!outer) places = now;
    }
    const within = (move: Slot | undefined): Slot[] => slots.filter((slot) => places.get(slot) === move).flatMap((slot) => (slot.brings ? within(slot) : [slot]));
    return within(undefined);
  };

  // Each element that nobody has taken away, where the last to move it has put it.
  const shownIn = (elements: Elements): Slot[] => (elements.slots.some(({ brings }) => brings) ? inOrder(elements) : elements.slots).flatMap((slot): Slot[] => {
    const { slots, moves, deleted } = elements;
    const element = slot.moves ? slots.find(({ id }) => isId(id, slot.moves!))! : slot;
    if (!isOn(element) || deleted.some((one) => isOn(one) && isId(one.id, element.id))) return [];
    const last = latest(moves.filter((move) => move.moves && isId(move.moves, element.id) && isOn(move)));
    return slot === (last ?? element) ? [element] : [];
  });

  const lettersRead = (object: ObjectId, elements: Elements): unknown[] => shownIn(elements).map((slot) => {
    const { insert, props, paragraph } = slot.value as Letter;
    const look = (own: object | undefined, kind: Kind): object => {
      const result: Record<string, unknown> = {}, keys = [own ?? {}, ...elements.formats.map((format) => format[kind])].flatMap(Object.keys);
      for (const key of new Set(keys)) {
        const { birth, formats } = saidOf(elements, slot, kind, key), last = latest(formats.filter(isOn)), value = last ? valueOf(last[kind], key) : birth;
        if (value !== null) result[key] = value;
      }
      return result;
    };
    const isMark = insert === '\n', isBlock = typeof insert === 'object' && insert.block === true;
    return { insert: typeof insert === 'object' ? read(elementId(object, slot.id), insert) : insert, props: isBlock ? {} : look(props, 'props'), paragraph: isMark ? look(paragraph, 'paragraph') : {} };
  });
  return read('', start);
}

// A document in the form that `outcome` has: every text as its letters.
export function spelled(value: unknown): unknown {
  if (isRichText(value)) {
    return lettersOf(toDelta(value)).map(({ insert, props = {}, paragraph = {} }) => ({ insert: spelled(insert), props, paragraph }));
  }
  if (Array.isArray(value)) return value.map(spelled);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).filter(([, inner]) => inner !== undefined).map(([key, inner]) => [key, spelled(inner)]));
}
