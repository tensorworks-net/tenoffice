// What is sent and what is stored is a few words in JSON, with bytes behind them.
import { isPlainObject } from '../core/entries.ts';
import { joined } from './storage.ts';

// Parts by what they are: `{ changes: [bytes, bytes] }`.
export type Blobs = Readonly<Record<string, readonly Uint8Array[]>>;
export interface Message<T> {
  readonly head: T;
  readonly blobs: Blobs;
}

export function pack(head: object, blobs: Blobs = {}): Uint8Array {
  const sizes = Object.fromEntries(Object.entries(blobs).filter(([, parts]) => parts.length).map(([name, parts]) => [name, parts.map(({ length }) => length)]));
  const words = new TextEncoder().encode(JSON.stringify(Object.keys(sizes).length ? { ...head, sizes } : head)), length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, words.length);
  return joined([length, words, ...Object.keys(sizes).flatMap((name) => blobs[name]!)]);
}

// Throws if it is damaged. What the words say is for the receiver to look at: they may come from anybody.
export function unpack(message: Uint8Array): Message<Readonly<Record<string, unknown>>> {
  const length = new DataView(message.buffer, message.byteOffset, message.length).getUint32(0);
  if (length > message.length - 4) throw new TypeError('This is no message, or not all of it');
  const head: unknown = JSON.parse(new TextDecoder().decode(message.subarray(4, 4 + length)));
  if (!isPlainObject(head)) throw new TypeError('This message says nothing');
  const { sizes = {} } = head as { readonly sizes?: unknown }, blobs = new Map<string, Uint8Array[]>();
  if (!isPlainObject(sizes)) throw new TypeError('This message is damaged');
  let at = 4 + length;
  for (const [name, parts] of Object.entries(sizes)) blobs.set(name, (Array.isArray(parts) ? parts : []).map((size: unknown) => {
    if (typeof size !== 'number' || !(size >= 0) || at + size > message.length) throw new TypeError('A part of this message is missing');
    return message.subarray(at, (at += size));
  }));
  return { head: head as Readonly<Record<string, unknown>>, blobs: Object.fromEntries(blobs) };
}
