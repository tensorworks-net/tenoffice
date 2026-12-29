// What people's editors send each other. A change is one step of one person: operations as in document/op.ts, but naming
// what they touch by identity instead of by place, so that they mean the same wherever they arrive. Plain data.
import { isPlainObject } from '../entries.ts';
import type { DeltaItem, Patch } from '../text/delta.ts';
import type { ParagraphProps } from '../text/properties.ts';
import type { Id, IdRange } from './sequence.ts';

// The version of what changes can say. To be raised when there is an operation, or a form of one, that an earlier version of the
// library would refuse or order differently, or when `fits` of any of the three applications takes or refuses something it did not before. Whoever
// has another number cannot edit together with one who has this (collab/words.ts).
export const OPERATIONS = 4;

// Names a value in the document: where it was when it came to be, whatever has moved or changed since. It starts from the
// document itself (''), or from the operation that brought the value in ('@client.counter'), and goes down from there by
// property ('/slides') and by element ('#3').
export type ObjectId = string;

export type ChangeOp =
  | { readonly object: ObjectId; readonly key: string; readonly set?: unknown }
  | Gap & { readonly insert: readonly unknown[] }      // into a list
  | Gap & { readonly write: readonly Insertion[] }     // into text
  | Gap & { readonly add: number }                     // rows or columns, which have nothing in them yet
  | Gap & { readonly move: readonly IdRange[] }        // elements of the same list
  | BringOp
  | { readonly object: ObjectId; readonly delete: readonly IdRange[] }
  | {
    // From one element to another, and perhaps from a later one to another still, and so on: from, to, from, to…
    readonly object: ObjectId; readonly format: readonly Id[];
    readonly props?: Patch<object>; readonly paragraph?: Patch<ParagraphProps>,
  }
  | { readonly object: ObjectId; readonly cells: readonly CellChange[] }
  | CarryOp
  | { readonly undo: readonly ChangeRange[]; readonly off: boolean }; // changes made before: switched off, or on again

// A stretch of text is to be shown here: all that comes after one element (null: from the beginning), up to another, also what comes
// into it later. It stays where it is in the sequence (arrangement.ts).
export type BringOp = Gap & { readonly bring: readonly [after: Id | null, last: Id] };

// What is in some cells of a grid is to be in others, as after sorting: rows and columns where the contents were at first, and where
// they go. A content is known by where it was at first, in `cells` as well, whatever has been carried where since.
// `goes`: they are in rows that are deleted next. That is what somebody deletes, wherever others have carried it meanwhile, so this
// comes after all that anybody carries. If there is nothing in them, as when it has just been moved elsewhere, it comes before what
// others say of rows with something: these would bring it into the row that is deleted, and it would be pushed out of there again.
export interface CarryOp {
  readonly object: ObjectId;
  readonly goes?: 'something' | 'nothing';
  readonly carry: readonly (readonly [rows: IdRange, columns: IdRange, toRows: IdRange, toColumns: IdRange])[];
}

// So many changes of someone, from one on.
export type ChangeRange = readonly [client: number, seq: number, count: number];

// Two neighbors in a sequence, null at its ends.
interface Gap {
  readonly object: ObjectId;
  readonly after: Id | null;
  readonly before: Id | null;
}

// A cell of a grid by its row and column (for contents that have been carried elsewhere, those where they were at first), and what is new about it: each of the parts it is made of (for a sheet its
// content and the properties of its format) is a value for itself. Null takes one away.
export type CellChange = readonly [row: Id, column: Id, parts: Readonly<Record<string, unknown>>];

export type Insertion = Extract<DeltaItem, { insert: unknown }>;

export interface Change {
  readonly client: number;
  readonly seq: number;                    // 1, 2, 3… for each client
  // How many changes of others its maker knew, if that is news. Those that the makers of these knew need not be named.
  readonly after: Version;
  readonly ops: readonly ChangeOp[];
  // Most changes are one more letter behind the one before. Those that follow this one are only their letters here; each is
  // a change of its own all the same, and can be told apart, known and undone by itself (typing.ts).
  readonly typed?: string;
  readonly heard?: readonly Heard[];       // the `after` of those letters, in order, and by client
}
// Before which letter of `typed` its maker heard of whose changes, and how many they knew then.
export type Heard = readonly [letter: number, client: number, count: number];

// How many changes of each client are known.
export type Version = Readonly<Record<number, number>>;

const insertionLength = (items: readonly Insertion[]): number =>
  items.reduce((sum, { insert }) => sum + (typeof insert === 'string' ? insert.length : 1), 0);

// How many counters an operation takes: one for each element it brings in, or place it moves something to, so that each has its id.
export function opLength(op: ChangeOp): number {
  if ('insert' in op) return op.insert.length;
  if ('write' in op) return insertionLength(op.write);
  if ('add' in op) return op.add;
  return 'move' in op ? idCount(op.move) : 'undo' in op ? 0 : 1;
}

const idCount = (ranges: readonly IdRange[]): number => ranges.reduce((sum, [, , length]) => sum + length, 0);

// ---- object ids ----

const escapeKey = (key: string): string => key.replace(/[~/#]/g, (c) => (c === '~' ? '~0' : c === '/' ? '~1' : '~2'));
const unescapeKey = (key: string): string => key.replace(/~[012]/g, (c) => (c === '~0' ? '~' : c === '~1' ? '/' : '#'));

export const propertyId = (object: ObjectId, key: string): ObjectId => `${object}/${escapeKey(key)}`;
export const elementId = (object: ObjectId, [client, counter]: Id): ObjectId =>
  (client === 0 ? `${object}#${counter}` : `@${client}.${counter}`);
export const bornId = ([client, counter]: Id): ObjectId => `@${client}.${counter}`;

const NUMBER = '(?:0|[1-9][0-9]{0,15})', OBJECT = new RegExp(`^(?:@${NUMBER}[.]${NUMBER})?(?:/(?:[^/#~]|~[012])*|#${NUMBER})*$`);
// Nothing has two names, or it could be two things.
export const isObjectId = (value: unknown): value is ObjectId => typeof value === 'string' && OBJECT.test(value);

export { isPlainObject };

// The operation that brought in what an id starts from. Nothing if that is the document.
export function birthOf(object: ObjectId): Id | undefined {
  const [, client, counter] = object.startsWith('@') ? /^@(\d+)\.(\d+)/.exec(object) ?? [] : [];
  return client === undefined ? undefined : [Number(client), Number(counter)];
}

type ParsedId =
  | { readonly type: 'document' }
  | { readonly type: 'born'; readonly id: Id }
  | { readonly type: 'property'; readonly object: ObjectId; readonly key: string }
  | { readonly type: 'element'; readonly object: ObjectId; readonly index: number };

export function parseId(id: ObjectId): ParsedId {
  if (!id) return { type: 'document' };
  const cut = Math.max(id.lastIndexOf('/'), id.lastIndexOf('#'));
  if (cut < 0) {
    const [client, counter] = id.slice(1).split('.').map(Number);
    return { type: 'born', id: [client!, counter!] };
  }
  const object = id.slice(0, cut), last = id.slice(cut + 1);
  return id[cut] === '/' ? { type: 'property', object, key: unescapeKey(last) } : { type: 'element', object, index: Number(last) };
}
