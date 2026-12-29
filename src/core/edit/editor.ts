// A document that several people edit: what `Editing` does, and changes are exchanged with the editors of the others. How they
// reach each other is up to the application, or to `collab`:
//
//   editor.on(({ origin }) => origin !== 'remote' && socket.send(editor.changes(sent)));
//   socket.onmessage = (changes) => editor.merge(changes);
import { propertyId, type Change, type ChangeRange, type Version } from './change.ts';
import type { Refused } from './check.ts';
import { Editing, type Step } from './editing.ts';
import { Replica, type ReplicaOptions } from './replica.ts';
import { countOf } from './typing.ts';

export type { EditEvent, EditOptions } from './editing.ts';

export interface EditorOptions<D = unknown> {
  readonly client?: number;              // default: a random one, which is best
  readonly epoch?: number;               // a number for the document that everyone starts from: see docs/collaboration.md
  readonly changes?: readonly Change[];  // made to the document so far. If they may be damaged, `merge` tells which are
  readonly joinWithin?: number;          // milliseconds between edits that become one step. Default 1000
  readonly fits?: ReplicaOptions['fits']; // whether a value may be put somewhere, by anyone
  readonly mayUndo?: ReplicaOptions['mayUndo']; // whether someone may undo what someone else has done: see `revert`
  readonly waits?: boolean;              // false: what builds on changes that are not here is refused, and not kept for later
  readonly session?: Session;            // what `session` was when the same person had the document open before
  readonly shared?: (document: D, options: ReplicaOptions) => SharedDocument<D>; // default: a Replica
}

// What an editor needs of a replica. An application whose documents say things that others' edits make read differently,
// as the references of a workbook, puts its own around one: sheets/edit/shared.ts.
export type SharedDocument<D> = Pick<
  Replica<D>,
  'client' | 'document' | 'version' | 'changes' | 'commit' | 'undo' | 'toggle' | 'merge' | 'acknowledge' | 'reunite' | 'incomplete' | 'anchor' | 'place' | 'find' | 'inside'
> & { at(version: Version): SharedDocument<D> };

// A document to be looked at, together with how it came about: what versions.ts compares.
export type Copy<D> = Pick<SharedDocument<D>, 'document' | 'version' | 'find' | 'inside'>;

// What someone can undo and redo, as plain data to be kept while the document is closed. It goes with the document that it
// is from and the changes that were made to it, and only one may go on from it at a time.
export interface Session {
  readonly client: number;
  readonly epoch?: number;
  readonly made: number;                 // how many changes of theirs there were
  readonly done: readonly SavedStep[];
  readonly undone: readonly SavedStep[];
}
type SavedStep = Pick<Step, 'changes' | 'before' | 'after' | 'instead'>;

export class Editor<D, S = unknown> extends Editing<D, S> {
  readonly #replica: SharedDocument<D>;
  readonly #epoch: number | undefined;

  constructor(document: D, options: EditorOptions<D> = {}) {
    const { epoch, fits, mayUndo, waits, changes = [], session, shared = (document, replica) => new Replica(document, replica) } = options;
    const client = options.client ?? (session?.epoch === epoch && session && isWhole(session, changes) ? session.client : undefined);
    const replica = shared(document, {
      ...(client !== undefined && { client }), ...(epoch !== undefined && { epoch }), ...(fits && { fits }), ...(mayUndo && { mayUndo }),
      ...(waits !== undefined && { waits }),
    });
    super(replica, options.joinWithin);
    this.#replica = replica;
    this.#epoch = epoch;
    replica.merge(changes);
    if (!session || session.epoch !== epoch) return;
    this.#restore(session, mayUndo);
  }

  // When the interface opens before its history is available, it receives the same
  // changes by merge. Only resume the matching writer, once, before any local edit.
  resume(session: Session): boolean {
    if (this.done.length || this.undone.length || session.client !== this.client || session.epoch !== this.#epoch ||
      (this.version[this.client] ?? 0) !== session.made) return false;
    this.#restore(session);
    return true;
  }

