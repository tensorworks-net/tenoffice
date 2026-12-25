// What a room and those who are in it have to agree on: how documents are opened and edited, and who may undo what.
import { Editor, type EditorOptions, type Session } from '../core/edit/editor.ts';
import type { Change } from '../core/edit/change.ts';

export interface Documents<D, S = unknown> {
  // Makes a document of what is stored and sent. Everybody has to come to the same one, so all need the same version of it.
  readonly open: (bytes: Uint8Array) => D | Promise<D>;
  readonly edit?: (document: D, options: EditorOptions<D>) => Editor<D, S>; // `editDocument`, `editWorkbook`, `editPresentation`
  // Whether a person may undo what another has done: see `Editor.revert`. What is one's own one may, and the server everything.
  readonly mayUndo?: (who: string, whose: string) => boolean;
}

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

  add(client: number, person: string): void {
    this.#owners.set(client, person);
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

export function editorOf<D, S>({ edit, mayUndo }: Documents<D, S>, document: D, { people, ...options }: Opening): Editor<D, S> {
  return (edit ?? ((document, options) => new Editor<D, S>(document, options)))(document, {
    ...options,
    mayUndo: (client, other) => {
      const who = people.of(client), whose = people.of(other);
      return client === SERVER || (who !== undefined && whose !== undefined && (who === whose || (mayUndo?.(who, whose) ?? false)));
    },
  });
}
