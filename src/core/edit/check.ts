// Whether a change can be taken in. It may be damaged, made by a program with a fault, or by someone who means harm, and
// must not break the document, nor make it another one here than elsewhere. So the answer may only depend on the change and
// on those it builds on, never on what others did meanwhile, which not everybody has at the same time.
import { entryOf } from '../entries.ts';
import { birthOf, isObjectId, isPlainObject, opLength, type Change, type ChangeOp, type ObjectId, type Version } from './change.ts';
import type { History } from './history.ts';
import { BASE, type Id, type IdRange } from './sequence.ts';
import type { CellsOp, ItemRun, Order } from './state.ts';

export interface Refused {
  readonly change: Change;
  readonly reason: string;
}

// ---- by itself ----

type Test = (value: unknown) => boolean;

const DEEPEST = 1000;                      // tables in tables in tables
const isCount: Test = (value) => Number.isSafeInteger(value) && (value as number) > 0;
const isWhole: Test = (value) => Number.isSafeInteger(value) && (value as number) >= 0;
const isSome = (test: Test): Test => (value) => Array.isArray(value) && value.length > 0 && value.every(test);
const isMaybe = (test: Test): Test => (value) => value === undefined || test(value);
const isString: Test = (value) => typeof value === 'string';
const isId: Test = (value) => Array.isArray(value) && value.length === 2 && value.every(isWhole);
const isIdOrEnd: Test = (value) => value === null || isId(value);
const isRange: Test = (value) => Array.isArray(value) && value.length === 3 && isWhole(value[0]) && isWhole(value[1]) && isCount(value[2]);

function isData(value: unknown, depth = 0): boolean {
  if (typeof value !== 'object' || value === null) return typeof value !== 'function' && typeof value !== 'symbol' && typeof value !== 'bigint';
  if (value instanceof Uint8Array) return true;
  if (depth > DEEPEST) return false;
  if (Array.isArray(value)) return value.every((item) => isData(item, depth + 1));
  return isPlainObject(value) && Object.values(value).every((inner) => isData(inner, depth + 1));
}
const isRecord: Test = (value) => isPlainObject(value) && isData(value);
// ¶ is how state.ts tells properties of paragraphs from those of letters.
const isLook: Test = (value) => isRecord(value) && Object.keys(value as object).every((key) => !key.startsWith('¶') && key !== '__proto__');

// What stands in a text counts as one letter, which a paragraph would not.
const isEmbedType: Test = (value) => typeof value === 'string' && value !== 'paragraph';
const isEmbed: Test = (value) => isRecord(value) && isEmbedType((value as { type?: unknown }).type) && [undefined, true].includes((value as { block?: true }).block);

// Every letter that anyone types comes through here, so nothing is made on the way.
type Shape = Readonly<Record<string, Test>>;
function hasShape(value: unknown, shape: Shape): boolean {
  if (!isPlainObject(value)) return false;
  for (const key in value) if (!Object.hasOwn(shape, key)) return false;
  for (const key in shape) if (!shape[key]!(entryOf(value as Record<string, unknown>, key))) return false;
  return true;
}

const INSERTION: Shape = { insert: (it) => (typeof it === 'string' ? it !== '' : isEmbed(it)), props: isMaybe(isRecord), paragraph: isMaybe(isRecord) };
const GAP = { object: isObjectId, after: isIdOrEnd, before: isIdOrEnd };
const SHAPES: Readonly<Record<string, Shape>> = { // by the property that only they have
  write: { ...GAP, write: isSome((item) => hasShape(item, INSERTION)) },
  insert: { ...GAP, insert: isSome((item) => isData(item)) },
  add: { ...GAP, add: isCount },
  move: { ...GAP, move: isSome(isRange) },
  delete: { object: isObjectId, delete: isSome(isRange) },
  format: { object: isObjectId, format: (value) => isSome(isId)(value) && (value as unknown[]).length === 2, props: isMaybe(isLook), paragraph: isMaybe(isLook) },
  cells: { object: isObjectId, cells: isSome((value) => Array.isArray(value) && value.length === 3 && isId(value[0]) && isId(value[1]) && isRecord(value[2])) },
  key: { object: isObjectId, key: isString, set: (value) => isData(value) },
  undo: { undo: isCount, off: (value) => typeof value === 'boolean' },
};
function isOp(op: unknown): boolean {
  if (!isPlainObject(op)) return false;
  for (const own in SHAPES) if (Object.hasOwn(op, own)) return hasShape(op, SHAPES[own]!);
  return false;
}

// What is wrong with it, whatever it is about.
export function malformed(change: unknown): string | undefined {
  if (!isPlainObject(change)) return 'This is no change';
  const { client, seq, start, time, after, ops } = change as Partial<Change>;
  if (![client, seq, start, time].every(isCount)) return 'It does not say whose it is, or which';
  if (!isPlainObject(after) || !isVersion(after, client!)) return 'It does not say what it builds on';
  if (!Array.isArray(ops)) return 'There is nothing in it';
  const wrong = ops.findIndex((op) => !isOp(op));
  return wrong < 0 ? undefined : `Operation ${wrong + 1} is damaged`;
}

function isVersion(after: Version, own: number): boolean {
  for (const client in after) if (!isCount(Number(client)) || Number(client) === own || !isCount(after[Number(client)])) return false;
  return true;
}

