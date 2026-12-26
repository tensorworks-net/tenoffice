// Undoing what one has brought in when others have gone on with it since. They have written in the table that one put in, or
// entered something in the row. That is their work, and it does not go because somebody else undoes something. So what holds it
// stays, and only the rest goes: of three pages that were pasted, all but the table that somebody has written in. Where half of it
// would be worse than all, all of it stays: half a column of a table, or a group beside the drawings that it was made of.
//
// And what somebody has written over does not come back beside it.
import { isRichText, textLength } from '../text/text.ts';
import { birthOf, bornId, opLength, propertyId, type ChangeOp, type ChangeRange, type ObjectId } from './change.ts';
import type { Applied } from './history.ts';
import type { Inside } from './replica.ts';
import type { Id, IdRange } from './sequence.ts';
import { whereShown, type InsertOp, type ItemRun } from './state.ts';

interface Step {
  readonly changes: readonly ChangeRange[];
  readonly entries: readonly Applied[];
  readonly kept: Map<string, Id>;          // what somebody has put something into, by its name
}

const isThing = (value: unknown): value is object => typeof value === 'object' && value !== null && !(value instanceof Uint8Array);
const bringsIn = (op: ChangeOp): op is InsertOp => 'insert' in op || 'write' in op || 'add' in op;

// Whether there can be anything of others in what it brings in.
const mayHold = (op: ChangeOp): boolean =>
  'insert' in op ? op.insert.some(isThing) : 'write' in op ? op.write.some(({ insert }) => isThing(insert)) : 'add' in op || ('key' in op && isThing(op.set));

// The things that it brings in under a name, or with one, each with how many come before it.
function namesIn(op: ChangeOp): { readonly name: string; readonly at: number }[] {
  const named = (values: readonly unknown[], step: number): { readonly name: string; readonly at: number }[] =>
    values.flatMap((value, i) => (isThing(value) && 'id' in value && typeof value.id === 'string' ? [{ name: value.id, at: i * step }] : []));
  if ('insert' in op) return named(op.insert, 1);
  return 'key' in op && isThing(op.set) ? [{ name: op.key, at: 0 }, ...(Array.isArray(op.set) ? named(op.set, 0) : [])] : [];
}

// Of steps that are to be undone, each of which was done at once: the changes that are switched off, and what is to be deleted as
// well, or instead. `find` says where something is in the document, if it is.
export function takingBack(
  steps: readonly (readonly ChangeRange[])[], inside: Inside, find: (object: ObjectId) => unknown,
): { readonly off: readonly ChangeRange[]; readonly rest: readonly ChangeOp[]; readonly isAll: boolean } {
  const undoing = new Undoing(steps, inside, find), all = undoing.steps;
  undoing.keepWhatIsUsed();
  const rest = all.flatMap((step) => (!step.kept.size ? undoing.replacedIn(step) : undoing.isOneThing(step) ? [] : undoing.restOf(step)));
  return {
    off: joined(all.flatMap(({ changes, kept }) => (kept.size ? [] : changes))), rest,
    isAll: !rest.length && all.every(({ kept }) => !kept.size),
  };
}

class Undoing {
  readonly steps: readonly Step[];
  readonly #inside: Inside;
  readonly #find: (object: ObjectId) => unknown;
  readonly #stepOf: ReadonlyMap<Applied, Step>;
  readonly #around = new Map<ObjectId, readonly Id[]>();

  constructor(steps: readonly (readonly ChangeRange[])[], inside: Inside, find: (object: ObjectId) => unknown) {
    this.steps = steps.map((changes): Step => ({ changes, entries: changes.flatMap((range) => [...inside.history.within(range)]), kept: new Map() }));
    this.#inside = inside;
    this.#find = find;
    this.#stepOf = new Map(this.steps.flatMap((step) => step.entries.map((entry) => [entry, step] as const)));
  }

