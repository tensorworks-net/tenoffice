// From operations, which say where something is, to those of a change, which say what it is.
import { get, type MoveOp, type Op, type Path } from '../document/op.ts';
import { equal } from '../equal.ts';
import { sliceText, toDelta, type Delta } from '../text/delta.ts';
import { isRichText } from '../text/text.ts';
import type { ChangeOp, Insertion, ObjectId } from './change.ts';
import { TEXT } from './elements.ts';
import type { Grids } from './grids.ts';
import { elementOf, type Order } from './state.ts';

export interface Source {
  document(): unknown;
  identify(path: Path): ObjectId;
  order(object: ObjectId): Order;
  grids(): Grids | undefined;
}

// What one operation comes to. The document stays as it is until all of it is done, so places in it are as they were.
export function* translate(op: Op, source: Source): Generator<ChangeOp> {
  const grids = source.grids();
  if ('set' in op) yield* translateSet(op.path, op.set, source);
  else if ('edit' in op) {
    if (!grids) throw new TypeError(`${op.path.join('/')} cannot be edited without what the application has for it`);
    yield* grids.translate(source.identify(op.path), op);
  } else {
    const object = source.identify(op.path), order = source.order(object);
    if ('delta' in op) yield* translateDelta(object, order, op.delta);
    else if ('move' in op) yield* translateMove(object, order, op);
    else {
      if (op.at < 0 || op.at + op.remove > order.sequence.length) {
        throw new RangeError(`${op.path.join('/')} has no ${op.at}–${op.at + op.remove}`);
      }
      if (op.remove) yield { object, delete: order.sequence.idsAt(op.at, op.remove, elementOf) };
      if (op.insert.length) {
        yield { object, ...order.sequence.gapAt(op.at + op.remove), insert: grids ? op.insert.map(grids.pack) : op.insert };
      }
    }
  }
}

function* translateSet(path: Path, value: unknown, source: Source): Generator<ChangeOp> {
  if (!path.length) throw new TypeError('A document cannot be replaced as a whole');
  const parent = path.slice(0, -1), key = path.at(-1)!, container = get(source.document(), parent);
  if (typeof container !== 'object' || container === null) throw new TypeError(`There is nothing at ${parent.join('/')}`);
  if (equal((container as Record<string, unknown>)[key], value)) return;
  if (typeof key === 'number' && Array.isArray(container)) yield* translate({ path: parent, at: key, remove: 1, insert: [value] }, source);
  else if (typeof key === 'number' && isRichText(container)) {
    // It keeps the look of what was there.
    yield* translate({ path: parent, delta: [{ retain: key }, { delete: 1 }, { ...toDelta(sliceText(container, key, key + 1))[0], insert: value as never }] }, source);
  }
  else yield { object: source.identify(parent), key: String(key), ...(value !== undefined && { set: value }) };
}

type Look = Pick<Extract<ChangeOp, { format: unknown }>, 'props' | 'paragraph'>;
const lookOf = (props: Look['props'], paragraph: Look['paragraph']): Look => ({ ...(props && { props }), ...(paragraph && { paragraph }) });

function* translateDelta(object: ObjectId, { sequence }: Order, delta: Delta): Generator<ChangeOp> {
  let at = 0, write: Insertion[] = [], format: [at: number, count: number][] = [], look: Look | undefined;
  // What comes after one another is one operation, if it is the same.
  const written = function* (): Generator<ChangeOp> {
    if (write.length) yield { object, ...sequence.gapAt(at), write };
    if (look) yield { object, format: sequence.endsOf(format), ...look };
    write = [];
    format = [];
    look = undefined;
  };
  for (const item of delta) {
    if ('insert' in item) {
      if (item.insert === '') continue;
      if (look) yield* written();
      write.push(item);
      continue;
    }
    const count = 'delete' in item ? item.delete : item.retain;
    if (!count) continue;
    const { props, paragraph } = 'delete' in item ? {} : item;
    if (write.length || 'delete' in item || (look && (props || paragraph) && !equal(look, lookOf(props, paragraph)))) yield* written();
    if ('delete' in item) yield { object, delete: sequence.idsAt(at, count) };
    else if (props || paragraph) {
      look ??= lookOf(props, paragraph);
      format.push([at, count]);
    }
    at += count;
  }
  if (at > sequence.length) throw new RangeError('The edit goes past the end of the text');
  yield* written();
}

function* translateMove(object: ObjectId, { sequence, elements }: Order, { path, move, count, to }: MoveOp): Generator<ChangeOp> {
  if (move < 0 || count < 0 || to < 0 || Math.max(move, to) + count > sequence.length) {
    throw new RangeError(`${path.join('/')} has no ${move}–${move + count} to move to ${to}`);
  }
  if (!count || move === to) return;
  const gap = sequence.gapAt(to < move ? to : to + count);
  if (elements === TEXT) for (const { after, last } of sequence.partsOf(move, count)) yield { object, ...gap, bring: [after, last] };
  else yield { object, ...gap, move: sequence.idsAt(move, count, elementOf) };
}
