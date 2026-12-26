// Documents are plain immutable data, and these are the only ways to change one. An operation names a place by its path
// from the document down: property names, positions in lists, and offsets in rich text for the objects that stand in it.
//
//   { path: ['slides', 2, 'hidden'], set: true }                              a property; undefined takes it away
//   { path: ['slides'], at: 3, remove: 0, insert: [slide] }                   a list
//   { path: ['slides'], move: 3, count: 1, to: 0 }                            its order: `to` counts without what is moved
//   { path: ['body'], delta: [{ retain: 5 }, { insert: 'x' }] }               rich text
//   { path: ['body'], move: 120, count: 40, to: 0 }                           a stretch of it, such as a paragraph with its mark
//   { path: ['sheets', 0, 'grid'], edit: … }                                  a value with edits of its own
//
// What is moved stays what it is, whatever others are doing to it at the time. Taken out and put in again, it would be
// something new, so that is only for moves from one list to another.
//
// Applying one gives a new document that shares everything it did not touch with the old one, so what was laid out or
// drawn for a part can be kept for as long as that part is the same object.
import { spliced } from '../lists.ts';
import { applyDelta, mapOffset, moving, type Delta } from '../text/delta.ts';
import { changeEmbeds, embedAt, isRichText, textLength, type Embed } from '../text/text.ts';

export type Path = readonly (string | number)[];

export interface SetOp { readonly path: Path; readonly set: unknown }
export interface ListOp { readonly path: Path; readonly at: number; readonly remove: number; readonly insert: readonly unknown[] }
export interface MoveOp { readonly path: Path; readonly move: number; readonly count: number; readonly to: number }
export interface TextOp { readonly path: Path; readonly delta: Delta }
export interface EditOp { readonly path: Path; readonly edit: unknown }
export type Op = SetOp | ListOp | MoveOp | TextOp | EditOp;

// A value with an edit language of its own, such as the grid of a sheet. It is immutable, like everything else.
export interface Editable<E = unknown> {
  edited(edit: E): Editable<E>;
  inverse?(edit: E): E | undefined;        // the edit that takes this one back, if there is one. Else all of it is put back
}

const isEditable = (value: unknown): value is Editable => typeof (value as Editable | null)?.edited === 'function';

export function get(value: unknown, path: Path): unknown {
  for (const key of path) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = isRichText(value) && typeof key === 'number' ? embedAt(value, key) : inside(value, key);
  }
  return value;
}

// Something may be called 'constructor', which every object has. What a class has beyond that is there to be read.
const inside = (value: object, key: string | number): unknown =>
  (key in Object.prototype && !Object.hasOwn(value, key) ? undefined : (value as Record<string | number, unknown>)[key]);

// The value with what is at the path replaced by what `change` makes of it.
export const update = (value: unknown, path: Path, change: (value: unknown) => unknown, depth = 0): unknown =>
  (depth === path.length ? change(value) : updateChild(value, path, depth, (child) => update(child, path, change, depth + 1)));

function updateChild(value: unknown, path: Path, depth: number, change: (child: unknown) => unknown): unknown {
  const key = path[depth]!;
  if (typeof value !== 'object' || value === null) throw new TypeError(`There is nothing at ${path.slice(0, depth).join('/')}`);
  if (isRichText(value) && typeof key === 'number') {
    return changeEmbeds(value, [[key, change as (embed: Embed) => Embed]]);
  }
  if (Array.isArray(value)) {
    if (typeof key !== 'number' || key < 0 || key >= value.length) throw new RangeError(`There is no ${path.slice(0, depth + 1).join('/')}`);
    const changed = change(value[key]);
    return changed === value[key] ? value : value.with(key, changed);
  }
  const old = inside(value, key), changed = change(old);
  if (changed === old) return value;
  if (changed !== undefined) return { ...value, [key]: changed };
  const { [key]: _, ...rest } = value as Record<string, unknown>;
  return rest;
}

export const apply = <T>(document: T, op: Op): T => update(document, op.path, (value) => perform(value, op)) as T;

// What an operation makes of the value it is about.
function perform(value: unknown, op: Op): unknown {
  if ('set' in op) return op.set;
  if ('delta' in op) {
    if (!isRichText(value)) throw new TypeError(`${op.path.join('/')} is not rich text`);
    return applyDelta(value, op.delta);
  }
  if ('edit' in op) {
    if (!isEditable(value)) throw new TypeError(`${op.path.join('/')} has no edits of its own`);
    return value.edited(op.edit);
  }
  const list = (value ?? []) as readonly unknown[], isText = 'move' in op && isRichText(value);
  if (!Array.isArray(list) && !isText) throw new TypeError(`${op.path.join('/')} is no list`);
  if ('move' in op) {
    const { move, count, to } = op, length = isText ? textLength(value) : list.length;
    if (move < 0 || count < 0 || to < 0 || Math.max(move, to) + count > length) throw new RangeError(`${op.path.join('/')} has no ${move}–${move + count} to move to ${to}`);
    if (move === to || !count) return value;
    return isText ? applyDelta(value, moving(value, move, count, to)) : spliced(list.toSpliced(move, count), to, 0, list.slice(move, move + count));
  }
  if (op.at < 0 || op.at + op.remove > list.length) throw new RangeError(`${op.path.join('/')} has no ${op.at}–${op.at + op.remove}`);
  return op.remove || op.insert.length ? spliced(list, op.at, op.remove, op.insert) : value; // which may be no list yet
}

