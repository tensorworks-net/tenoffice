// Whether a change can be taken in. It may be damaged, made by a program with a fault, or by someone who means harm, and
// must not break the document, nor make it another one here than elsewhere. So the answer may only depend on the change and
// on those it builds on, never on what others did meanwhile, which not everybody has at the same time.
import { entryOf } from '../entries.ts';
import { isRichText, type Block, type Embed, type Inline, type Paragraph } from '../text/text.ts';
import { birthOf, isObjectId, isPlainObject, opLength, type CarryOp, type Change, type ChangeOp, type ObjectId, type Version } from './change.ts';
import type { History } from './history.ts';
import { BASE, type Id, type IdRange } from './sequence.ts';
import type { CellsOp, ItemRun, Order } from './state.ts';
import { areLetters, writingOf } from './typing.ts';

type UndoOp = Extract<ChangeOp, { undo: unknown }>;

export interface Refused {
  readonly change: Change;
  readonly reason: string;
}

// ---- by itself ----

type Test = (value: unknown) => boolean;

// How deep things may be in each other: some 70 tables. Without an end to it, it would depend on the machine who can still
// walk through a document.
const DEEPEST = 500;
const isCount: Test = (value) => Number.isSafeInteger(value) && (value as number) > 0;
const isWhole: Test = (value) => Number.isSafeInteger(value) && (value as number) >= 0;
const isSome = (test: Test): Test => (value) => Array.isArray(value) && value.length > 0 && isEach(value, test);
// Unlike `every`, this looks into holes.
function isEach(values: readonly unknown[], test: Test): boolean {
  for (let i = 0; i < values.length; i++) if (!test(values[i])) return false;
  return true;
}
const isMaybe = (test: Test): Test => (value) => value === undefined || test(value);
const isString: Test = (value) => typeof value === 'string';
export const isId: Test = (value) => Array.isArray(value) && value.length === 2 && isWhole(value[0]) && isWhole(value[1]);
const isIdOrEnd: Test = (value) => value === null || isId(value);
const isRange: Test = (value) => Array.isArray(value) && value.length === 3 && isWhole(value[0]) && isWhole(value[1]) && isCount(value[2]);

// What is the same after it has gone through JSON, but for bytes. A property that is undefined is one that is not there;
// in a list it would become null, and so would NaN.
function isData(value: unknown, depth = 0): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object') return value === undefined || typeof value === 'string' || typeof value === 'boolean';
  if (value === null || value instanceof Uint8Array) return true;
  if (depth > DEEPEST) return false;
  if (Array.isArray(value)) return isEach(value, (item) => item !== undefined && isData(item, depth + 1));
  return isPlainObject(value) && Object.values(value).every((inner) => isData(inner, depth + 1)) && (!isRichText(value) || isText(value));
}

// What has `blocks` is text to everybody, who will count its letters, cut it and join it.
function isText({ blocks }: { readonly blocks: readonly unknown[] }): boolean {
  return blocks.every((block, i) => {
    if (!isPlainObject(block)) return false;
    const { type, props, mark, content, open } = block as Partial<Paragraph>;
    if (type !== 'paragraph') return isEmbed(block) && (block as Partial<Embed>).block === true;
    return isPlainObject(props) && (mark === undefined || isPlainObject(mark)) && Array.isArray(content) && content.every(isInline) &&
      (open === undefined || (open === true && (blocks[i + 1] as Partial<Block> | undefined)?.type !== 'paragraph'));
  });
}

function isInline(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const { text, embed, props } = value as Partial<Inline>;
  if (!isPlainObject(props)) return false;
  if (text === undefined) return isEmbed(embed) && embed!.block === undefined;
  return typeof text === 'string' && !text.includes('\n') && embed === undefined;
}
const isRecord: Test = (value) => isPlainObject(value) && isData(value);
// ¶ is how state.ts tells properties of paragraphs from those of letters.
const isLook: Test = (value) => isRecord(value) && Object.keys(value as object).every((key) => !key.startsWith('¶') && key !== '__proto__');

