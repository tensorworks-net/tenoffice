// What is sent and what is stored is a few words in JSON, with bytes behind them.
import { isPlainObject } from '../core/entries.ts';
import { joined } from './storage.ts';

// Parts by what they are: `{ changes: [bytes, bytes] }`.
export type Blobs = Readonly<Record<string, readonly Uint8Array[]>>;
export interface Message {
  readonly head: Readonly<Record<string, unknown>>;
  readonly parts: (name: string) => readonly Uint8Array[]; // none, if there are none of that name
}

export function pack(head: object, blobs: Blobs = {}): Uint8Array {
  const named = Object.entries(blobs).filter(([, parts]) => parts.length);
  const sizes = named.map(([name, parts]) => [name, ...parts.map(({ length }) => length)]);
  const words = new TextEncoder().encode(JSON.stringify(sizes.length ? { ...head, sizes } : head)), length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, words.length);
  return joined([length, words, ...named.flatMap(([, parts]) => parts)]);
}

// Throws if it is damaged, or has too many words. What they say is for the receiver to look at: they may come from anybody.
export function unpack(message: Uint8Array, longest = Infinity): Message {
  const length = new DataView(message.buffer, message.byteOffset, message.length).getUint32(0);
  if (length > Math.min(message.length - 4, longest)) throw new TypeError('This is no message, or not all of it, or too much');
  const head: unknown = JSON.parse(new TextDecoder().decode(message.subarray(4, 4 + length)));
  if (!isPlainObject(head)) throw new TypeError('This message says nothing');
  const { sizes = [] } = head as { readonly sizes?: unknown }, blobs = new Map<unknown, Uint8Array[]>();
  if (!Array.isArray(sizes) || !sizes.every(Array.isArray)) throw new TypeError('This message is damaged');
  let at = 4 + length;
  for (const [name, ...parts] of sizes as unknown[][]) blobs.set(name, parts.map((size) => {
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || at + size > message.length) {
      throw new TypeError('A part of this message is missing');
    }
    return message.subarray(at, (at += size));
  }));
  return { head: head as Readonly<Record<string, unknown>>, parts: (name) => blobs.get(name) ?? [] };
}
