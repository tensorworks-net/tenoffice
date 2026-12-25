// What people's editors send each other. A change is one step of one person: operations as in document/op.ts, but naming
// what they touch by identity instead of by place, so that they mean the same wherever they arrive. Plain data.
import type { DeltaItem, Patch } from '../text/delta.ts';
import type { CharacterProps, ParagraphProps } from '../text/properties.ts';
import type { Id, IdRange } from './sequence.ts';

// Names a value in the document: where it was when it came to be, whatever has moved or changed since. It starts from the
// document itself (''), or from the operation that brought the value in ('@client.counter'), and goes down from there by
// property ('/slides') and by element ('#3').
export type ObjectId = string;

export type ChangeOp =
  | { readonly object: ObjectId; readonly key: string; readonly set?: unknown }
  | { readonly object: ObjectId; readonly after: Id | null; readonly before: Id | null; readonly insert: readonly unknown[] }          // into a list
  | { readonly object: ObjectId; readonly after: Id | null; readonly before: Id | null; readonly write: readonly Insertion[] }          // into text
  | { readonly object: ObjectId; readonly delete: readonly IdRange[] }
  | { readonly object: ObjectId; readonly format: readonly [from: Id, to: Id]; readonly props?: Patch<CharacterProps>; readonly paragraph?: Patch<ParagraphProps> }
  | { readonly undo: number; readonly off: boolean };  // a change of the same client, by seq: switched off, or on again

export type Insertion = Extract<DeltaItem, { insert: unknown }>;

export interface Change {
  readonly client: number;
  readonly seq: number;                    // 1, 2, 3… for each client
  readonly start: number;                  // the counter its first operation begins at
  readonly after: Version;                 // the changes of others it was made with knowledge of
  readonly ops: readonly ChangeOp[];
}

// How many changes of each client are known.
export type Version = Readonly<Record<number, number>>;

export const insertionLength = (items: readonly Insertion[]): number =>
  items.reduce((sum, { insert }) => sum + (typeof insert === 'string' ? insert.length : 1), 0);

// How many counters an operation takes: one for each element it brings in, so that each has its id.
export const opLength = (op: ChangeOp): number => ('insert' in op ? op.insert.length : 'write' in op ? insertionLength(op.write) : 1);

// ---- object ids ----

const escapeKey = (key: string): string => key.replace(/[~/#]/g, (c) => (c === '~' ? '~0' : c === '/' ? '~1' : '~2'));
const unescapeKey = (key: string): string => key.replace(/~[012]/g, (c) => (c === '~0' ? '~' : c === '~1' ? '/' : '#'));

export const propertyId = (object: ObjectId, key: string): ObjectId => `${object}/${escapeKey(key)}`;
export const elementId = (object: ObjectId, [client, counter]: Id): ObjectId => (client === 0 ? `${object}#${counter}` : `@${client}.${counter}`);
export const bornId = ([client, counter]: Id): ObjectId => `@${client}.${counter}`;

export type ParsedId =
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
