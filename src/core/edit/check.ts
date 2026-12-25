// Whether a change can be taken in. It may be damaged, made by a program with a fault, or by someone who means harm, and
// must not break the document, nor make it another one here than elsewhere. So the answer may only depend on the change and
// on those it builds on, never on what others did meanwhile, which not everybody has at the same time.
import { entryOf } from '../entries.ts';
import { isRichText, type Block, type Embed, type Inline, type Paragraph } from '../text/text.ts';
import { birthOf, isObjectId, isPlainObject, opLength, type Change, type ChangeOp, type ObjectId, type Version } from './change.ts';
import type { History } from './history.ts';
import { BASE, type Id } from './sequence.ts';
import type { CellsOp, ItemRun, Order } from './state.ts';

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
  ['insert', (value) => (typeof value === 'string' ? value !== '' : isEmbed(value))], ['props', isMaybe(isRecord)], ['paragraph', isMaybe(isRecord)],
];
const isEnds: Test = (value) => Array.isArray(value) && value.length === 2 && isId(value[0]) && isId(value[1]);
const isCellChange: Test = (value) => Array.isArray(value) && value.length === 3 && isId(value[0]) && isId(value[1]) && isRecord(value[2]);
const isName: Test = (value) => isObjectId(value) && (value.length < DEEPEST || value.split(/[/#]/).length < DEEPEST);
const OBJECT = ['object', isName] as const, GAP = [OBJECT, ['after', isIdOrEnd], ['before', isIdOrEnd]] as const;
// What an operation has besides, by the property that only this kind has.
const SHAPES: readonly (readonly [own: string, test: Test, others: Shape])[] = [
  ['write', isSome((item) => hasShape(item, INSERTION)), GAP],
  ['insert', isSome((item) => item !== undefined && isData(item)), GAP],
  ['add', isCount, GAP],
  ['move', isSome(isRange), GAP],
  ['delete', isSome(isRange), [OBJECT]],
  ['format', isEnds, [OBJECT, ['props', isMaybe(isLook)], ['paragraph', isMaybe(isLook)]]],
  ['cells', isSome(isCellChange), [OBJECT]],
  ['key', isString, [OBJECT, ['set', (value) => isData(value)]]],
  ['undo', isCount, [['off', (value) => typeof value === 'boolean']]],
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

// The names of the properties that lead to something from the document down, with '*' for an element of a list or text.
export type Place = readonly string[];

export interface Past {
  history(): History;
  kindOf(object: ObjectId): Kind | undefined;                          // undefined if nobody has ever brought it in
  isInText(object: ObjectId): boolean;                                 // it stands there among the letters
  order(object: ObjectId): Order;
  misfitCells(op: CellsOp): string | undefined;
  placeOf(object: ObjectId): Place;
  fits(place: Place, value: unknown): boolean;                         // what the application says to it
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
  if (!kind || !GOES_INTO.find(([own]) => Object.hasOwn(op, own))![1].includes(kind)) {
    return !kind || kind === 'nothing' ? `${op.object} is not there` : `${op.object || 'The document'} is of another kind (${kind})`;
  }

  const strange = misfitValue(op, past);
  if (strange) return strange;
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
    const isThere = sequence.has([...from, 1]) && sequence.has([...to, 1]) && sequence.orderOf(from) <= sequence.orderOf(to);
    return isThere ? undefined : 'It formats what is not there';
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
  return [after, before].every((id) => !id || sequence.has([...id, 1])) ? undefined : 'It goes to something that is not there';
}

function misfitValue(op: Exclude<ChangeOp, { undo: number }>, past: Past): string | undefined {
  if ('write' in op || 'format' in op) {
    const strange = misfitLook('write' in op ? op.write : [op], past.placeOf(op.object), past);
    if (strange) return strange;
  }
  const values = 'key' in op ? [op.set]
    : 'insert' in op ? op.insert
    : 'write' in op ? op.write.flatMap(({ insert }) => (typeof insert === 'string' ? [] : [insert]))
    : [];
  if (!values.length) return undefined;
  const place = [...past.placeOf(op.object), 'key' in op ? op.key : '*'];
  if (place.length > DEEPEST) return 'It is too deep inside of the document';
  return values.every((value) => past.fits(place, value)) ? undefined : `What it puts at ${place.join('/')} does not belong there`;
}

// What letters and paragraphs look like: each property is a value of its own, at `props` or `paragraph` of the text. Null
// takes one away where something is formatted.
function misfitLook(looks: readonly { readonly props?: object; readonly paragraph?: object }[], text: Place, past: Past): string | undefined {
  for (const look of looks) for (const kind of ['props', 'paragraph'] as const) for (const [key, value] of Object.entries(look[kind] ?? {})) {
    if (!past.fits([...text, kind, key], value === null && !('insert' in look) ? undefined : value)) return `What it says of ${kind}/${key} in ${text.join('/')} does not belong there`;
  }
  return undefined;
}

// A text is known by its `blocks`, and what stands in one by its `type`. They are never given or taken by themselves.
function misfitKey({ object, key, set }: Extract<ChangeOp, { key: string }>, kind: Kind, past: Past): string | undefined {
  const isWrong = key === 'blocks' ? kind === 'text' || Array.isArray(set)
    : (key === 'block' || (key === 'type' && !isEmbedType(set))) && past.isInText(object);
  return isWrong ? `The ${key} of ${object} cannot be another one` : undefined;
}