  #stepWith(id: Id): Step | undefined {
    const entry = this.#inside.history.appliedOf(id);
    return entry && this.#stepOf.get(entry);
  }

  // What of all this something is in that is in the document, from the inside out.
  #holding(object: ObjectId): readonly Id[] {
    let ids = this.#around.get(object);
    if (!ids) {
      const born = birthOf(object);
      ids = !born || this.#find(object) === undefined ? [] : [...(this.#stepWith(born) ? [born] : []), ...this.#holding(this.#objectOf(born))];
      this.#around.set(object, ids);
    }
    return ids;
  }

  #objectOf(id: Id): ObjectId {
    return (this.#inside.history.opOf(id) as InsertOp).object;
  }

  // What of some elements is there.
  *#shown(object: ObjectId, [client, from, length]: IdRange): Generator<IdRange> {
    const { sequence } = this.#inside.orders.get(object)!;
    for (let counter = from; counter < from + length; ) {
      const { run, offset } = sequence.find([client, counter]), count = Math.min(run.length - offset, from + length - counter);
      if (whereShown(run)) yield [client, counter, count];
      counter += count;
    }
  }

  // ---- what others have gone on with ----

  keepWhatIsUsed(): void {
    const { history } = this.#inside, holding = [...this.#stepOf.keys()].filter(({ ops }) => ops.some(mayHold));
    if (!holding.length) return;
    // What has a name somebody may have answered: comments say in `parent` which one.
    const named = new Map(holding.flatMap((entry) => entry.ops.flatMap((op, i) =>
      namesIn(op).map(({ name, at }) => [name, [entry.client, history.startsOf(entry)[i]! + at] as Id] as const))));
    const answered = (value: unknown): readonly Id[] => (Array.isArray(value) ? value : [value]).flatMap((one) => {
      const id = isThing(one) && 'parent' in one && typeof one.parent === 'string' ? named.get(one.parent) : undefined;
      return id && this.#find(bornId(id)) !== undefined ? [id, ...this.#holding(this.#objectOf(id))] : [];
    });
    for (const entry of history.since(Math.min(...holding.map(({ at }) => at)))) {
      if (entry.off || this.#stepOf.has(entry)) continue;
      const starts = history.startsOf(entry);
      for (const [i, op] of entry.ops.entries()) for (const id of this.#usedBy(entry, op, starts[i]!, answered)) this.#stepWith(id)!.kept.set(id.join('.'), id);
    }
  }

  // What the work of somebody is in: text, things, or the content of a cell.
  *#usedBy(entry: Applied, op: ChangeOp, start: number, answered: (value: unknown) => readonly Id[]): Generator<Id> {
    if ('cells' in op || 'carry' in op) for (const place of this.#inside.grids!.written(entry, op)) yield* [...place.filter((id) => this.#stepWith(id)), ...this.#holding(op.object)];
    else if ('write' in op || 'insert' in op) {
      const ids = [...this.#holding(op.object), ...('insert' in op ? answered(op.insert) : [])];
      if (ids.length && !this.#shown(op.object, broughtIn(entry, start, op)).next().done) yield* ids;
    } else if ('key' in op) {
      const ids = [...(isRichText(op.set) && textLength(op.set) ? this.#holding(op.object) : []), ...answered(op.set)];
      const { by, id } = (ids.length && this.#inside.registers.get(propertyId(op.object, op.key))?.current) || {};
      if (by === entry && id?.[1] === start) yield* ids;
    }
  }

  // Something that has come instead of something else, or in several places, or with a name that is used elsewhere.
  isOneThing({ entries, kept }: Step): boolean {
    const ops = entries.flatMap(({ ops }) => ops);
    return ops.some((op) => 'delete' in op) || [...kept.values()].some((id) => 'key' in this.#inside.history.opOf(id)) ||
      new Set(ops.filter((op) => bringsIn(op) && mayHold(op)).map((op) => (op as InsertOp).object)).size > 1;
  }

  // What else it has brought in than what is kept.
  restOf({ entries, kept }: Step): ChangeOp[] {
    return this.#insertions(entries).flatMap(({ op, range: [client, start, length] }): ChangeOp[] => {
      if (this.#holding(op.object).some((id) => kept.has(id.join('.')))) return [];
      // The ends of the paragraphs beside it stay as well, or others would come to stand there.
      const letters = 'write' in op ? op.write.map(({ insert }) => (typeof insert === 'string' ? insert : ' ')).join('') : '', ranges: IdRange[] = [];
      const isKept = (at: number): boolean => kept.has(`${client}.${start + at}`), stays = (at: number): boolean => isKept(at) || (letters[at] === '\n' && (isKept(at - 1) || isKept(at + 1)));
      for (let from = 0, at = 0; at <= length; at++) {
        if (at < length && !stays(at)) continue;
        if (at > from) ranges.push(...this.#shown(op.object, [client, start + from, at - from]));
        from = at + 1;
      }
      return ranges.length ? [{ object: op.object, delete: ranges }] : [];
    });
  }

  #insertions(entries: readonly Applied[]): { readonly entry: Applied; readonly op: InsertOp; readonly range: IdRange }[] {
    return entries.flatMap((entry) => entry.ops.flatMap((op, i) =>
      (bringsIn(op) ? [{ entry, op, range: broughtIn(entry, this.#inside.history.startsOf(entry)[i]!, op) }] : [])));
  }

  // ---- what others have written over ----

  // Somebody has replaced a word, and somebody else that by another one. The first word would come to stand beside the third, so it
  // stays away, as the first value of a cell does.
  replacedIn({ entries }: Step): ChangeOp[] {
    if (!entries.some(({ ops }) => ops.some((op) => 'delete' in op))) return [];
    return this.#insertions(entries).flatMap(({ entry, op, range }): ChangeOp[] => {
      const { sequence } = this.#inside.orders.get(op.object)!, [client, start, length] = range, gone: IdRange[] = [];
      if (!('write' in op) || !this.#isDeletedByOthers(op.object, range)) return [];
      let isReplaced = false;
      const look = (run: ItemRun | undefined, next: (run: ItemRun) => ItemRun | undefined): void => {
        for (; run; run = next(run)) {
          const writer = this.#inside.history.appliedOf([run.client, run.counter]);
          if (run.state?.deletedBy?.some((by) => entries.includes(by))) gone.push([run.client, run.counter, run.length]);
          else if (run.visible && !(writer && this.#stepOf.has(writer))) {
            isReplaced ||= (writer?.at ?? -1) > entry.at;
            return;
          }
        }
      };
      look(sequence.find([client, start]).run, (run) => sequence.previous(run));
      look(sequence.next(sequence.find([client, start + length - 1]).run), (run) => sequence.next(run));
      return isReplaced && gone.length ? [{ object: op.object, delete: gone }] : [];
    });
  }

  #isDeletedByOthers(object: ObjectId, [client, from, length]: IdRange): boolean {
    const { sequence } = this.#inside.orders.get(object)!;
    if (!this.#shown(object, [client, from, length]).next().done) return false;
    for (let counter = from; counter < from + length; ) {
      const { run, offset } = sequence.find([client, counter]);
      if (run.state?.deletedBy?.some((by) => !by.off && !this.#stepOf.has(by))) return true;
      counter += run.length - offset;
    }
    return false;
  }
}

const broughtIn = ({ client, count }: Applied, start: number, op: InsertOp): IdRange => [client, start, opLength(op) + count - 1];

const joined = (ranges: readonly ChangeRange[]): ChangeRange[] => {
  const result: ChangeRange[] = [];
  for (const [client, seq, count] of ranges) {
    const [whose, first, before] = result.at(-1) ?? [];
    if (whose === client && first! + before! === seq) result[result.length - 1] = [client, first!, before! + count];
    else result.push([client, seq, count]);
  }
  return result;
};