// The same without moves of text, for who has to know which letters come and which go.
export function inLetters(document: unknown, ops: readonly Op[]): readonly Op[] {
  if (!ops.some((op) => 'move' in op)) return ops;
  return ops.map((op) => {
    const text = 'move' in op ? get(document, op.path) : undefined;
    document = apply(document, op);
    return 'move' in op && isRichText(text) ? { path: op.path, delta: moving(text, op.move, op.count, op.to) } : op;
  });
}

// One after the other. Those in a row that are about the same part, such as a table, go into it together, so that what is
// around it is made anew only once. `before` is shown what each operation finds at its path.
export const applyAll = <T>(document: T, ops: readonly Op[], before?: (value: unknown, op: Op) => void): T => performAll(document, ops, 0, before) as T;

function performAll(value: unknown, ops: readonly Op[], depth: number, before: ((value: unknown, op: Op) => void) | undefined): unknown {
  let own: unknown[] | undefined; // the value, if it is a list that was copied here: further items can go right into it
  // Those from here on that are about the same part.
  const together = (first: number): readonly Op[] => {
    let end = first + 1;
    while (end < ops.length && ops[end]!.path.length > depth && ops[end]!.path[depth] === ops[first]!.path[depth]) end++;
    return ops.slice(first, end);
  };
  for (let i = 0; i < ops.length; ) {
    const op = ops[i]!, { path } = op;
    if (path.length === depth) {
      i++;
      before?.(value, op);
      value = perform(value, op);
      own = undefined;
      continue;
    }
    if (isRichText(value) && typeof path[depth] === 'number') {
      const changes = function* (): Generator<readonly [number, (embed: Embed) => Embed]> {
        for (; typeof ops[i]?.path[depth] === 'number'; ) {
          const run = together(i);
          i += run.length;
          yield [run[0]!.path[depth] as number, (embed) => performAll(embed, run, depth + 1, before) as Embed];
        }
      };
      value = changeEmbeds(value, changes());
      continue;
    }
    const run = together(i), key = path[depth]!, change = (child: unknown): unknown => performAll(child, run, depth + 1, before);
    i += run.length;
    if (own && typeof key === 'number' && key >= 0 && key < own.length) {
      own[key] = change(own[key]);
      continue;
    }
    const changed = updateChild(value, path, depth, change);
    if (Array.isArray(changed) && changed !== value) own = changed;
    value = changed;
  }
  return value;
}

// Where what was at a path is after an operation, or undefined if it is gone.
export function mapPath(path: Path, op: Op): Path | undefined {
  const depth = op.path.length;
  if (path.length <= depth || op.path.some((key, i) => key !== path[i])) return path;
  if ('set' in op) return op.set === undefined ? undefined : path;
  const key = path[depth];
  if (typeof key !== 'number' || 'edit' in op) return path;
  if ('delta' in op) {
    const moved = mapOffset(op.delta, key, 1, true);
    return moved === undefined ? undefined : moved === key ? path : path.with(depth, moved);
  }
  if ('move' in op) {
    const moved = afterMove(key, op);
    return moved === key ? path : path.with(depth, moved);
  }
  if (key < op.at) return path;
  return key < op.at + op.remove ? undefined : path.with(depth, key - op.remove + op.insert.length);
}

function afterMove(index: number, { move, count, to }: MoveOp): number {
  if (index >= move && index < move + count) return index - move + to;
  const others = index < move ? index : index - count; // its place among those that stay
  return others < to ? others : others + count;
}

// A place in rich text: where the text is, and how far into it.
export interface TextPosition {
  readonly path: Path;
  readonly offset: number;
}

export function mapPosition(position: TextPosition, op: Op, side: -1 | 1 = 1): TextPosition | undefined {
  if ('delta' in op && samePath(op.path, position.path)) {
    const offset = mapOffset(op.delta, position.offset, side)!;
    return offset === position.offset ? position : { path: position.path, offset };
  }
  if ('move' in op && samePath(op.path, position.path)) {
    // Beside the letter that it is beside, before or behind it.
    const { offset } = position, now = side < 0 ? offset && afterMove(offset - 1, op) + 1 : afterMove(offset, op);
    return now === offset ? position : { path: position.path, offset: now };
  }
  const path = mapPath(position.path, op);
  return path && (path === position.path ? position : { path, offset: position.offset });
}

export const samePath = (a: Path, b: Path): boolean => a.length === b.length && a.every((key, i) => key === b[i]);

// What a command comes to: the operations that do it, and what is selected afterwards. Without operations there was
// nothing to do, or only the selection moves. Commands are functions `(document, selection, ...options) => Edit`.
export interface Edit<S> {
  readonly ops: readonly Op[];
  readonly selection: S;
  readonly untracked?: true;               // it says the same in another form, which is no change to be recorded as one
}

// One command after another as a single one, each working on what the ones before leave.
export function chain<D, S>(document: D, selection: S, ...steps: readonly ((document: D, selection: S) => Edit<S>)[]): Edit<S> {
  let ops: readonly Op[] = [], last: readonly Op[] = [];
  for (const step of steps) {
    document = applyAll(document, last);
    ({ ops: last, selection } = step(document, selection));
    ops = ops.length ? [...ops, ...last] : last;
  }
  return { ops, selection };
}
