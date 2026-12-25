// A document as a room or a browser keeps it: how it was at the beginning, and behind that everything that was done, record
// after record. What is at the end when the machine stops halfway through writing is left out when it is opened again.
//
// If the history is begun anew, the document as it was then has files of its own, under the number of its epoch. The head
// says which epoch it is, and is written last. So at any moment there is one that is whole.
import { crc32 } from '../core/package/checksum.ts';
import { pack, unpack, type Blobs, type Message } from './message.ts';
import { joined, type Storage } from './storage.ts';

export interface Former {
  readonly epoch: number;
  readonly until: number;                  // when it ended, in milliseconds since 1970
}
interface Head {
  readonly epoch: number;
  readonly former: readonly Former[];
}
export type Entry = Message<Readonly<Record<string, unknown>>>;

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
    const journal = new Journal(storage, prefix, unpack(bytes).head as unknown as Head);
    await journal.#clean();
    return journal;
  }

  static async create(storage: Storage, epoch: number, base: Uint8Array, prefix = '', first?: Entry): Promise<Journal> {
    const journal = new Journal(storage, prefix, { epoch, former: [] });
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

  async entries(epoch = this.epoch): Promise<Entry[]> {
    const name = this.#name('log', epoch), bytes = (await this.#storage.read(name)) ?? new Uint8Array(), { entries, end } = whole(bytes);
    // What is added behind a half record could not be read.
    if (end < bytes.length && epoch === this.epoch) await this.#storage.write(name, bytes.subarray(0, end));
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
  async begin(epoch: number, base: Uint8Array, first?: Entry, former: readonly Former[] = []): Promise<void> {
    await this.#storage.write(this.#name('base', epoch), base);
    await this.#storage.write(this.#name('log', epoch), first ? record(first.head, first.blobs) : new Uint8Array());
    const head: Head = { epoch, former };
    await this.#storage.write(`${this.#prefix}head`, pack(head));
    this.#head = head;
    await this.#clean();
  }

  // Takes away what the head does not know of: an epoch that is over, or one that never began.
  async #clean(): Promise<void> {
    const kept = new Set([this.#head, ...this.#head.former].flatMap(({ epoch }) => [this.#name('base', epoch), this.#name('log', epoch)]));
    for (const name of await this.#storage.names()) {
      if (/^(base|log)\.\d+$/.test(name.slice(this.#prefix.length)) && name.startsWith(this.#prefix) && !kept.has(name)) await this.#storage.remove(name);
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
function whole(bytes: Uint8Array): { readonly entries: Entry[]; readonly end: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), entries: Entry[] = [];
  let end = 0;
  while (end + 8 <= bytes.length) {
    const length = view.getUint32(end), message = bytes.subarray(end + 8, end + 8 + length);
    if (!length || message.length < length || crc32(message) !== view.getUint32(end + 4)) break;
    entries.push(unpack(message));
    end += 8 + length;
  }
  return { entries, end };
}
