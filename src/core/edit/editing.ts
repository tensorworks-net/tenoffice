// A document being edited: applies operations, remembers them as steps to undo, and keeps the selection where it is. What it
// is a document of is handed in. For one that several people share that is a replica (editor.ts), for somebody alone there is
// something much smaller (alone.ts).
//
// It follows Svelte's store contract, with the document as its value.
import { get, type Op } from '../document/op.ts';
import { equal } from '../equal.ts';
import type { Change, ChangeRange } from './change.ts';
import type { PlaceIn } from './replica.ts';

export interface Subject<D> {
  readonly document: D;
  commit(ops: Iterable<Op>): Made;         // all of them or, with an error, none
  // `instead`: what others have gone on with has stayed, and these changes took back the rest, if there was any.
  undo(steps: readonly (readonly ChangeRange[])[]): Made & { readonly instead?: readonly ChangeRange[] };
  toggle(changes: readonly ChangeRange[], off: boolean): Made;
  anchor(place: PlaceIn): unknown;         // a place, to be found again after changes
  place(anchor: unknown): PlaceIn | undefined;
  readonly inside?: { readonly history: { areAll(changes: readonly ChangeRange[], off: boolean): boolean } }; // if there are others
}
interface Made {
  readonly changes: readonly Pick<Change, 'client' | 'seq'>[]; // one after the other, and none if nothing was done
  readonly ops: readonly Op[];
}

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

export interface Step {
  changes: readonly ChangeRange[];
  readonly before: unknown;              // selections, kept
  after: unknown;
  readonly join?: string;
  readonly instead?: readonly ChangeRange[]; // of one that is undone: to do it again is to switch these off
  time: number;
}

// `S`, the selection, is whatever plain data the application uses. Places in it, which are any objects with a `path` and
// perhaps an `offset`, go on pointing at the same things through edits, undo and other people's changes.
export class Editing<D, S = unknown> {
  readonly #subject: Subject<D>;
  readonly #joinWithin: number;
  readonly #listeners = new Set<(event: EditEvent<D>) => void>();
  protected readonly done: Step[] = [];
  protected readonly undone: Step[] = [];
  #selection: S | undefined;

  constructor(subject: Subject<D>, joinWithin = 1000) {
    this.#subject = subject;
    this.#joinWithin = joinWithin;
  }

  get document(): D {
    return this.#subject.document;
  }

  get selection(): S | undefined {
    return this.#selection;
  }

  set selection(selection: S | undefined) {
    this.#selection = selection;
    this.done.at(-1) && (this.done.at(-1)!.time = -Infinity); // what is typed elsewhere is another step
  }

