// Documents are plain immutable data, and these are the only ways to change one. An operation names a place by its path
// from the document down: property names, positions in lists, and offsets in rich text for the objects that stand in it.
//
//   { path: ['slides', 2, 'hidden'], set: true }                              a property; undefined takes it away
//   { path: ['slides'], at: 3, remove: 0, insert: [slide] }                   a list
//   { path: ['slides'], move: 3, count: 1, to: 0 }                            its order: `to` counts without what is moved
//   { path: ['body'], delta: [{ retain: 5 }, { insert: 'x' }] }               rich text
//   { path: ['sheets', 0, 'grid'], edit: … }                                  a value with edits of its own
//
// What is moved stays what it is, whatever others are doing to it at the time. Taken out and put in again, it would be
// something new, so that is only for moves from one list to another.
//
// Applying one gives a new document that shares everything it did not touch with the old one, so what was laid out or
// drawn for a part can be kept for as long as that part is the same object.
import { applyDelta, mapOffset, type Delta } from '../text/delta.ts';
import { embedAt, isRichText, replaceEmbed, type Embed } from '../text/text.ts';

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
}

const isEditable = (value: unknown): value is Editable => typeof (value as Editable | null)?.edited === 'function';

export function get(value: unknown, path: Path): unknown {
  for (const key of path) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = isRichText(value) && typeof key === 'number' ? embedAt(value, key) : (value as Record<string | number, unknown>)[key];
  }
  return value;
}

// The value with what is at the path replaced by what `change` makes of it.
export function update(value: unknown, path: Path, change: (value: unknown) => unknown, depth = 0): unknown {
  if (depth === path.length) return change(value);
  const key = path[depth]!;
  if (typeof value !== 'object' || value === null) throw new TypeError(`There is nothing at ${path.slice(0, depth).join('/')}`);
  if (isRichText(value) && typeof key === 'number') {
    const embed = embedAt(value, key);
    const changed = update(embed, path, change, depth + 1);
    return changed === embed ? value : replaceEmbed(value, key, changed as Embed);
  }
  if (Array.isArray(value)) {
    if (typeof key !== 'number' || key < 0 || key >= value.length) throw new RangeError(`There is no ${path.slice(0, depth + 1).join('/')}`);
    const changed = update(value[key], path, change, depth + 1);
    return changed === value[key] ? value : value.with(key, changed);
  }
  const old = (value as Record<string, unknown>)[key];
  const changed = update(old, path, change, depth + 1);
  if (changed === old) return value;
  if (changed !== undefined) return { ...value, [key]: changed };
  const { [key]: _, ...rest } = value as Record<string, unknown>;
  return rest;
}

export function apply<T>(document: T, op: Op): T {
  return update(document, op.path, (value) => {
    if ('set' in op) return op.set;
    if ('delta' in op) {
      if (!isRichText(value)) throw new TypeError(`${op.path.join('/')} is not rich text`);
      return applyDelta(value, op.delta);
    }
    if ('edit' in op) {
      if (!isEditable(value)) throw new TypeError(`${op.path.join('/')} has no edits of its own`);
      return value.edited(op.edit);
    }
    const list = (value ?? []) as readonly unknown[];
    if ('move' in op) {
      const { move, count, to } = op;
      if (move < 0 || count < 0 || to < 0 || Math.max(move, to) + count > list.length) throw new RangeError(`${op.path.join('/')} has no ${move}–${move + count} to move to ${to}`);
      return move === to || !count ? value : list.toSpliced(move, count).toSpliced(to, 0, ...list.slice(move, move + count));
    }
    if (op.at < 0 || op.at + op.remove > list.length) throw new RangeError(`${op.path.join('/')} has no ${op.at}–${op.at + op.remove}`);
    return list.toSpliced(op.at, op.remove, ...op.insert);
  }) as T;
}

export const applyAll = <T>(document: T, ops: readonly Op[]): T => ops.reduce(apply, document);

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
    const { move, count, to } = op;
    const others = key < move ? key : key - count; // its place among those that stay
    const moved = key >= move && key < move + count ? key - move + to : others < to ? others : others + count;
    return moved === key ? path : path.with(depth, moved);
  }
  if (key < op.at) return path;
  return key < op.at + op.remove ? undefined : path.with(depth, key - op.remove + op.insert.length);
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
