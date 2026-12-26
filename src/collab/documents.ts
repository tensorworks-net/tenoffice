// What a room and those who are in it have to agree on: how documents are edited, and who may undo what. And how a document is
// stored and sent: as the plain data it is, not as a file. So it is the same for everybody, whichever version of the library
// reads it, and nobody has to load what reads and writes files.
import { decodeDocument, encodeDocument } from '../core/edit/binary/index.ts';
import type { Change } from '../core/edit/change.ts';
import { Editor, type EditorOptions, type Session } from '../core/edit/editor.ts';
import { lastSeqOf } from '../core/edit/typing.ts';
import { joined } from './storage.ts';

export interface Documents<D, S = unknown> {
  readonly edit?: (document: D, options: EditorOptions<D>) => Editor<D, S>; // `editDocument`, `editWorkbook`, `editPresentation`
  // Whether a person may undo what another has done: see `Editor.revert`. What is one's own one may, and the server everything.
  readonly mayUndo?: (who: string, whose: string) => boolean;
  // For documents that are not all plain data, as workbooks: `...workbooks` of sheets/edit has these and `edit`.
  readonly toPlain?: (document: D) => unknown;
  readonly fromPlain?: (plain: unknown) => D;
  // To be raised by the application when its own `edit`, `mayUndo` or these change, for pages that have been open since before.
  readonly version?: number;
}

const PLAIN = 0, DEFLATED = 1, SMALL = 50_000; // what is small is not worth the effort

export async function packDocument<D>({ toPlain }: Documents<D>, document: D): Promise<Uint8Array> {
  const bytes = encodeDocument(toPlain ? toPlain(document) : document), isSmall = bytes.length < SMALL;
  return joined([new Uint8Array([isSmall ? PLAIN : DEFLATED]), isSmall ? bytes : await through(bytes, new CompressionStream('deflate-raw'))]);
}

export async function unpackDocument<D>({ fromPlain }: Documents<D>, packed: Uint8Array): Promise<D> {
  const bytes = packed.subarray(1), isPlain = packed[0] === PLAIN;
  const plain = decodeDocument(isPlain ? bytes : await through(bytes, new DecompressionStream('deflate-raw')));
  return fromPlain ? fromPlain(plain) : (plain as D);
}

const through = async (bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> =>
  new Uint8Array(await new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream)).arrayBuffer());

// The client number of the server. Those of people are random, and very long.
export const SERVER = 1;

// Who each client number belongs to: whoever used it first, for ever. Everybody hears it with the first change that is made
// with it, so all come to the same answer when they ask who may undo it. What is sent is `['ann', 283…, 1029…]`.
export type Owners = readonly (readonly [person: string, ...clients: number[]])[];

export class People {
  readonly #owners = new Map([[SERVER, '']]);

  of(client: number): string | undefined {
    return this.#owners.get(client);
  }

  // Nobody can take over a number.
  add(client: number, person: string): void {
    if (!this.#owners.has(client)) this.#owners.set(client, person);
  }

  remove(client: number): void {
    this.#owners.delete(client);
  }

  addAll(owners: Owners): void {
    for (const [person, ...clients] of owners) for (const client of clients) this.add(client, person);
  }

  list(clients: Iterable<number> = this.#owners.keys()): Owners {
    const found = new Map<string, number[]>();
    for (const client of clients) if (client !== SERVER) {
      const person = this.of(client), known = person === undefined ? undefined : found.get(person);
      if (known) known.push(client);
      else if (person !== undefined) found.set(person, [client]);
    }
    return [...found].map(([person, clients]) => [person, ...clients]);
  }
}

export interface Opening {
  readonly epoch: number;
  readonly people: People;
  readonly changes: readonly Change[];
  readonly client: number;                 // whose owner has to be among the people, or they could not undo what they did before
  readonly session?: Session;
  readonly waits?: boolean;
}

// Throws if one of the changes does not go with what came before it. Whoever went on without it would store what is left.
export function editorOf<D, S>({ edit, mayUndo }: Documents<D, S>, document: D, { people, ...options }: Opening): Editor<D, S> {
  const editor = (edit ?? ((document, options) => new Editor<D, S>(document, options)))(document, {
    ...options,
    mayUndo: (client, other) => {
      const who = people.of(client), whose = people.of(other);
      return client === SERVER || (who !== undefined && whose !== undefined && (who === whose || (mayUndo?.(who, whose) ?? false)));
    },
  }), { version } = editor;
  if (options.changes.some((change) => lastSeqOf(change) > (version[change.client] ?? 0))) throw new Error('These changes do not go with this document');
  return editor;
}