  apply(ops: Op | readonly Op[], { join, selection }: EditOptions<S> = {}): void {
    const all = 'path' in ops ? [ops] : ops, files = all.filter((op) => addsFile(this.document, op));
    const list = files.length ? all.filter((op) => !files.includes(op)) : all;
    // Others may use a file as soon as it is there, so undoing what it came with does not take it away again.
    if (files.length) {
      const before = this.document;
      this.#tell(before, this.#subject.commit(files).ops, 'edit');
    }
    if (!list.length) {
      if (selection !== undefined) this.selection = selection;
      return;
    }
    const kept = keep(this.#selection, this.#subject);
    const before = this.document;
    const { changes, ops: done } = this.#subject.commit(list);
    this.#selection = selection === undefined ? restore(kept, this.#subject) : selection;
    if (!done.length) return;

    const now = Date.now(), last = this.done.at(-1);
    const after = keep(this.#selection, this.#subject);
    if (join !== undefined && last?.join === join && !this.undone.length && now - last.time <= this.#joinWithin) {
      last.changes = and(last.changes, changes);
      last.after = after;
      last.time = now;
    } else this.done.push({ changes: and([], changes), before: kept, after, ...(join !== undefined && { join }), time: now });
    this.undone.length = 0;
    this.#tell(before, done, 'edit');
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  undo(): void {
    this.#move(this.done, this.undone, 'undo');
  }

  redo(): void {
    this.#move(this.undone, this.done, 'redo');
  }

  #move(from: Step[], to: Step[], origin: 'undo' | 'redo'): void {
    const subject = this.#subject, before = this.document;
    // Others may have done that already, or have deleted or overwritten it all, or gone on with it. Or it was nothing, as when the
    // name of a table's column is cleared and put back. Then there is nothing to be seen of it, and it is the turn of the one before.
    for (let last; (last = from.pop()); ) {
      const { instead, ...step } = last, isUndo = origin === 'undo';
      if (subject.inside?.history.areAll(instead ?? step.changes, isUndo || instead !== undefined)) continue;
      // Edits made without an interface have no saved selection. Keep the
      // current user's place through those edits just as for a remote change.
      const saved = isUndo ? step.before : step.after;
      const selection = saved === undefined ? keep(this.#selection, subject) : saved;
      const made: ReturnType<Subject<D>['undo']> = isUndo ? subject.undo([step.changes]) : subject.toggle(instead ?? step.changes, instead !== undefined);
      if (made.instead?.length === 0) continue;
      to.push({ ...step, ...(made.instead && { instead: made.instead }), time: -Infinity });
      if (!made.ops.length || equal(before, this.document)) continue;
      this.#selection = restore(selection, subject);
      return this.#tell(before, made.ops, origin);
    }
  }

  // What happens to the document in another way, while the selection stays where it is. With `changes` it is a step.
  protected take(origin: EditEvent<D>['origin'], act: () => Pick<Made, 'ops'> & Partial<Made>): void {
    const kept = keep(this.#selection, this.#subject), before = this.document, { changes, ops } = act();
    if (!ops.length) return;
    this.#selection = restore(kept, this.#subject);
    if (changes) {
      this.done.push({ changes: and([], changes), before: kept, after: keep(this.#selection, this.#subject), time: -Infinity });
      this.undone.length = 0;
    }
    this.#tell(before, ops, origin);
  }

  // A selection, or anything with places in it, to have it again later: `restore` gives it as it is then, or undefined if what
  // it was in is gone.
  keep(selection: S): unknown {
    return keep(selection, this.#subject);
  }

  restore(kept: unknown): S | undefined {
    return restore(kept, this.#subject);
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

// Some changes and those that follow.
function and(ranges: readonly ChangeRange[], changes: Made['changes']): readonly ChangeRange[] {
  const [made] = changes, [whose, first, count] = ranges.at(-1) ?? [];
  if (!made) return ranges;
  const { client, seq } = made;
  return whose === client && first! + count! === seq ? ranges.with(-1, [client, first!, count! + changes.length]) : [...ranges, [client, seq, changes.length]];
}

const addsFile = (document: unknown, op: Op): boolean =>
  'set' in op && op.path.length === 2 && op.path[0] === 'media' && op.set !== undefined && get(document, op.path) === undefined;

type Keeper = Pick<Subject<unknown>, 'anchor' | 'place'>;
interface Kept {
  readonly anchor: unknown;
  readonly rest: Readonly<Record<string, unknown>>;
}

// A selection with each place in it anchored.
function keep(value: unknown, subject: Keeper): unknown {
  if (Array.isArray(value)) return value.map((item) => keep(item, subject));
  if (typeof value !== 'object' || value === null) return value;
  if ('path' in value && Array.isArray(value.path)) {
    const { path, offset, ...rest } = value as PlaceIn;
    let anchor: unknown = null;
    // A command may be mistaken about where the selection is after it. What it did has to be told all the same.
    try { anchor = subject.anchor(value as PlaceIn); } catch { /* it is gone, then */ }
    return { anchor, rest: keep(rest, subject) };
  }
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, keep(inner, subject)]));
}

// And back. A selection in something that is gone is gone as a whole.
function restore<S>(kept: unknown, subject: Keeper): S | undefined {
  let lost = false;
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (typeof value !== 'object' || value === null) return value;
    if ('anchor' in value && 'rest' in value) {
      const { anchor, rest } = value as Kept;
      const place = anchor === null ? undefined : subject.place(anchor);
      if (!place) lost = true;
      return { ...(visit(rest) as object), ...place };
    }
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, visit(inner)]));
  };
  const selection = visit(kept) as S;
  return lost ? undefined : selection;
}
