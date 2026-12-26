// A document as a room or a browser keeps it: how it was at the beginning, and behind that everything that was done, record
// after record. What is at the end when the machine stops halfway through writing is left out when it is opened again.
//
// If the history is begun anew, the document as it was then has files of its own, under the number of its epoch. The head
// says which epoch it is, and is written last. So at any moment there is one that is whole.
import { OPERATIONS } from '../core/edit/change.ts';
import { crc32 } from '../core/package/checksum.ts';
import { pack, unpack, type Blobs, type Message } from './message.ts';
import { joined, type Storage } from './storage.ts';
import { PROTOCOL } from './words.ts';

export interface Former {
  readonly epoch: number;
  readonly until: number;                  // when it ended, in milliseconds since 1970
}
interface Head {
  readonly by: readonly [protocol: number, operations: number]; // the version of the library that last wrote here
  readonly epoch: number;
  readonly former: readonly Former[];
}
const BY = [PROTOCOL, OPERATIONS] as const;

interface First {
  readonly head: object;
  readonly blobs: Blobs;
}

export class Journal {
  readonly #storage: Storage;
  readonly #prefix: string;
  #head: Head;

  private constructor(storage: Storage, prefix: string, head: Head) {
    this.#storage = storage;
    this.#prefix = prefix;
    this.#head = head;
  }

  // Nothing, if there is none yet.
  static async open(storage: Storage, prefix = ''): Promise<Journal | undefined> {
    const bytes = await storage.read(`${prefix}head`);
    if (!bytes) return undefined;
    const head = unpack(bytes).head as unknown as Head, isLater = head.by.some((version, i) => version > BY[i]!);
    if (isLater) throw new Error('What is stored was written by a later version of the library');
    const journal = new Journal(storage, prefix, head);
    if (head.by.some((version, i) => version < BY[i]!)) await journal.#write({ ...head, by: BY });
    await journal.#clean();
    return journal;
  }

  static async create(storage: Storage, epoch: number, base: Uint8Array, prefix = '', first?: First): Promise<Journal> {
    const journal = new Journal(storage, prefix, { by: BY, epoch, former: [] });
    await journal.begin(epoch, base, first);
    return journal;
  }

  get epoch(): number {
    return this.#head.epoch;
  }

  get former(): readonly Former[] {
    return this.#head.former;
  }

  async base(epoch = this.epoch): Promise<Uint8Array> {
    const base = await this.#storage.read(this.#name('base', epoch));
    if (!base) throw new Error(`The document that epoch ${epoch} began with is gone`);
    return base;
  }

  async entries(epoch = this.epoch): Promise<Message[]> {
    const name = this.#name('log', epoch), bytes = (await this.#storage.read(name)) ?? new Uint8Array(), { entries, end } = whole(bytes);
    if (end < bytes.length && epoch === this.epoch) {
      // What follows was once said to be safe, so this is for somebody to look at.
      if (goesOn(bytes, end + 1)) throw new Error('What is stored is damaged in the middle');
      await this.#storage.write(name, bytes.subarray(0, end)); // what is added behind a half record could not be read
    }
    return entries;
  }

  append(head: object, blobs: Blobs): Promise<void> {
    return this.#storage.append(this.#name('log', this.epoch), record(head, blobs));
  }

  // The same in fewer words.
  rewrite(head: object, blobs: Blobs): Promise<void> {
    return this.#storage.write(this.#name('log', this.epoch), record(head, blobs));
  }

  // Goes on with another document, or the same with nothing behind it, and keeps the ones before if `former` says so.
  async begin(epoch: number, base: Uint8Array, first?: First, former: readonly Former[] = []): Promise<void> {
    await this.#storage.write(this.#name('base', epoch), base);
    await this.#storage.write(this.#name('log', epoch), first ? record(first.head, first.blobs) : new Uint8Array());
    await this.#write({ by: BY, epoch, former });
    await this.#clean();
  }

  async #write(head: Head): Promise<void> {
    await this.#storage.write(`${this.#prefix}head`, pack(head));
    this.#head = head;
  }

  // Takes away what the head does not know of: an epoch that is over, or one that never began.
  async #clean(): Promise<void> {
    const kept = new Set([this.#head, ...this.#head.former].flatMap(({ epoch }) => [this.#name('base', epoch), this.#name('log', epoch)]));
    for (const name of await this.#storage.names()) {
      const isOurs = name.startsWith(this.#prefix) && /^(base|log)\.\d+$/.test(name.slice(this.#prefix.length));
      if (isOurs && !kept.has(name)) await this.#storage.remove(name);
    }
  }

  #name(what: 'base' | 'log', epoch: number): string {
    return `${this.#prefix}${what}.${epoch}`;
  }
}

// ---- records: how long it is, a checksum, and a message ----

function record(head: object, blobs: Blobs): Uint8Array {
  const message = pack(head, blobs), before = new DataView(new ArrayBuffer(8));
  before.setUint32(0, message.length);
  before.setUint32(4, crc32(message));
  return joined([new Uint8Array(before.buffer), message]);
}

// The records up to the first that is not as it was written, and where that begins.
function whole(bytes: Uint8Array): { readonly entries: Message[]; readonly end: number } {
  const entries: Message[] = [];
  let end = 0;
  for (let message; (message = recordAt(bytes, end)); end += 8 + message.length) entries.push(unpack(message));
  return { entries, end };
}

function recordAt(bytes: Uint8Array, at: number): Uint8Array | undefined {
  if (at + 8 > bytes.length) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, 8), length = view.getUint32(0), message = bytes.subarray(at + 8, at + 8 + length);
  return length && message.length === length && message[4] === BRACE && crc32(message) === view.getUint32(4) ? message : undefined;
}
const BRACE = 0x7b;                        // which the words of a message begin with, so that hardly anything else has to be summed up

// Whether there is a record anywhere behind a place.
function goesOn(bytes: Uint8Array, from: number): boolean {
  for (let at = from; at + 8 < bytes.length; at++) if (recordAt(bytes, at)) return true;
  return false;
}