  #restore(session: Session, mayUndo?: ReplicaOptions['mayUndo']): void {
    const replica = this.#replica;
    // Under another number, one's steps are those of somebody else.
    const { version, client: own } = replica;
    const isMine = ({ changes, instead = [] }: SavedStep): boolean => [...changes, ...instead].every(([whose, seq, count]) =>
      seq + count - 1 <= (version[whose] ?? 0) && (whose === own || (mayUndo?.(own, whose) ?? false)));
    const taken = (steps: readonly SavedStep[]): Step[] => steps.filter(isMine).map((step) => ({ ...step, time: -Infinity }));
    this.done.push(...taken(session.done));
    this.undone.push(...taken(session.undone));
  }

  get session(): Session {
    const { client, version } = this.#replica;
    const saved = (steps: readonly Step[]): SavedStep[] => steps.map(({ changes, before, after, instead }) => ({ changes, before, after, ...(instead && { instead }) }));
    return {
      client, ...(this.#epoch !== undefined && { epoch: this.#epoch }), made: version[client] ?? 0,
      done: saved(this.done), undone: saved(this.undone),
    };
  }

  get client(): number {
    return this.#replica.client;
  }

  get version(): Version {
    return this.#replica.version;
  }

  // The document at another version, to be looked at, or as it is, which goes on changing.
  at(version?: Version): Copy<D> {
    return version ? this.#replica.at(version) : this.#replica;
  }

  // For who has worked without hearing of the others, once their changes are here: puts right what each side could not know of the
  // other, such as rows in which both have written their next entries (reuniting.ts). `known` is the version that both had, and
  // `own` are the numbers with which one has written since. One step to undo. `Link` does it.
  reunite(known: Version, own: readonly number[] = [this.client]): void {
    const { version } = this, since = Object.keys(version).map(Number).filter((client) => version[client]! > (known[client] ?? 0));
    const isApart = since.some((client) => own.includes(client)) && since.some((client) => !own.includes(client));
    if (isApart) this.take('edit', () => this.#replica.reunite(known, own));
  }

  // Undoes changes of anyone, as far as `mayUndo` allows it, as one step that can itself be undone. For the version of
  // yesterday that is everything since: `rangesBetween(yesterday, editor.version)`. What others have gone on with stays.
  revert(changes: readonly ChangeRange[]): void {
    const { history } = this.#replica.inside;
    this.take('edit', () => this.#replica.undo(undoable(changes, this.#replica).flatMap((range) => history.each(range))));
  }

  // The changes that someone who has those of `since` is missing. They are plain data.
  changes(since?: Version): Change[] {
    return this.#replica.changes(since);
  }

  // Takes in changes, in any order, known ones included. Returns those that are damaged, or make no sense where they are
  // about: nothing of them is taken over, and nobody else will take them either.
  merge(changes: Iterable<Change>): readonly Refused[] {
    let refused: readonly Refused[] = [];
    this.take('remote', () => {
      const merged = this.#replica.merge(changes);
      ({ refused } = merged);
      return { ops: merged.ops };
    });
    return refused;
  }

  // A change that says only what is known here, so that others need to name no more than that: see `Replica`.
  acknowledge(): Change {
    return this.#replica.acknowledge();
  }

  // Whether changes have come that build on others that have not. Whoever has them all can be asked for `changes(version)`.
  get incomplete(): boolean {
    return this.#replica.incomplete;
  }
}

// To go on with the number that one had, all changes made with it have to be here, and nobody may have made more.
const isWhole = ({ client, made }: Session, changes: readonly Change[]): boolean =>
  made === changes.reduce((most, change) => (change.client === client ? Math.max(most, change.seq + countOf(change) - 1) : most), 0);

// Whatever else is undone, a file stays, for others may have come to use it. And the epoch, which counts as someone who has
// made a change, has done nothing.
function undoable(ranges: readonly ChangeRange[], { inside: { history } }: Pick<SharedDocument<unknown>, 'inside'>): ChangeRange[] {
  return ranges.filter(([client, first]) => history.of(client, first)).flatMap(([client, first, count]) => {
    const kept: ChangeRange[] = [];
    let from = first;
    const upTo = (seq: number): void => void (seq > from && kept.push([client, from, seq - from]));
    for (const { seq, ops } of history.by(client, first - 1, first + count - 1)) {
      if (!ops.every((op) => 'key' in op && op.object === FILES)) continue;
      upTo(seq);
      from = seq + 1;
    }
    upTo(first + count);
    return kept;
  });
}
const FILES = propertyId('', 'media');
