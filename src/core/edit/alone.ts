// A document that nobody else is editing: `editAlone(document)` has what `Editing` has, and is a sixth of what an editor for
// several people is to load. Here it is always the last step that is undone, so each only has to know what takes it back.
//
// There are no changes to send or to store, only the document. To share it later, store it and open that with `collab`.
import { applyAll, mapPath, mapPosition, type Op } from '../document/op.ts';
import type { ChangeRange } from './change.ts';
import { Editing, type Subject } from './editing.ts';
import { doesSomething, inverse } from './inverse.ts';
import type { PlaceIn } from './replica.ts';

export interface AloneOptions {
  readonly joinWithin?: number;            // milliseconds between edits that become one step. Default 1000
  // Where a place is after an operation, or undefined if it is gone, for what is in it besides `path` and `offset`: any texts,
  // such as the ranges of a sheet.
  readonly follow?: <P extends PlaceIn>(place: P, op: Op) => P | undefined;
}

export const editAlone = <D, S = unknown>(document: D, { joinWithin, follow }: AloneOptions = {}): Editing<D, S> =>
  new Editing(new Alone(document, follow), joinWithin);

interface Done {
  readonly ops: readonly Op[];
  readonly back: readonly Op[];            // what takes them back
  readonly undoes?: Done;
}
interface Anchor {
  readonly place: PlaceIn;
  readonly at: number;                     // how much had been done by then
}

class Alone<D> implements Subject<D> {
  #document: D;
  readonly #follow: AloneOptions['follow'];
  readonly #all: Done[] = [];              // in the order in which it was done
  readonly #last: Done[] = [];             // to each change, by its number: that it was made, undone, made again

  constructor(document: D, follow: AloneOptions['follow']) {
    this.#document = document;
    this.#follow = follow;
  }

  get document(): D {
    return this.#document;
  }

  commit(ops: Iterable<Op>): ReturnType<Subject<D>['commit']> {
    const all: Op[] = [], back: Op[] = [];
    this.#document = applyAll(this.#document, [...ops], (found, op) => {
      if (!doesSomething(found, op)) return;
      all.push(op);
      back.push(inverse(found, op));
    });
    if (!all.length) return { changes: [], ops: [] };
    const done: Done = { ops: all, back: back.reverse() };
    this.#all.push(done);
    return { changes: [{ client: 1, seq: this.#last.push(done) }], ops: all };
  }

  undo(steps: readonly (readonly ChangeRange[])[]): ReturnType<Subject<D>['undo']> {
    return this.toggle(steps.flat(), true);
  }

  toggle(changes: readonly ChangeRange[], off: boolean): ReturnType<Subject<D>['toggle']> {
    const which = changes.flatMap(([, first, count]) => Array.from({ length: count }, (_, i) => first + i - 1));
    const ops = (off ? which.reverse() : which).flatMap((i) => {
      const undoes = this.#last[i]!, done: Done = { ops: undoes.back, back: undoes.ops, undoes };
      this.#all.push(done);
      return (this.#last[i] = done).ops;
    });
    this.#document = applyAll(this.#document, ops);
    return { changes: [], ops };
  }

  anchor(place: PlaceIn): Anchor {
    const own = Object.entries(place).filter(([key, value]) => key === 'path' || key === 'offset' || typeof value === 'string');
    return { place: Object.fromEntries(own) as unknown as PlaceIn, at: this.#all.length };
  }

  place(anchor: unknown): PlaceIn | undefined {
    const { place, at } = anchor as Anchor, since: Done[] = [];
    // What has been undone since is as if it had not happened, and what was deleted for a while is where it was.
    for (const done of this.#all.slice(at)) {
      const undone = done.undoes ? since.lastIndexOf(done.undoes) : -1;
      if (undone < 0) since.push(done);
      else since.splice(undone, 1);
    }
    let now: PlaceIn | undefined = place;
    for (const { ops } of since) for (const op of ops) now = now && after(now, op, this.#follow);
    return now;
  }
}

function after<P extends PlaceIn>(place: P, op: Op, follow: AloneOptions['follow']): P | undefined {
  const { path, offset } = place, within = offset === undefined ? path.length - 1 : path.length; // of a text: that, too
  // Something else is there now.
  if ('set' in op && op.path.length <= within && op.path.every((key, i) => key === path[i])) return undefined;
  const moved = offset === undefined ? { path: mapPath(path, op) } : mapPosition({ path, offset }, op, -1);
  if (!moved?.path) return undefined;
  const now = moved.path === path && (!('offset' in moved) || moved.offset === offset) ? place : { ...place, ...moved };
  return follow ? follow(now, op) : now;
}
