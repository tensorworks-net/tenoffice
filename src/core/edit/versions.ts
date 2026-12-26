// The versions of a document as someone looks at them: which there were, what the document was like, what has changed from
// one to another, and who did it. A version is how many changes of everyone there were, so any that is remembered can be
// made again from the history.
import { get, type Op, type Path } from '../document/op.ts';
import { equal } from '../equal.ts';
import { patch, toDelta, type DeltaItem, type Patch } from '../text/delta.ts';
import { isRichText, type RichText } from '../text/text.ts';
import { parseId, type ChangeRange, type ObjectId, type Version } from './change.ts';
import type { Copy } from './editor.ts';
import type { Formatting } from './elements.ts';
import type { CellPlace, CellState } from './grids.ts';
import { isLater, type Applied, type History } from './history.ts';
import { BASE, type Id, type Run } from './sequence.ts';
import { elementOf, formattingOf, inForce, whereShown, type Entry, type Order } from './state.ts';

// ---- which there were ----

// Kept by whoever wants to show them, next to the history: a server, or everybody for themselves.
export interface Moment {
  readonly time: number;                   // milliseconds since 1970
  readonly version: Version;
  readonly name?: string;
}

// With one more. It takes the place of the last one, unless that has a name or the one before is so long ago already: so a
// day of typing leaves one behind every ten minutes.
export function remember(moments: readonly Moment[], moment: Moment, every = 600_000): Moment[] {
  const last = moments.at(-1), before = moments.at(-2);
  if (last && !moment.name && equal(last.version, moment.version)) return [...moments];
  const isSoon = last && !last.name && before && moment.time - before.time <= every;
  return [...(isSoon ? moments.slice(0, -1) : moments), moment];
}

// The changes that were made from one version to another, all or those of one person.
export const rangesBetween = (from: Version, to: Version, client?: number): ChangeRange[] =>
  Object.entries(to).flatMap(([key, count]): ChangeRange[] => {
    const whose = Number(key), known = from[whose] ?? 0;
    return count > known && (client === undefined || client === whose) ? [[whose, known + 1, count - known]] : [];
  });

// ---- what has changed ----

// What is different in a document from how it was, and who did it, by client number. `path` and `at` are where it is now.
// What has come in is told as a whole and not what was done inside of it, and so is what is gone.
export type Difference = { readonly path: Path; readonly by: number } & (
  | { readonly kind: 'added' | 'moved'; readonly at: number; readonly count: number }                    // letters, items, rows
  | { readonly kind: 'removed'; readonly at: number; readonly count: number; readonly content: unknown } // it stood before `at`
  | { readonly kind: 'formatted'; readonly at: number; readonly count: number; readonly before: Formatting }
  | { readonly kind: 'changed'; readonly before: unknown }                                               // a property
  // Of a grid. `parts` are what has changed about it: its `content`, or properties of its format.
  | CellPlace & { readonly kind: 'cell'; readonly parts: readonly string[]; readonly was: CellPlace & { readonly path: Path } });

// From one version to a later one: `compare(editor.at(yesterday), editor.at())`. Everything has a name that never changes,
// so nothing is guessed from what the documents say.
export function compare<D>(then: Copy<D>, now: Copy<D>): Difference[] {
  const old = then.inside, present = now.inside, who = judge(then.version), differences: Difference[] = [];
  const inBoth = (object: ObjectId): readonly [Path, Path] | undefined => {
    const before = then.find(object), after = before && now.find(object);
    return after && [before, after];
  };

  for (const [object, order] of present.orders) {
    const paths = inBoth(order.owner), parsed = parseId(object);
    if (!paths) continue;
    const path = order.owner === object || parsed.type !== 'property' ? paths[1] : [...paths[1], parsed.key]; // rows are of a grid
    const value = get(then.document, paths[0]), wherePlaced = places(old.orders.get(object), order.elements.length(value));
    for (const { kind, from = 0, before = {}, ...rest } of joined(stretches(order, wherePlaced, present.history, who))) {
      const place = { path, ...rest };
      differences.push(kind === 'removed' ? { kind, ...place, content: order.elements.slice(value, from, from + rest.count) }
        : kind === 'formatted' ? { kind, ...place, before }
        : { kind, ...place });
    }
  }

  for (const [property, { entries }] of present.registers) {
    const parsed = parseId(property), by = overruler(entries, old.registers.get(property)?.entries, who);
    const paths = by !== undefined && parsed.type === 'property' ? inBoth(parsed.object) : undefined;
    if (by === undefined || !paths || parsed.type !== 'property') continue;
    const path = [...paths[1], parsed.key], before = get(then.document, [...paths[0], parsed.key]);
    if (!equal(before, get(now.document, path))) differences.push({ kind: 'changed', path, by, before });
  }

  const nameOf = ({ grid, row, column }: CellState): string => [grid, ...row, ...column].join(' ');
  const cells = new Map(Array.from(old.grids?.cells() ?? [], (cell) => [nameOf(cell), cell.parts]));
  for (const cell of present.grids?.cells() ?? []) {
    const { grid, row, column, parts } = cell, paths = inBoth(grid);
    const was = paths && old.grids!.placeOf(grid, row, column), place = was && present.grids!.placeOf(grid, row, column);
    if (!place) continue;
    for (const [by, keys] of byPerson(parts, cells.get(nameOf(cell)), who)) {
      differences.push({ kind: 'cell', path: paths[1], by, ...place, parts: keys, was: { path: paths[0], ...was } });
    }
  }
  return differences;
}

