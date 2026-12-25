// A document being edited: applies operations, remembers them as steps to undo, and exchanges changes with the editors of
// other people. How they reach each other is up to the application:
//
//   editor.on(({ origin }) => origin !== 'remote' && socket.send(editor.changes(sent)));
//   socket.onmessage = (changes) => editor.merge(changes);
//
// It follows Svelte's store contract, with the document as its value.
import { get, type Op } from '../document/op.ts';
import type { Change, ChangeRange, Version } from './change.ts';
import type { Refused } from './check.ts';
import { Replica, type Anchor, type PlaceIn, type ReplicaOptions } from './replica.ts';

export interface EditorOptions<D = unknown> {
  readonly client?: number;              // default: a random one, which is best
  readonly epoch?: number;               // a number for the document that everyone starts from: see docs/collaboration.md
  readonly changes?: readonly Change[];  // made to the document so far. If they may be damaged, `merge` tells which are
  readonly joinWithin?: number;          // milliseconds between edits that become one step. Default 1000
  readonly fits?: ReplicaOptions['fits']; // whether a value may be put somewhere, by anyone
  readonly shared?: (document: D, options: ReplicaOptions) => SharedDocument<D>; // default: a Replica
}

// What an editor needs of a replica. An application whose documents say things that others' edits make read differently,
// as the references of a workbook, puts its own around one: sheets/edit/shared.ts.
export type SharedDocument<D> = Pick<
  Replica<D>, 'client' | 'document' | 'version' | 'changes' | 'commit' | 'toggle' | 'merge' | 'incomplete' | 'anchor' | 'place'
>;

export interface EditOptions<S> {
  readonly join?: string;                // an edit is one step with the one before if they have the same: 'typing'
  readonly selection?: S;                // the selection after it
}

export interface EditEvent<D> {
  readonly document: D;
  readonly before: D;
  readonly ops: readonly Op[];
  readonly origin: 'edit' | 'undo' | 'redo' | 'remote';
}

interface Step {
  changes: readonly ChangeRange[];
  readonly before: unknown;              // selections, kept
  after: unknown;
  readonly join?: string;
  time: number;
}

// `S`, the selection, is whatever plain data the application uses. Places in it, which are any objects with a `path` and
// perhaps an `offset`, go on pointing at the same things through edits, undo and other people's changes.
export class Editor<D, S = unknown> {
  readonly #replica: SharedDocument<D>;
  readonly #joinWithin: number;
  readonly #listeners = new Set<(event: EditEvent<D>) => void>();
  readonly #done: Step[] = [];
  readonly #undone: Step[] = [];
  #selection: S | undefined;

  constructor(document: D, options: EditorOptions<D> = {}) {
    const { client, epoch, fits, shared = (document, replica) => new Replica(document, replica) } = options;
    this.#replica = shared(document, { ...(client !== undefined && { client }), ...(epoch !== undefined && { epoch }), ...(fits && { fits }) });
    this.#joinWithin = options.joinWithin ?? 1000;
    if (options.changes) this.#replica.merge(options.changes);
  }

  get document(): D {
    return this.#replica.document;
  }

  get selection(): S | undefined {
    return this.#selection;
  }

  set selection(selection: S | undefined) {
    this.#selection = selection;
    this.#done.at(-1) && (this.#done.at(-1)!.time = -Infinity); // what is typed elsewhere is another step
  }