// What stands in a text counts as one letter, which a paragraph would not.
const isEmbedType: Test = (value) => typeof value === 'string' && value !== 'paragraph';
function isEmbed(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const { type, block } = value as Partial<Record<string, unknown>>;
  return isEmbedType(type) && (block === undefined || block === true);
}

// The properties that something has, or may have if the test takes undefined, and no others. Every letter that anyone
// types comes through here, so nothing is made on the way.
type Shape = readonly (readonly [key: string, test: Test])[];
function hasShape(value: unknown, shape: Shape): boolean {
  if (!isPlainObject(value)) return false;
  let count = 0;
  for (const _ in value) count++;
  for (const [key, test] of shape) {
    if (!test(entryOf(value as Record<string, unknown>, key))) return false;
    if (Object.hasOwn(value, key)) count--;
  }
  return count === 0;
}

const INSERTION: Shape = [
  ['insert', (value) => (typeof value === 'string' ? value !== '' : isEmbed(value))], ['props', isMaybe(isRecord)],
  ['paragraph', isMaybe(isRecord)],
];
const isPairs: Test = (value) => isSome(isId)(value) && (value as readonly unknown[]).length % 2 === 0;
const isChangeRange: Test = (value) => Array.isArray(value) && value.length === 3 && [value[0], value[1], value[2]].every(isCount);
const isCellChange: Test = (value) => Array.isArray(value) && value.length === 3 && isId(value[0]) && isId(value[1]) && isRecord(value[2]);
const isCarried: Test = (value) => Array.isArray(value) && value.length === 4 && isEach(value, isRange) && value[0][2] === value[2][2] && value[1][2] === value[3][2];
const isName: Test = (value) => isObjectId(value) && (value.length < DEEPEST || value.split(/[/#]/).length < DEEPEST);
const OBJECT = ['object', isName] as const, GAP = [OBJECT, ['after', isIdOrEnd], ['before', isIdOrEnd]] as const;
// What an operation has besides, by the property that only this kind has.
const SHAPES: readonly (readonly [own: string, test: Test, others: Shape])[] = [
  ['write', isSome((item) => hasShape(item, INSERTION)), GAP],
  ['insert', isSome((item) => item !== undefined && isData(item)), GAP],
  ['add', isCount, GAP],
  ['move', isSome(isRange), GAP],
  ['bring', (value) => Array.isArray(value) && value.length === 2 && isIdOrEnd(value[0]) && isId(value[1]), GAP],
  ['delete', isSome(isRange), [OBJECT]],
  ['format', isPairs, [OBJECT, ['props', isMaybe(isLook)], ['paragraph', isMaybe(isLook)]]],
  ['cells', isSome(isCellChange), [OBJECT]],
  ['carry', isSome(isCarried), [OBJECT, ['goes', (value) => value === undefined || value === 'something' || value === 'nothing']]],
  ['key', isString, [OBJECT, ['set', (value) => isData(value)]]],
  ['undo', isSome(isChangeRange), [['off', (value) => typeof value === 'boolean']]],
];
const OPERATIONS = SHAPES.map(([own, test, others]) => ({ own, shape: [[own, test], ...others] satisfies Shape }));
function isOp(op: unknown): boolean {
  if (!isPlainObject(op)) return false;
  for (const { own, shape } of OPERATIONS) if (Object.hasOwn(op, own)) return hasShape(op, shape);
  return false;
}

// What is wrong with it, whatever it is about.
export function malformed(change: unknown): string | undefined {
  if (!isPlainObject(change)) return 'This is no change';
  const { client, seq, after, ops, typed, heard } = change as Partial<Change>;
  if (!isCount(client) || !isCount(seq)) return 'It does not say whose it is, or which';
  if (!isPlainObject(after) || !isVersion(after, client!)) return 'It does not say what it builds on';
  if (!Array.isArray(ops)) return 'There is nothing in it';
  const wrong = ops.findIndex((op) => !isOp(op));
  if (wrong >= 0) return `Operation ${wrong + 1} is damaged`;
  if (typed !== undefined && !(isString(typed) && areLetters(typed) && writingOf(ops))) return 'Nobody can have typed that after it';
  return heard === undefined || (typed && isHeard(heard, typed.length, change as Change)) ? undefined : 'It does not say what its letters build on';
}

// News come in the order of the letters, and there is always something new about them.
function isHeard(heard: unknown, letters: number, { client: own, after }: Change): boolean {
  const counts = new Map<number, number>();
  let last: readonly [letter: number, client: number] = [0, 0];
  return isSome((news) => {
    if (!Array.isArray(news) || news.length !== 3 || !isWhole(news[0]) || !isCount(news[1]) || !isCount(news[2])) return false;
    const [letter, client, count] = news as [number, number, number], isNews = count > (counts.get(client) ?? after[client] ?? 0);
    if (letter >= letters || client === own || !isNews || letter < last[0] || (letter === last[0] && client <= last[1])) return false;
    counts.set(client, count);
    last = [letter, client];
    return true;
  })(heard);
}

// What someone says they know is always more than they have said before. Within a stretch that has been seen to; this is
// about what its maker said before that part of it which begins with a letter (0 is the change itself).
export function forgets({ client, after, heard = [] }: Change, from: number, history: History): string | undefined {
  const looked = new Set<number>(), old = (other: number, count: number): boolean =>
    !looked.has(other) && (looked.add(other), count <= history.toldBy(client, other));
  const isOld = (!from && Object.entries(after).some(([other, count]) => old(Number(other), count))) ||
    heard.some(([letter, other, count]) => letter >= from - 1 && old(other, count));
  return isOld ? 'Whoever made it said before that they know as much' : undefined;
}

function isVersion(after: Version, own: number): boolean {
  for (const client in after) if (!isCount(Number(client)) || Number(client) === own || !isCount(after[Number(client)])) return false;
  return true;
}

export const malformedOp = (op: ChangeOp): boolean => !isOp(op);

// ---- where it goes ----

// What something in the document is. That stays the same as long as there is a name for it.
export type Kind = 'object' | 'text' | 'list' | 'rows' | 'grid' | 'value' | 'nothing';

// The names of the properties that lead to something from the document down, with '*' for an element of a list or text.
export type Place = readonly string[];

export interface Past {
  history(): History;
  kindOf(object: ObjectId): Kind | undefined;                          // undefined if nobody has ever brought it in
  isInText(object: ObjectId): boolean;                                 // it stands there among the letters
  order(object: ObjectId): Order;
  misfitCells(op: CellsOp | CarryOp): string | undefined;
  placeOf(object: ObjectId): Place;
  fits(place: Place, value: unknown): boolean;                         // what the application says to it
  mayUndo(who: number, whose: number): boolean;                        // and to that
}

const GOES_INTO: readonly (readonly [own: string, kinds: readonly Kind[]])[] = [
  ['write', ['text']], ['insert', ['list', 'nothing']], ['add', ['rows']], ['move', ['list']], ['bring', ['text']], ['delete', ['text', 'list', 'rows']],
  ['format', ['text', 'rows']], ['cells', ['grid']], ['carry', ['grid']], ['key', ['object', 'text']],
];

// Whether a change that is not malformed says what its maker could say, knowing what they did. Everything it builds on is
// there. What refers to something that it brings in itself cannot be told before that is there: `misfitOp` can then.
export function misfit(change: Change, past: Past): string | undefined {
  const first = past.history().endOf(change.client, change.seq - 1) + 1, pending = { ops: change.ops, starts: [] as number[], lists: new Set<ObjectId>() };
  let counter = first;
  for (const op of change.ops) {
    const reason = misfitOp(op, counter, change, past, { first, ...pending });
    if (reason) return reason;
    pending.starts.push(counter);
    if ('insert' in op) pending.lists.add(op.object);
    counter += opLength(op);
  }
  return undefined;
}

// The operations of a change that come before one of them, if they have not been done yet. There may be many thousands, and
// each that follows is asked about.
interface Pending {
  readonly first: number;                  // the counter of the first
  readonly ops: readonly ChangeOp[];
  readonly starts: readonly number[];      // of each. Those that follow the last one here are not meant
  readonly lists: ReadonlySet<ObjectId>;   // that something is inserted into
}

export const BACKWARD = 'It formats from the end to the beginning';

// `first`: the counter of the operation.
export function misfitOp(op: ChangeOp, first: number, change: Change, past: Past, pending?: Pending): string | undefined {
  if ('undo' in op) return misfitUndo(op, change, past);
  const history = past.history(), { client } = change, ahead = pending?.first ?? first;
  const knows = ([other, counter]: Id): boolean =>
    other === BASE || counter <= (other === client ? first - 1 : history.endOf(other, history.knownBy(change, other)));
  const isYetToCome = ([other, counter]: Id): boolean => other === client && counter >= ahead;

  const birth = birthOf(op.object);
  if (birth && !knows(birth)) return `Whoever made it could not know of ${op.object}`;
  if (birth && isYetToCome(birth)) return undefined;
  let kind = past.kindOf(op.object);
  if (kind === 'nothing' && pending?.lists.has(op.object)) kind = 'list';
  if (!kind || !GOES_INTO.find(([own]) => Object.hasOwn(op, own))![1].includes(kind)) {
    return !kind || kind === 'nothing' ? `${op.object} is not there` : `${op.object || 'The document'} is of another kind (${kind})`;
  }

  const strange = misfitValue(op, kind, past);
  if (strange) return strange;
  if ('key' in op) return misfitKey(op, kind, past);
  if ('cells' in op) {
    if (op.cells.some(([row, column]) => !knows(row) || !knows(column))) return 'It is about cells that whoever made it could not know of';
    return op.cells.some(([row, column]) => isYetToCome(row) || isYetToCome(column)) ? undefined : past.misfitCells(op);
  }
  if ('carry' in op) {
    const lasts = op.carry.flatMap((ranges) => ranges.map(([other, counter, length]): Id => [other, counter + length - 1]));
    if (!lasts.every(knows)) return 'It is about cells that whoever made it could not know of';
    return lasts.some(isYetToCome) ? undefined : past.misfitCells(op);
  }
  const { sequence, elements } = past.order(op.object);
  // Some of a range, or all, may be what the change brings in itself.
  const isThere = ([other, counter, length]: IdRange, isFit?: (run: ItemRun) => boolean): boolean => {
    const old = other === client ? Math.min(Math.max(ahead - counter, 0), length) : length;
    return (!old || sequence.has([other, counter, old], isFit as never)) &&
      (old === length || (pending !== undefined && bringIn(pending, op.object, counter + old, length - old, !isFit)));
  };
  if ('format' in op) {
    if (!op.format.every(knows)) return 'It formats what whoever made it could not know of';
    if (!op.format.every((id) => isThere([...id, 1]))) return 'It formats what is not there';
    return op.format.some(isYetToCome) || sequence.arePairs(op.format) ? undefined : BACKWARD;
  }
  if ('bring' in op) {
    const ends = op.bring.filter((id) => id !== null);
    if (!ends.every(knows)) return 'It moves what whoever made it could not know of';
    if (!ends.every((id) => isThere([...id, 1]))) return 'It moves what is not there';
    if (!ends.some(isYetToCome) && ends.length > 1 && !sequence.arePairs([ends[0]!, ends[1]!])) return 'It moves from the end to the beginning';
  }
  if ('delete' in op || 'move' in op) {
    const isElement = ({ state }: ItemRun): boolean => !state?.element && !state?.isPlace; // and not only where something has been moved to
    for (const range of 'delete' in op ? op.delete : op.move) {
      const [other, counter, length] = range;
      if (!knows([other, counter + length - 1])) return 'It is about what whoever made it could not know of';
      if (!isThere(range, isElement)) return 'It is about what is not there';
    }
  }
  if ('delete' in op) return undefined;
  if ('add' in op && op.add > elements.limit!) return 'There is no room for so much';
  const { after, before } = op;
  if ((after && !knows(after)) || (before && !knows(before))) return 'It goes to where whoever made it could not know of';
  return [after, before].every((id) => !id || isThere([...id, 1])) ? undefined : 'It goes to something that is not there';
}

// Whether the operations bring these elements into a sequence. Places that something is moved to are none, but one can go
// beside them.
function bringIn({ ops, starts }: Pending, object: ObjectId, from: number, length: number, withPlaces: boolean): boolean {
  let low = 0, high = starts.length;       // the first that begins after them
  while (low < high) {
    const middle = (low + high) >> 1;
    if (starts[middle]! <= from) low = middle + 1;
    else high = middle;
  }
  for (let i = low - 1, at = from; i >= 0 && i < starts.length && at < from + length; i++) {
    const op = ops[i]!, end = starts[i]! + opLength(op);
    if (end <= at) continue;
    if (!('after' in op) || op.object !== object || (!withPlaces && ('move' in op || 'bring' in op))) return false;
    at = end;
    if (at >= from + length) return true;
  }
  return false;
}

// Whoever undoes an undoing undoes that too, and so on. That has an end, or a change could be on its way for ever.
const MOST_UNDOINGS = 500;

function misfitUndo(op: UndoOp, change: Change, past: Past): string | undefined {
  const history = past.history();
  for (const [client, seq, count] of op.undo) {
    const isOwn = client === change.client, last = seq + count - 1;
    const known = isOwn ? change.seq - 1 : history.knownBy(change, client);
    if (last > known || !history.of(client, last)) return 'It undoes what has not been done';
    if (!isOwn && !past.mayUndo(change.client, client)) return `It undoes what ${client} has done`;
  }
  // Nobody gets away from being undone by going as far as they can.
  const isOwn = op.undo.every(([client]) => client === change.client);
  return isOwn && history.depthOf(op.undo) > MOST_UNDOINGS ? 'It undoes too much undoing' : undefined;
}

function misfitValue(op: Exclude<ChangeOp, UndoOp>, kind: Kind, past: Past): string | undefined {
  if ('write' in op || 'format' in op) {
    const strange = misfitLook('write' in op ? op.write : [op], past.placeOf(op.object), past);
    if (strange) return strange;
  }
  // Undefined is for taking something away, or elsewhere: a list may have to have so many elements.
  const isTaken = kind === 'list' && ('delete' in op || 'move' in op);
  const values = isTaken ? [undefined]
    : 'key' in op ? [op.set]
    : 'insert' in op ? op.insert
    : 'write' in op ? op.write.flatMap(({ insert }) => (typeof insert === 'string' ? [] : [insert]))
    : [];
  if (!values.length) return undefined;
  const place = [...past.placeOf(op.object), 'key' in op ? op.key : '*'];
  if (place.length > DEEPEST) return 'It is too deep inside of the document';
  if (values.every((value) => past.fits(place, value))) return undefined;
  return isTaken ? `None of ${place.join('/')} can be missing` : `What it puts at ${place.join('/')} does not belong there`;
}

// What letters and paragraphs look like: each property is a value of its own, at `props` or `paragraph` of the text. Null
// takes one away where something is formatted.
interface Look { readonly props?: object; readonly paragraph?: object }
function misfitLook(looks: readonly Look[], text: Place, past: Past): string | undefined {
  for (const look of looks) for (const kind of ['props', 'paragraph'] as const) {
    for (const [key, value] of Object.entries(look[kind] ?? {})) {
      if (past.fits([...text, kind, key], value === null && !('insert' in look) ? undefined : value)) continue;
      return `What it says of ${kind}/${key} in ${text.join('/')} does not belong there`;
    }
  }
  return undefined;
}

// A text is known by its `blocks`, and what stands in one by its `type`. They are never given or taken by themselves.
function misfitKey({ object, key, set }: Extract<ChangeOp, { key: string }>, kind: Kind, past: Past): string | undefined {
  const isWrong = key === 'blocks' ? kind === 'text' || Array.isArray(set)
    : (key === 'block' || (key === 'type' && !isEmbedType(set))) && past.isInText(object);
  return isWrong ? `The ${key} of ${object} cannot be another one` : undefined;
}
