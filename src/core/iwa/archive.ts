// The files of Pages, Numbers and Keynote since 2013: a zip archive with pictures as they are, a preview, and everything else as objects in
// `.iwa` files. An object has a number, which others refer to it by, a type, and a message (message.ts). In which file it is means nothing.
//
// There is no specification. What is known of the types and their fields was found by looking at files, and is in docs/checklist/iwork.md.
import { DamagedError, DocumentError } from '../error.ts';
import { readZip, type ZipEntry } from '../package/zip.ts';
import { Message, varint } from './message.ts';
import { unpackIwa } from './snappy.ts';

export interface IwaObject {
  readonly type: number;
  readonly message: Message;
}

export class IwaPackage {
  readonly objects = new Map<number, IwaObject>();
  readonly #entries = new Map<string, ZipEntry>(); // but for the objects, by names without the directory that some have all in
  readonly #sources = new Map<number, string>(); // the file that an object is in, for tools

  constructor(data: Uint8Array) {
    const entries = readZip(data), index = [...entries.keys()].find((name) => /(?:^|\/)Index(?:\.zip$|\/[^/]+\.iwa$)/.test(name)), root = index?.replace(/Index(?:\.zip|\/[^/]+\.iwa)$/, '') ?? '';
    for (const [name, entry] of entries) if (name.startsWith(root)) this.#entries.set(name.slice(root.length), entry);
    if (this.#entries.has('.iwph') || this.#entries.has('.iwpv2')) throw new DocumentError('unsupported', 'Documents of Apple that have a password cannot be read');
    const parts = this.#entries.get('Index.zip');
    for (const [name, entry] of parts ? readZip(parts.read()) : this.#entries) if (name.endsWith('.iwa')) this.#read(name, unpackIwa(entry.read()));
  }

  #read(name: string, data: Uint8Array): void {
    for (let at = 0; at < data.length;) {
      const [length, start] = varint(data, at), info = new Message(data.subarray(start, start + length)), id = info.number(1), parts = info.messages(2);
      at = start + length;
      for (const [i, part] of parts.entries()) {
        const size = part.number(3) ?? 0;
        if (at + size > data.length) throw new DamagedError(`${name} is cut off`);
        // What comes after the first are changes to it for older versions of the programs.
        if (i === 0 && id !== undefined) { this.objects.set(id, { type: part.number(1) ?? 0, message: new Message(data.subarray(at, at + size)) }); this.#sources.set(id, name); }
        at += size;
      }
    }
  }

  // The object of a number, if it is of one of the types.
  get(id: number | undefined, ...types: readonly number[]): Message | undefined {
    const found = id === undefined ? undefined : this.objects.get(id);
    return found && (!types.length || types.includes(found.type)) ? found.message : undefined;
  }
  *ofType(type: number): Generator<readonly [id: number, message: Message]> { for (const [id, object] of this.objects) if (object.type === type) yield [id, object.message]; }

  get files(): Iterable<string> { return this.#entries.keys(); }
  file(name: string): Uint8Array | undefined { return this.#entries.get(name)?.read(); }
  sourceOf(id: number): string | undefined { return this.#sources.get(id); }
}