  apply(ops: Op | readonly Op[], { join, selection }: EditOptions<S> = {}): void {
    const all = 'path' in ops ? [ops] : ops, files = all.filter((op) => addsFile(this.document, op));
    const list = files.length ? all.filter((op) => !files.includes(op)) : all;
    // Others may use a file as soon as it is there, so undoing what it came with does not take it away again.
    if (files.length) {
      const before = this.document;
      this.#tell(before, this.#replica.commit(files).ops, 'edit');
    }
    if (!list.length) {
      if (selection !== undefined) this.selection = selection;
      return;
    }
    const kept = keep(this.#selection, this.#replica);
    const before = this.document;
    const { change, ops: done } = this.#replica.commit(list);
    this.#selection = selection === undefined ? restore(kept, this.#replica) : selection;
    if (!done.length) return;

    const now = Date.now(), last = this.#done.at(-1);
    const after = keep(this.#selection, this.#replica);
    if (join !== undefined && last?.join === join && !this.#undone.length && now - last.time <= this.#joinWithin) {
      last.changes = and(last.changes, change);
      last.after = after;
      last.time = now;
    } else this.#done.push({ changes: and([], change), before: kept, after, ...(join !== undefined && { join }), time: now });
    this.#undone.length = 0;
    this.#tell(before, done, 'edit');
  }

  get canUndo(): boolean {
    return this.#done.length > 0;
  }

  get canRedo(): boolean {
    return this.#undone.length > 0;
  }

  undo(): void {
    this.#move(this.#done, this.#undone, 'undo');
  }

  redo(): void {
    this.#move(this.#undone, this.#done, 'redo');
  }

  #move(from: Step[], to: Step[], origin: 'undo' | 'redo'): void {
    const step = from.pop();
    if (!step) return;
    const before = this.document;
    const { ops } = this.#replica.toggle(step.changes, origin === 'undo');
    step.time = -Infinity;
    to.push(step);
    this.#selection = restore(origin === 'undo' ? step.before : step.after, this.#replica) as S | undefined;
    this.#tell(before, ops, origin);
  }

  // ---- with others ----

  get version(): Version {
    return this.#replica.version;
  }

  // The changes that someone who has those of `since` is missing. They are plain data.
  changes(since?: Version): Change[] {
    return this.#replica.changes(since);
  }

  // Takes in changes, in any order, known ones included. Returns those that are damaged, or make no sense where they are
  // about: nothing of them is taken over, and nobody else will take them either.
  merge(changes: Iterable<Change>): readonly Refused[] {
    const kept = keep(this.#selection, this.#replica);
    const before = this.document;
    const { ops, refused } = this.#replica.merge(changes);
    if (ops.length) {
      this.#selection = restore(kept, this.#replica) as S | undefined;
      this.#tell(before, ops, 'remote');
    }
    return refused;
  }

  // Whether changes have come that build on others that have not. Whoever has them all can be asked for `changes(version)`.
  get incomplete(): boolean {
    return this.#replica.incomplete;
  }

  // For showing someone's selection to the others: `keep` it here, `restore` it there.
  keep(selection: S): unknown {
    return keep(selection, this.#replica);
  }

  restore(kept: unknown): S | undefined {
    return restore(kept, this.#replica) as S | undefined;
  }

  // ---- telling ----

  on(listener: (event: EditEvent<D>) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  subscribe(run: (document: D) => void): () => void {
    run(this.document);
    return this.on(({ document }) => run(document));
  }

  #tell(before: D, ops: readonly Op[], origin: EditEvent<D>['origin']): void {
    const event: EditEvent<D> = { document: this.document, before, ops, origin };
    for (const listener of [...this.#listeners]) listener(event);
  }
}

// Some changes and one more.
function and(changes: readonly ChangeRange[], { client, seq }: Change): ChangeRange[] {
  const [whose, first, count] = changes.at(-1) ?? [];
  return whose === client && first! + count! === seq ? changes.with(-1, [client, first!, count! + 1]) : [...changes, [client, seq, 1]];
}

const addsFile = (document: unknown, op: Op): boolean =>
  'set' in op && op.path.length === 2 && op.path[0] === 'media' && op.set !== undefined && get(document, op.path) === undefined;

type Keeper = Pick<SharedDocument<unknown>, 'anchor' | 'place'>;
interface Kept {
  readonly anchor: Anchor;
  readonly rest: Readonly<Record<string, unknown>>;
}

// A selection with each place in it anchored.
function keep(value: unknown, replica: Keeper): unknown {
  if (Array.isArray(value)) return value.map((item) => keep(item, replica));
  if (typeof value !== 'object' || value === null) return value;
  if ('path' in value && Array.isArray(value.path)) {
    const { path, offset, ...rest } = value as PlaceIn;
    return { anchor: replica.anchor(value as PlaceIn), rest: keep(rest, replica) };
  }
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, keep(inner, replica)]));
}

// And back. A selection in something that is gone is gone as a whole.
function restore<S>(kept: unknown, replica: Keeper): S | undefined {
  let lost = false;
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (typeof value !== 'object' || value === null) return value;
    if ('anchor' in value && 'rest' in value) {
      const { anchor, rest } = value as Kept;
      const place = replica.place(anchor);
      if (!place) lost = true;
      return { ...(visit(rest) as object), ...place };
    }
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, visit(inner)]));
  };
  const selection = visit(kept) as S;
  return lost ? undefined : selection;
}