export const malformedOp = (op: ChangeOp): boolean => !isOp(op);

// ---- where it goes ----

// What something in the document is. That stays the same as long as there is a name for it.
export type Kind = 'object' | 'text' | 'list' | 'rows' | 'grid' | 'value' | 'nothing';

export interface Past {
  history(): History;
  kindOf(object: ObjectId): Kind | undefined;                          // undefined if nobody has ever brought it in
  isInText(object: ObjectId): boolean;                                 // it stands there among the letters
  order(object: ObjectId): Order;
  misfitCells(op: CellsOp): string | undefined;
}

const GOES_INTO: readonly (readonly [own: string, kinds: readonly Kind[]])[] = [
  ['write', ['text']], ['insert', ['list', 'nothing']], ['add', ['rows']], ['move', ['list']], ['delete', ['text', 'list', 'rows']],
  ['format', ['text', 'rows']], ['cells', ['grid']], ['key', ['object', 'text']],
];

// Whether a change that is not malformed says what its maker could say, knowing what they did. Everything it builds on is
// there. What refers to something that it brings in itself cannot be told before that is there: `misfitOp` can then.
export function misfit(change: Change, past: Past): string | undefined {
  const { client, seq, start, time, after } = change, history = past.history(), end = history.endOf(client, seq - 1);
  if (start !== end + 1) return `It counts from ${start}, but whoever made it was at ${end}`;
  let latest = history.of(client, seq - 1)?.change.time ?? 0;
  for (const other in after) latest = Math.max(latest, history.of(Number(other), after[other]!)?.change.time ?? 0);
  if (time !== latest + 1) return `Its time is ${time}, but whoever made it was at ${latest}`;
  let counter = start;
  for (const op of change.ops) {
    const reason = misfitOp(op, counter, change, past, true);
    if (reason) return reason;
    counter += opLength(op);
  }
  return undefined;
}

// `first`: the counter of the operation. `isAhead`: the ones before it in the same change have not been done yet.
export function misfitOp(op: ChangeOp, first: number, change: Change, past: Past, isAhead = false): string | undefined {
  if ('undo' in op) return op.undo < change.seq ? undefined : 'It undoes what has not been done';
  const history = past.history(), { client, start } = change;
  const knows = ([other, counter]: Id): boolean =>
    other === BASE || counter <= (other === client ? first - 1 : history.endOf(other, history.knownBy(change, other)));
  const isYetToCome = ([other, counter]: Id): boolean => isAhead && other === client && counter >= start;

  const birth = birthOf(op.object);
  if (birth && !knows(birth)) return `Whoever made it could not know of ${op.object}`;
  if (birth && isYetToCome(birth)) return undefined;
  const kind = past.kindOf(op.object);
  if (kind === 'nothing' && isAhead && change.ops[0] !== op) return undefined;
  if (!kind || !GOES_INTO.find(([own]) => own in op)![1].includes(kind)) return `${op.object || 'The document'} is ${kind ? `of another kind (${kind})` : 'not there'}`;

  if ('key' in op) return misfitKey(op, kind, past);
  if ('cells' in op) {
    if (op.cells.some(([row, column]) => !knows(row) || !knows(column))) return 'It is about cells that whoever made it could not know of';
    return isAhead && op.cells.some(([row, column]) => isYetToCome(row) || isYetToCome(column)) ? undefined : past.misfitCells(op);
  }
  const { sequence, elements } = past.order(op.object);
  if ('format' in op) {
    const [from, to] = op.format;
    if (!knows(from) || !knows(to)) return 'It formats what whoever made it could not know of';
    if (isYetToCome(from) || isYetToCome(to)) return undefined;
    return sequence.has([...from, 1]) && sequence.has([...to, 1]) && sequence.orderOf(from) <= sequence.orderOf(to) ? undefined : 'It formats what is not there';
  }
  if ('delete' in op || 'move' in op) {
    const isElement = (run: ItemRun): boolean => !run.state?.element; // and not only a place where one has been moved to
    for (const range of 'delete' in op ? op.delete : op.move) {
      const [other, counter, length] = range, last: Id = [other, counter + length - 1];
      if (!knows(last)) return 'It is about what whoever made it could not know of';
      if (!isYetToCome(last) && !sequence.has(range, isElement as never)) return 'It is about what is not there';
    }
  }
  if ('delete' in op) return undefined;
  if ('add' in op && op.add > elements.limit!) return 'There is no room for so much';
  const { after, before } = op;
  if ((after && !knows(after)) || (before && !knows(before))) return 'It goes to where whoever made it could not know of';
  if ((after && isYetToCome(after)) || (before && isYetToCome(before))) return undefined;
  return (!after || sequence.has([...after, 1] as IdRange)) && sequence.areNeighbors(after, before, knows) ? undefined : 'It goes between two that were no neighbors';
}

// A text is known by its `blocks`, and what stands in one by its `type`. They are never given or taken by themselves.
function misfitKey({ object, key, set }: Extract<ChangeOp, { key: string }>, kind: Kind, past: Past): string | undefined {
  const isWrong = key === 'blocks' ? kind === 'text' || Array.isArray(set) : (key === 'type' || key === 'block') && past.isInText(object) && (key === 'block' || !isEmbedType(set));
  return isWrong ? `The ${key} of ${object} cannot be another one` : undefined;
}