// ---- who did it ----

// Who made one of some changes, if it was made since. Else it was a matter of undoing or redoing them, or others that go
// with them, and whoever did that last is the one. Nobody did what follows from something else: a row that comes up from
// below the end of the sheet.
type Who = (made: readonly (Applied | undefined)[], others?: readonly (Applied | undefined)[]) => number | undefined;

function judge(since: Version): Who {
  const isNew = ({ client, seq }: Applied): boolean => seq > (since[client] ?? 0);
  return (made, others = made) => {
    const own = made.find((change) => change && !change.off && isNew(change));
    if (own) return own.client;
    const involved = new Set(others);
    let latest: Applied | undefined;
    for (const change of involved) {
      for (const { by } of change?.switches ?? []) {
        involved.add(by);
        if (isNew(by) && (!latest || isLater(by, latest))) latest = by;
      }
    }
    return latest?.client;
  };
}

// Whoever saw to it that another of several values counts than did, if one does.
function overruler(entries: readonly Entry[], old: readonly Entry[] = entries.slice(0, 1), who: Who): number | undefined {
  const winner = inForce(entries);
  return isSame(winner.id, inForce(old).id) ? undefined : who([winner.by], entries.map(({ by }) => by));
}

type Values = ReadonlyMap<string, readonly Entry[]>;

// What each person changed of several values that are kept by their names.
function byPerson(values: Values | undefined, old: Values | undefined, who: Who): Map<number, string[]> {
  const people = new Map<number, string[]>();
  for (const [key, entries] of values ?? []) {
    const by = overruler(entries, old?.get(key), who);
    if (by === undefined || equal(inForce(entries).value ?? null, valueBefore(key, entries, old) ?? null)) continue;
    const keys = people.get(by);
    if (keys) keys.push(key);
    else people.set(by, [key]);
  }
  return people;
}
const valueBefore = (key: string, entries: readonly Entry[], old: Values | undefined): unknown =>
  inForce(old?.get(key) ?? entries.slice(0, 1)).value;

// ---- what happened to the elements of a sequence ----

// Elements in a row to which the same was done by the same person.
interface Stretch {
  readonly kind: 'added' | 'moved' | 'removed' | 'formatted';
  readonly at: number;
  readonly count: number;
  readonly by: number;
  readonly from?: number;                  // what was removed: where it was
  readonly before?: Formatting;
}

// Where an element was, and `count` that follow it.
interface Placed {
  readonly count: number;
  readonly isKnown: boolean;               // it had come in, though it may have been deleted
  readonly index?: number;                 // if it was there
  readonly slot?: Id;                      // another one if it has been moved
  readonly places?: readonly Id[] | undefined; // of a text: by which it is shown where it is
  readonly formats?: Values | undefined;
}

function places(order: Order | undefined, length: number): (id: Id, most: number) => Placed {
  if (!order) {
    return ([client, counter], most) => (client !== BASE || counter >= length
      ? { count: most, isKnown: client === BASE }
      : { count: Math.min(most, length - counter), isKnown: true, index: counter, slot: [client, counter] });
  }
  const { sequence } = order, shownAt = new Map<Run<unknown>, { readonly index: number; readonly places: readonly Id[] }>();
  let index = 0;
  for (const { run, places } of sequence.shown()) {
    shownAt.set(run, { index, places });
    if (run.visible) index += run.length;
  }
  return ([client, counter], most) => {
    if (!sequence.has([client, counter, 1])) return { count: most, isKnown: false };
    const { run, offset } = sequence.find([client, counter]), shown = whereShown(run);
    return {
      count: Math.min(most, run.length - offset), isKnown: true, formats: run.state?.formats,
      ...(shown && { index: shownAt.get(shown)!.index + offset, slot: [shown.client, shown.counter + offset], places: shownAt.get(shown)!.places }),
    };
  };
}

function* stretches({ sequence }: Order, wherePlaced: ReturnType<typeof places>, history: History, who: Who): Generator<Stretch> {
  let index = 0;
  // By whom a stretch of text has come to another place: who moved the outermost of what it is in that is not where it was, or took such
  // a move back.
  const mover = (now: readonly Id[], then: readonly Id[] = []): number | undefined => {
    const i = [...now, ...then].findIndex((_, i) => !isSame(now.at(-1 - i), then.at(-1 - i)) && (now.at(-1 - i) ?? then.at(-1 - i)));
    const [to, from] = [now, then].map((places) => places.at(-1 - i)).map((place) => place && history.appliedOf(place));
    return i < 0 ? undefined : who([to], [to, from]);
  };
  for (const { run, places } of sequence.shown()) {
    const element = elementOf(run), { deletedBy = [], formats, slots = [] } = element.state ?? {};
    for (let offset = 0, count: number; offset < run.length; offset += count) {
      const id: Id = [element.client, element.counter + offset], placed = wherePlaced(id, run.length - offset);
      ({ count } = placed);
      const at = index + (run.visible ? offset : 0), isInPlace = isSame(placed.slot, [run.client, run.counter + offset]);
      const presence = [history.appliedOf(id), ...deletedBy];
      if (run.visible && placed.index === undefined) {
        const by = placed.isKnown ? who([], presence) : element.client;
        if (by !== undefined) yield { kind: 'added', at, count, by };
      } else if (run.visible) {
        const by = isInPlace ? mover(places, placed.places) : who([inForce(slots).by], slots.map(({ by }) => by));
        if (by !== undefined) yield { kind: 'moved', at, count, by };
        for (const [by, keys] of byPerson(formats, placed.formats, who)) {
          const before = formattingOf(keys.map((key) => [key, valueBefore(key, formats!.get(key)!, placed.formats)]));
          yield { kind: 'formatted', at, count, by, before };
        }
      } else if (isInPlace && !whereShown(element)) {
        const by = who(deletedBy, presence);
        if (by !== undefined) yield { kind: 'removed', at, count, by, from: placed.index! };
      }
    }
    if (run.visible) index += run.length;
  }
}

// Those that go on from each other as one. Several people may have formatted the same letters.
function joined(all: Iterable<Stretch>): Stretch[] {
  const result: Stretch[] = [], lasts = new Map<number | undefined, number>();
  for (const one of all) {
    const key = one.kind === 'formatted' ? one.by : undefined, at = lasts.get(key), last = at === undefined ? undefined : result[at]!;
    const isNext = last?.kind === one.kind && last.by === one.by && equal(last.before, one.before) &&
      (one.kind === 'removed' ? last.at === one.at && last.from! + last.count === one.from : last.at + last.count === one.at);
    if (isNext) result[at!] = { ...last, count: last.count + one.count };
    else lasts.set(key, result.push(one) - 1);
  }
  return result;
}

const isSame = (a: Id | undefined, b: Id | undefined): boolean => a !== undefined && b !== undefined && a[0] === b[0] && a[1] === b[1];

// ---- showing it ----

// Operations that make a document show in its texts what has changed, for one who reads it: what is gone comes back into
// it, and `look` says how the letters of each difference are to look, for instance as the changes that Word tracks.
// It leaves out what it gives nothing for.
export function markUp(
  document: unknown, differences: readonly Difference[], look: (difference: Difference) => Patch<object> | undefined,
): Op[] {
  // In each text: what each person formatted, and then the rest, for letters that come back move the others.
  const layers = new Map<string, { readonly path: Path; readonly isLast: boolean; readonly delta: DeltaItem[]; end: number }>();
  for (const difference of differences) {
    if (!('at' in difference) || !isRichText(get(document, difference.path))) continue;
    const props = look(difference), { path, at, count, kind, by } = difference, isLast = kind !== 'formatted';
    if (!props) continue;
    const key = JSON.stringify([path, isLast || by]);
    let layer = layers.get(key);
    if (!layer) layers.set(key, (layer = { path, isLast, delta: [], end: 0 }));
    if (at > layer.end) layer.delta.push({ retain: at - layer.end });
    if (kind === 'removed') {
      for (const item of toDelta(difference.content as RichText)) {
        layer.delta.push('insert' in item ? { ...item, props: patch(item.props ?? {}, props) } : item);
      }
    } else layer.delta.push({ retain: count, props });
    layer.end = at + (kind === 'removed' ? 0 : count);
  }
  // A text in another one first, while it is still where it was.
  return [...layers.values()]
    .sort((a, b) => b.path.length - a.path.length || Number(a.isLast) - Number(b.isLast))
    .map(({ path, delta }) => ({ path, delta }));
}
