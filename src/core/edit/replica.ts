// One person's copy of a document that several people edit. It takes operations, turns them into changes that can be sent
// to the others, and takes theirs in; whoever has the same changes has the same document, in whatever order they came.
//
//   properties   the last one to set a property wins
//   lists, text  sequences (sequence.ts): everybody's insertions stay, deletions hide
//   order        what is moved in a list stays what it is and gets another slot. The last one to move it wins
//   formatting   as for properties, for each property of each character; what someone types into a stretch while someone
//                else formats it is formatted too
//   undo         switches a change off and everything is as if it had not been made; redo switches it on again
//
// Nothing is kept about what nobody has touched. The document stays the plain data it is; beside it are only the
// sequences and properties that changes have gone to, each found by the id of its object (change.ts). What is hidden or
// overruled is not in the document but kept here, and changes to things inside it still arrive there.
//
// Sequences are ahead of the document: changes only touch the runs concerned, and `#update` then brings the document up
// to date with all of them at once, however many there were.
import { equal } from '../equal.ts';
import { apply, get, type EditOp, type MoveOp, type Op, type Path } from '../document/op.ts';
import { applyDelta, type Delta } from '../text/delta.ts';
import { isRichText, richText, textLength, type RichText } from '../text/text.ts';
import {
  bornId, elementId, opLength, parseId, propertyId,
  type Change, type ChangeOp, type Insertion, type ObjectId, type Version,
} from './change.ts';
import { LIST, TEXT, type Elements, type Formatting, type Piece, type Step } from './elements.ts';
import { BASE, Sequence, type Id, type IdRange, type Run } from './sequence.ts';

// Somewhere a value is: the document, or what is kept of a hidden or overruled part of it.
export interface Holder {
  value: unknown;
}
export interface Location {
  readonly holder: Holder;
  readonly path: Path;
}

export interface Applied {
  readonly change: Change;
  readonly starts: readonly number[];  // the counter of each operation, and the one after the last
  off: boolean;
}

// A value that competes with others for the same place.
export interface Entry extends Holder {
  readonly stamp: Id;
  readonly by?: Applied;       // absent: how the document began
}
interface Register {
  readonly entries: Entry[];   // by stamp
  current: Entry;              // the one in force. Its value is in the document
}

type Formats = ReadonlyMap<string, readonly Entry[]>; // of characters; keys of paragraph properties begin with ¶
interface RunState {
  readonly deletedBy?: readonly Applied[];
  readonly formats?: Formats;
  readonly unshown?: readonly string[];  // keys of formats that the document does not show yet
  readonly slots?: readonly Entry[];     // where an element of a list has been moved to; the values are runs
  readonly element?: ItemRun;            // of such a slot: the element it is for
}
export type ItemRun = Run<RunState>;
interface Mark {
  readonly by: Applied;
  readonly stamp: Id;
  readonly op: FormatOp;
}

// The elements of a list or text, or the rows of a grid.
export interface Order {
  readonly owner: ObjectId;              // the value they are the elements of
  readonly sequence: Sequence<RunState>;
  readonly elements: Elements;
  readonly marks: Map<number, Mark[]>;   // what each client formatted
  readonly moved: Set<ItemRun>;          // elements whose slot may be another now
  readonly wasAbsent: boolean;           // a list that nobody has put anything in is not there
  insertions: number;                    // that are on
}

type SetOp = Extract<ChangeOp, { key: string }>;
type InsertOp = Extract<ChangeOp, { insert: unknown } | { write: unknown } | { add: number }>;
type SlotOp = Extract<ChangeOp, { move: unknown }>;
type DeleteOp = Extract<ChangeOp, { delete: unknown }>;
type FormatOp = Extract<ChangeOp, { format: unknown }>;
export type CellsOp = Extract<ChangeOp, { cells: unknown }>;

// Values with edits of their own (`EditOp`) are up to the application, which gives this to a replica: see
// sheets/edit/cells.ts. Rows and columns are sequences like any other, found under the id of their grid.
export interface Grids {
  axis(grid: ObjectId, key: string): Elements | undefined;             // undefined if it is no grid, or has no such axis
  translate(grid: ObjectId, op: EditOp): Iterable<ChangeOp>;
  write(by: Applied, stamp: Id, op: CellsOp): void;
  settle(op: CellsOp): void;                                           // after something was undone or redone
  update(): void;                                                      // the document, once rows and columns are up to date
  pack(item: unknown): unknown;                                        // something for a list, as plain data to be sent
  unpack(item: unknown): unknown;
}
export interface Host {
  order(object: ObjectId): Order;
  orderIfAny(object: ObjectId): Order | undefined;
  locate(object: ObjectId): Location;
  apply(location: Location, op: Op): void;
}

export interface ReplicaOptions {
  readonly client?: number;              // default: a random one
  readonly grids?: (host: Host) => Grids;
}

const START: Id = [BASE, 0];
const later = (a: Id, b: Id): boolean => a[1] > b[1] || (a[1] === b[1] && a[0] > b[0]);
const NO_TEXT: RichText = richText([]);

export class Replica<D> {
  readonly client: number;
  readonly #origin: D;
  readonly #root: Holder;
  readonly #options: ReplicaOptions;
  readonly #log: Applied[] = [];
  readonly #clients = new Map<number, Applied[]>();
  readonly #waiting = new Map<number, Map<number, Change>>();   // by client and seq
  readonly #orders = new Map<ObjectId, Order>();
  readonly #registers = new Map<ObjectId, Register>();
  readonly #behind = new Set<Order>();                          // the document does not show everything about these yet
  #grids: Grids | undefined;
  #clock = 0;
  #done: Op[] = [];            // what has been done to the document since someone last asked

  constructor(document: D, options: ReplicaOptions | number = {}) {
    this.#options = typeof options === 'number' ? { client: options } : options;
    this.client = this.#options.client ?? newClient();
    this.#origin = document;
    this.#root = { value: document };
    this.#begin();
  }

  #begin(): void {
    this.#grids = this.#options.grids?.({
      order: (object) => this.#order(object),
      orderIfAny: (object) => this.#orders.get(object),
      locate: (object) => this.#locate(object),
      apply: (location, op) => this.#apply(location, op),
    });
  }

  get document(): D {
    return this.#root.value as D;
  }

  get version(): Version {
    return Object.fromEntries([...this.#clients].map(([client, changes]) => [client, changes.length]));
  }

  #known(client: number): number {
    return this.#clients.get(client)?.length ?? 0;
  }

  // The changes someone who has only those of `since` is missing, in an order that can be applied.
  changes(since: Version = {}): Change[] {
    return this.#log.filter(({ change }) => change.seq > (since[change.client] ?? 0)).map(({ change }) => change);
  }

  // ---- making changes ----

  // Applies operations, each to the document as the ones before leave it. If one does not fit, nothing happens. They are
  // asked for one by one, so that whoever gives them can look at the document (and take what was `done`) in between.
  commit(ops: Iterable<Op>): { readonly change: Change; readonly ops: readonly Op[] } {
    const before = this.document, { length } = this.#log;
    try {
      return this.#record((perform) => {
        for (const op of ops) {
          for (const translated of this.#translate(op)) perform(translated);
          this.#update();
        }
      });
    } catch (error) {
      this.#restart(length, before);
      throw error;
    }
  }

  // Switches changes of this client off or back on.
  toggle(changes: readonly number[], off: boolean): { readonly change: Change; readonly ops: readonly Op[] } {
    const known = changes.filter((seq) => seq <= this.#known(this.client));
    return this.#record((perform) => {
      for (const seq of off ? known.toReversed() : known) perform({ undo: seq, off });
      this.#update();
    });
  }

  // A change in which nothing happened is not kept.
  #record(make: (perform: (op: ChangeOp) => void) => void): { change: Change; ops: Op[] } {
    const { [this.client]: own = 0, ...after } = this.version;
    const ops: ChangeOp[] = [], starts = [this.#clock + 1];
    const change: Change = { client: this.client, seq: own + 1, start: this.#clock + 1, after, ops };
    const applied: Applied = { change, starts, off: false };
    make((op) => {
      if (!ops.length) this.#add(applied);
      const stamp: Id = [this.client, this.#clock + 1];
      this.#clock += opLength(op);
      ops.push(op);
      starts.push(this.#clock + 1);
      this.#perform(applied, stamp, op);
    });
    return { change, ops: this.done() };
  }

  // The first so many changes from the beginning again, without what went wrong halfway.
  #restart(length: number, document: D): void {
    const changes = this.#log.slice(0, length).map(({ change }) => change);
    for (const part of [this.#clients, this.#orders, this.#registers, this.#behind]) part.clear();
    this.#log.length = this.#done.length = this.#clock = 0;
    this.#root.value = this.#origin;
    this.#begin();
    this.#mergeAll(changes);
    this.#root.value = document; // equal, and what was made from it can go on being used
    this.#done.length = 0;
  }

  // Takes in the changes of others, which wait until those they build on have come. Returns what they did to the document.
  // If one makes no sense, none of them is taken, nor any that was waiting.
  merge(changes: Iterable<Change>): Op[] {
    const before = this.document, { length } = this.#log;
    try {
      this.#mergeAll(changes);
    } catch (error) {
      this.#waiting.clear();
      this.#restart(length, before);
      throw error;
    }
    return this.done();
  }

  #mergeAll(changes: Iterable<Change>): void {
    for (const change of changes) {
      if (change.seq <= this.#known(change.client)) continue;
      let queue = this.#waiting.get(change.client);
      if (!queue) this.#waiting.set(change.client, (queue = new Map()));
      queue.set(change.seq, change);
    }
    for (let progress = true; progress; ) {
      progress = false;
      for (const [client, queue] of this.#waiting) {
        for (let next: Change | undefined; (next = queue.get(this.#known(client) + 1)) && this.#isReady(next); progress = true) {
          queue.delete(next.seq);
          this.#take(next);
        }
        if (!queue.size) this.#waiting.delete(client);
      }
    }
    this.#update();
  }

  #isReady({ after }: Change): boolean {
    for (const client in after) if (this.#known(Number(client)) < after[client]!) return false;
    return true;
  }

  #take(change: Change): void {
    const starts = [change.start];
    for (const op of change.ops) starts.push(starts.at(-1)! + opLength(op));
    const applied: Applied = { change, starts, off: false };
    this.#add(applied);
    for (const [i, op] of change.ops.entries()) this.#perform(applied, [change.client, starts[i]!], op);
    this.#clock = Math.max(this.#clock, starts.at(-1)! - 1);
  }

  // Whether changes have come that build on others that have not.
  get incomplete(): boolean {
    return this.#waiting.size > 0;
  }

  #add(applied: Applied): void {
    this.#log.push(applied);
    const changes = this.#clients.get(applied.change.client);
    if (changes) changes.push(applied);
    else this.#clients.set(applied.change.client, [applied]);
  }

  // What has been done to the document since this was last asked, or since the last commit, toggle or merge returned it.
  done(): Op[] {
    return this.#done.splice(0);
  }

  // ---- places that last ----

  // Remembers a place, to find it again after changes, here or in someone else's copy. One in text is remembered by the
  // character before it, or after it with side 1.
  anchor({ path, offset }: PlaceIn, side: -1 | 1 = -1): Anchor {
    const object = this.#identify(path);
    if (offset === undefined) return { object };
    const index = side < 0 ? offset - 1 : offset;
    if (index < 0 || index >= textLength(get(this.document, path) as RichText)) return { object, element: null, side };
    return { object, element: this.#orders.get(object)?.sequence.idAt(index) ?? [BASE, index], side };
  }

  // Where it is now; undefined if it is in something that has been deleted. Text deleted around it closes up.
  place({ object, element, side = -1 }: Anchor): PlaceIn | undefined {
    const { holder, path } = this.#locate(object);
    if (holder !== this.#root) return undefined;
    if (element === undefined) return { path };
    const text = get(this.document, path);
    if (!isRichText(text)) return undefined;
    if (!element) return { path, offset: side < 0 ? 0 : textLength(text) };
    const sequence = this.#orders.get(object)?.sequence;
    if (!sequence) return { path, offset: element[1] + (side < 0 ? 1 : 0) };
    const { run, offset } = sequence.find(element);
    return { path, offset: sequence.indexOf(run) + (run.visible ? offset + (side < 0 ? 1 : 0) : 0) };
  }

  // The name of what is at a path, for those who keep something about it, and the other way around.
  identify(path: Path): ObjectId {
    return this.#identify(path);
  }

  // Undefined if it is not in the document now.
  find(object: ObjectId): Path | undefined {
    const { holder, path } = this.#locate(object);
    return holder === this.#root ? path : undefined;
  }

  // Where an element of a list is, or would be if it were there: how many come before it.
  position(object: ObjectId): { readonly index: number; readonly shown: boolean } {
    const parsed = parseId(object);
    if (parsed.type !== 'element' && parsed.type !== 'born') throw new TypeError(`${object} is not in a list`);
    const list = parsed.type === 'element' ? parsed.object : (this.#opOf(parsed.id) as InsertOp).object;
    const id: Id = parsed.type === 'element' ? [BASE, parsed.index] : parsed.id, order = this.#orders.get(list);
    if (!order) return { index: id[1], shown: true };
    const { run, offset } = order.sequence.find(id), shown = whereShown(run), place = shown ?? slotOf(run);
    return { index: order.sequence.indexOf(place) + (shown ? offset : 0), shown: shown !== undefined };
  }

  // The counter of the last operation. What is brought in next gets the one after it.
  get clock(): number {
    return this.#clock;
  }

  // The order of the elements of a value, if anything has happened to it since the beginning.
  sequence(object: ObjectId): Sequence<unknown> | undefined {
    return this.#orders.get(object)?.sequence;
  }

  // ---- from places to identities ----

  #identify(path: Path): ObjectId {
    let id: ObjectId = '';
    let value: unknown = this.document;
    for (const key of path) {
      if (typeof key === 'number' && (Array.isArray(value) || isRichText(value))) id = this.#elementAt(id, key);
      else {
        id = propertyId(id, String(key));
        const current = this.#registers.get(id)?.current;
        if (current?.by) id = bornId(current.stamp);
      }
      value = get(value, [key]);
    }
    return id;
  }

  #elementAt(object: ObjectId, index: number): ObjectId {
    const order = this.#orders.get(object);
    if (!order) return elementId(object, [BASE, index]);
    const { run, offset } = order.sequence.at(index), { client, counter } = elementOf(run);
    return elementId(object, [client, counter + offset]);
  }

  // What one operation comes to. The document stays as it is until all of it is done, so places in it are as they were.
  *#translate(op: Op): Generator<ChangeOp> {
    if ('set' in op) yield* this.#translateSet(op.path, op.set);
    else if ('edit' in op) {
      if (!this.#grids) throw new TypeError(`${op.path.join('/')} cannot be edited without what the application has for it`);
      yield* this.#grids.translate(this.#identify(op.path), op);
    } else {
      const object = this.#identify(op.path), order = this.#order(object);
      if ('delta' in op) yield* this.#translateDelta(object, order, op.delta);
      else if ('move' in op) yield* this.#translateMove(object, order, op);
      else {
        if (op.at < 0 || op.at + op.remove > order.sequence.length) {
          throw new RangeError(`${op.path.join('/')} has no ${op.at}–${op.at + op.remove}`);
        }
        if (op.remove) yield { object, delete: order.sequence.idsAt(op.at, op.remove, elementOf) };
        if (op.insert.length) {
          yield { object, ...order.sequence.gapAt(op.at + op.remove), insert: this.#grids ? op.insert.map(this.#grids.pack) : op.insert };
        }
      }
    }
  }

  *#translateSet(path: Path, value: unknown): Generator<ChangeOp> {
    if (!path.length) throw new TypeError('A document cannot be replaced as a whole');
    const parent = path.slice(0, -1), key = path.at(-1)!, container = get(this.document, parent);
    if (typeof container !== 'object' || container === null) throw new TypeError(`There is nothing at ${parent.join('/')}`);
    if (equal((container as Record<string, unknown>)[key], value)) return;
    if (typeof key === 'number' && Array.isArray(container)) yield* this.#translate({ path: parent, at: key, remove: 1, insert: [value] });
    else if (typeof key === 'number' && isRichText(container)) {
      yield* this.#translate({ path: parent, delta: [{ retain: key }, { delete: 1 }, { insert: value as never }] });
    }
    else yield { object: this.#identify(parent), key: String(key), ...(value !== undefined && { set: value }) };
  }

  *#translateDelta(object: ObjectId, { sequence }: Order, delta: Delta): Generator<ChangeOp> {
    let at = 0, write: Insertion[] = [];
    const written = function* (): Generator<ChangeOp> {
      if (write.length) yield { object, ...sequence.gapAt(at), write };
      write = [];
    };
    for (const item of delta) {
      if ('insert' in item) {
        if (item.insert !== '') write.push(item);
        continue;
      }
      const count = 'delete' in item ? item.delete : item.retain;
      if (!count) continue;
      yield* written();
      if ('delete' in item) yield { object, delete: sequence.idsAt(at, count) };
      else if (item.props || item.paragraph) {
        yield {
          object, format: [sequence.idAt(at), sequence.idAt(at + count - 1)], ...(item.props && { props: item.props }),
          ...(item.paragraph && { paragraph: item.paragraph }),
        };
      }
      at += count;
    }
    if (at > sequence.length) throw new RangeError('The edit goes past the end of the text');
    yield* written();
  }

  *#translateMove(object: ObjectId, { sequence }: Order, { path, move, count, to }: MoveOp): Generator<ChangeOp> {
    if (move < 0 || count < 0 || to < 0 || Math.max(move, to) + count > sequence.length) {
      throw new RangeError(`${path.join('/')} has no ${move}–${move + count} to move to ${to}`);
    }
    if (count && move !== to) {
      yield { object, ...sequence.gapAt(to < move ? to : to + count), move: sequence.idsAt(move, count, elementOf) };
    }
  }

  // ---- from identities to places ----

  #locate(id: ObjectId): Location {
    const parsed = parseId(id);
    if (parsed.type === 'document') return { holder: this.#root, path: [] };
    if (parsed.type === 'property') {
      const register = this.#registers.get(id);
      return register
        ? this.#locateEntry(parsed.object, parsed.key, register, register.entries[0]!)
        : this.#inside(parsed.object, parsed.key);
    }
    if (parsed.type === 'element') return this.#locateElement(parsed.object, [BASE, parsed.index]);
    const op = this.#opOf(parsed.id);
    if ('key' in op) {
      const register = this.#registers.get(propertyId(op.object, op.key))!;
      return this.#locateEntry(op.object, op.key, register, register.entries.find(({ stamp }) => !later(parsed.id, stamp))!);
    }
    if ('insert' in op || 'write' in op) return this.#locateElement(op.object, parsed.id);
    throw new TypeError(`${id} is not a value`);
  }

  #locateEntry(object: ObjectId, key: string, register: Register, entry: Entry): Location {
    return entry === register.current ? this.#inside(object, key) : { holder: entry, path: [] };
  }

  #locateElement(object: ObjectId, element: Id): Location {
    const order = this.#orders.get(object);
    if (!order) return this.#inside(object, element[1]);
    const { run, offset } = order.sequence.find(element), shown = whereShown(run);
    return shown ? this.#inside(object, order.sequence.indexOf(shown) + offset) : { holder: run, path: [offset] };
  }

  #inside(object: ObjectId, key: string | number): Location {
    const { holder, path } = this.#locate(object);
    return { holder, path: [...path, key] };
  }

  #appliedOf([client, counter]: Id): Applied | undefined {
    const changes = this.#clients.get(client);
    return changes?.[lastWhere(changes.length, (i) => changes[i]!.change.start <= counter)];
  }

  #opOf(id: Id): ChangeOp {
    const { change, starts } = this.#appliedOf(id) ?? { starts: [] };
    const op = change?.ops[lastWhere(starts.length, (i) => starts[i]! <= id[1])];
    if (!op) throw new RangeError(`There is no operation ${id.join('.')}`);
    return op;
  }

  // The elements of a list or text, or the rows or columns of a grid, from the first time something happens to them.
  #order(object: ObjectId): Order {
    let order = this.#orders.get(object);
    if (!order) {
      const parsed = parseId(object);
      const axis = parsed.type === 'property' ? this.#grids?.axis(parsed.object, parsed.key) : undefined;
      const { holder, path } = this.#locate(axis && parsed.type === 'property' ? parsed.object : object);
      const value = get(holder.value, path);
      const elements = axis ?? (isRichText(value) ? TEXT : Array.isArray(value) || value === undefined ? LIST : undefined);
      if (!elements) throw new TypeError(`${object} is neither a list nor text`);
      order = {
        owner: axis && parsed.type === 'property' ? parsed.object : object,
        sequence: sequenceOf(value, elements),
        elements, marks: new Map(), moved: new Set(), wasAbsent: value === undefined, insertions: 0,
      };
      this.#orders.set(object, order);
    }
    return order;
  }

  // ---- doing it ----

  // Every change to a value goes through here, whether it is in the document or put away.
  #apply({ holder, path }: Location, op: Op): void {
    const placed: Op = { ...op, path: [...path, ...op.path] };
    holder.value = apply(holder.value, placed);
    if (holder === this.#root) this.#done.push(placed);
  }

  #perform(by: Applied, stamp: Id, op: ChangeOp): void {
    if ('undo' in op) this.#switch(by.change.client, op.undo, op.off);
    else if ('key' in op) this.#set(by, stamp, op);
    else if ('cells' in op) this.#grids!.write(by, stamp, op);
    else {
      const order = this.#order(op.object);
      this.#behind.add(order);
      if ('delete' in op) this.#delete(by, order, op);
      else if ('format' in op) this.#format(by, stamp, order, op);
      else if ('move' in op) this.#move(by, stamp, order, op);
      else this.#insert(by, stamp, order, op);
    }
  }

  #set(by: Applied, stamp: Id, op: SetOp): void {
    const id = propertyId(op.object, op.key);
    let register = this.#registers.get(id);
    if (!register) {
      const beginning: Entry = { stamp: START, value: undefined };
      this.#registers.set(id, (register = { entries: [beginning], current: beginning }));
    }
    addEntry(register.entries, { stamp, by, value: op.set });
    this.#settle(op.object, op.key, register);
  }

  // Puts the value in force into the document, and keeps the one it replaces as it is now.
  #settle(object: ObjectId, key: string, register: Register): void {
    const winner = inForce(register.entries);
    if (winner === register.current) return;
    const location = this.#locate(object);
    register.current.value = get(location.holder.value, [...location.path, key]);
    register.current = winner;
    this.#apply(location, { path: [key], set: winner.value });
    winner.value = undefined;
  }

  #insert(by: Applied, [client, counter]: Id, order: Order, op: InsertOp): void {
    const { sequence, elements, marks } = order;
    const run = sequence.integrate(client, counter, opLength(op), op.after, op.before);
    run.value = 'insert' in op ? (this.#grids ? op.insert.map(this.#grids.unpack) : op.insert)
      : 'write' in op ? applyDelta(NO_TEXT, op.write)
      : elements.blank!(op.add);
    order.insertions++;
    sequence.touch(run);
    // Formatting by people who did not know of these elements yet, of a stretch they now stand in.
    let place: number | undefined;
    for (const [other, theirs] of marks) {
      if (other === client) continue;
      const known = by.change.after[other] ?? 0;
      for (let i = theirs.length - 1; i >= 0 && theirs[i]!.by.change.seq > known; i--) {
        const mark = theirs[i]!, [from, to] = mark.op.format;
        place ??= sequence.orderOf([client, counter]);
        if (sequence.orderOf(from) < place && place < sequence.orderOf(to)) {
          for (const part of [...sequence.covering([client, counter, opLength(op)])]) this.#addFormat(order, part, mark);
        }
      }
    }
  }

  #delete(by: Applied, { sequence, moved }: Order, op: DeleteOp): void {
    for (const range of op.delete) {
      for (const run of sequence.covering(range)) {
        run.state = { ...run.state, deletedBy: [...(run.state?.deletedBy ?? []), by] };
        this.#touch(sequence, moved, run);
      }
    }
  }

  // An element whose place or presence may be another now.
  #touch(sequence: Sequence<RunState>, moved: Set<ItemRun>, run: ItemRun): void {
    if (!run.state?.slots) return sequence.touch(run);
    moved.add(run);
    sequence.revision++;
    for (const { value } of run.state.slots) sequence.touch(value as ItemRun);
  }

  #move(by: Applied, [client, counter]: Id, { sequence, moved }: Order, op: SlotOp): void {
    let slot = counter, after = op.after;
    for (const [owner, first, length] of op.move) {
      for (let i = first; i < first + length; i++, slot++) {
        const [run] = sequence.covering([owner, i, 1]) as Iterable<ItemRun> as [ItemRun];
        const place = sequence.integrate(client, slot, 1, after, op.before);
        place.state = { element: run };
        const slots = [...(run.state?.slots ?? [{ stamp: START, value: run }])];
        addEntry(slots, { stamp: [client, slot], by, value: place });
        run.state = { ...run.state, slots };
        this.#touch(sequence, moved, run);
        after = [client, slot];
      }
    }
  }

  #format(by: Applied, stamp: Id, order: Order, op: FormatOp): void {
    const mark: Mark = { by, stamp, op }, marks = order.marks.get(by.change.client);
    if (marks) marks.push(mark);
    else order.marks.set(by.change.client, [mark]);
    for (const run of order.sequence.between(...op.format)) this.#addFormat(order, run, mark);
  }

  #addFormat(order: Order, run: ItemRun, { by, stamp, op: { props = {}, paragraph = {} } }: Mark): void {
    const { sequence } = order, known = run.state?.formats;
    // What it looked like before anyone formatted it has to be remembered for each property, so a run is divided where
    // that differs, and where only a part of it is paragraph marks.
    const pieces = order.elements.pieces(run.value ?? this.#contentOf(order, run));
    const keysOf = (piece: Piece): string[] =>
      [...Object.keys(props), ...(piece.paragraph ? Object.keys(paragraph).map((key) => `¶${key}`) : [])];
    const birth = (piece: Piece): unknown[] => keysOf(piece).map((key) => (known?.has(key) ? null : [key, valueIn(piece, key)]));
    let rest = run;
    for (let i = 0; i < pieces.length; ) {
      const piece = pieces[i]!, before = birth(piece);
      let length = 0;
      for (; i < pieces.length && equal(birth(pieces[i]!), before); i++) length += pieces[i]!.length;
      const part = rest;
      if (length < part.length) rest = sequence.split(part, length);
      const keys = keysOf(piece);
      if (!keys.length) continue;
      const formats = new Map(known);
      for (const key of keys) {
        const entries = [...(formats.get(key) ?? [{ stamp: START, value: valueIn(piece, key) }])];
        addEntry(entries, { stamp, by, value: valueIn({ props, paragraph }, key) });
        formats.set(key, entries);
      }
      part.state = { ...part.state, formats, unshown: [...(part.state?.unshown ?? []), ...keys] };
      sequence.touch(part);
    }
  }

  #contentOf({ owner, sequence, elements }: Order, run: ItemRun): unknown {
    const { holder, path } = this.#locate(owner), at = sequence.indexOf(run);
    return elements.slice(get(holder.value, path), at, at + run.length);
  }

  // ---- undo ----

  // Only one's own changes, whose undoing and redoing arrive everywhere in the order they were done.
  #switch(client: number, seq: number, off: boolean): void {
    const target = this.#clients.get(client)?.[seq - 1];
    if (!target || target.off === off) return;
    target.off = off;
    for (const [i, op] of target.change.ops.entries()) {
      if ('undo' in op) continue;
      if ('key' in op) this.#settle(op.object, op.key, this.#registers.get(propertyId(op.object, op.key))!);
      else if ('cells' in op) this.#grids!.settle(op);
      else {
        const order = this.#order(op.object), { sequence, moved } = order;
        this.#behind.add(order);
        if ('format' in op) {
          for (const run of sequence.between(...op.format)) {
            const keys = [...(run.state?.formats ?? [])]
              .filter(([, entries]) => entries.some(({ by }) => by === target))
              .map(([key]) => key);
            if (!keys.length) continue;
            run.state = { ...run.state, unshown: [...(run.state?.unshown ?? []), ...keys] };
            sequence.touch(run);
          }
          continue;
        }
        const isInsertion = !('delete' in op || 'move' in op);
        if (isInsertion) order.insertions += off ? -1 : 1;
        const ranges: readonly IdRange[] = 'delete' in op ? op.delete
          : 'move' in op ? op.move
          : [[client, target.starts[i]!, opLength(op)]];
        for (const range of ranges) for (const run of sequence.covering(range)) this.#touch(sequence, moved, run);
      }
    }
  }

  // ---- bringing the document up to date ----

  #update(): void {
    for (const order of this.#behind) this.#updateOrder(order);
    this.#behind.clear();
    this.#grids?.update();
  }

  #updateOrder(order: Order): void {
    const { owner, sequence, elements, moved, wasAbsent } = order;
    const location = this.#locate(owner);
    for (const run of moved) this.#updateSlot(location, sequence, run);
    moved.clear();
    const outside = elements.limit === undefined ? undefined : this.#outside(sequence, elements.limit);

    const value = get(location.holder.value, location.path);
    const steps: Step<unknown>[] = [], shown: ItemRun[] = [];
    for (const { run, index } of sequence.takeTouched()) {
      const there = this.#isThere(run) && !outside?.has(run), formats = formatting(run), step = { run, at: index, count: run.length };
      const element = elementOf(run);
      if (run.visible && !there) {
        const content = elements.slice(value, index, index + run.length);
        element.value = formats ? elements.format(content, run.length, formats) : content;
        steps.push({ ...step, remove: element.value });
      } else if (run.visible) {
        if (formats) steps.push({ ...step, format: formats });
      } else {
        if (formats) run.value = elements.format(run.value, run.length, formats);
        if (there) steps.push({ ...step, insert: element.value });
      }
    }
    for (const step of steps) {
      if ('format' in step) continue;
      const run = step.run as ItemRun, visible = 'insert' in step;
      sequence.setVisible(run, visible);
      if (visible) elementOf(run).value = undefined;
      if (visible) shown.push(run);
    }
    for (const op of elements.ops(steps, value)) this.#apply(location, op);
    for (const run of shown.reverse()) sequence.join(run); // from the end, where a list is cut quickly
    if (wasAbsent && (get(location.holder.value, location.path) === undefined) !== !order.insertions) {
      this.#apply(location, { path: [], set: order.insertions ? [] : undefined });
    }
  }

  // What is moved keeps what it is, so that is told as a move and not as something that went and something that came.
  #updateSlot(location: Location, sequence: Sequence<RunState>, run: ItemRun): void {
    const from = whereShown(run), to = slotOf(run);
    if (!from || from === to || !this.#isThere(to)) return;
    const move = sequence.indexOf(from);
    sequence.setVisible(from, false);
    sequence.setVisible(to, true);
    const at = sequence.indexOf(to);
    if (move !== at) this.#apply(location, { path: [], move, count: 1, to: at });
  }

  // Whether a run should be in the document: someone brought it in, nobody deleted it, and it has not been moved elsewhere.
  #isThere(run: ItemRun): boolean {
    const element = elementOf(run);
    return !this.#appliedOf([element.client, element.counter])?.off &&
      (element.state?.deletedBy ?? []).every(({ off }) => off) && slotOf(element) === run;
  }

  // Only so many rows fit in a sheet. The runs that come after them are kept outside, until there is room again.
  #outside(sequence: Sequence<RunState>, limit: number): Set<ItemRun> {
    const outside = new Set<ItemRun>();
    let excess = sequence.length - limit;
    for (const run of sequence.runs('touched')) excess += (this.#isThere(run) ? run.length : 0) - (run.visible ? run.length : 0);
    for (let run = sequence.previous(undefined); run && !run.visible; run = sequence.previous(run)) {
      if (!run.touched && this.#isThere(run)) excess += run.length;
    }
    for (let run = sequence.previous(undefined); run; run = sequence.previous(run)) {
      if (!this.#isThere(run)) continue;
      if (excess <= 0 && run.visible && !run.touched) break;
      if (excess > 0 && excess < run.length) run = sequence.split(run, run.length - excess); // and then the part before it
      if (excess > 0) outside.add(run);
      sequence.touch(run);
      excess -= run.length;
    }
    return outside;
  }
}

// Where there is only so much room, as for the rows of a sheet, the elements go on without end behind it. So there are
// always some to come up when others are deleted, and they are the same for everyone.
const ENDLESS = 2 ** 40;

function sequenceOf(value: unknown, { length, limit, blank, split }: Elements): Sequence<RunState> {
  if (limit === undefined) return new Sequence(length(value), split);
  const sequence = new Sequence<RunState>(ENDLESS, split), rest = sequence.split(sequence.previous(undefined)!, limit);
  sequence.setVisible(rest, false);
  rest.value = blank!(rest.length);
  return sequence;
}

// The run of the element that a run in a list shows, which is another one if it has been moved.
const elementOf = <R extends Run<unknown>>(run: R): R => (run.state as RunState | undefined)?.element as R | undefined ?? run;
// The run where an element belongs, and the one where the document has it, if it does.
const slotOf = (run: ItemRun): ItemRun => (run.state?.slots ? (inForce(run.state.slots).value as ItemRun) : run);
const whereShown = (run: ItemRun): ItemRun | undefined =>
  (run.visible ? run : (run.state?.slots?.find(({ value }) => (value as ItemRun).visible)?.value as ItemRun | undefined));

// The formatting in force that the document does not show yet.
function formatting(run: ItemRun): Formatting | undefined {
  if (!run.state?.unshown) return undefined;
  const { unshown, ...state } = run.state;
  run.state = state;
  const props: Record<string, unknown> = {}, paragraph: Record<string, unknown> = {};
  for (const key of unshown) {
    const value = inForce(state.formats!.get(key)!).value ?? null;
    if (key.startsWith('¶')) paragraph[key.slice(1)] = value;
    else props[key] = value;
  }
  return { props, paragraph };
}

// Something in the document, or an offset in it if it is text.
export interface PlaceIn {
  readonly path: Path;
  readonly offset?: number;
}

// The same, surviving changes. In text it is beside an element, or at one of the ends (null).
export interface Anchor {
  readonly object: ObjectId;
  readonly element?: Id | null;
  readonly side?: -1 | 1;
}

// Random, for there is no one to hand them out. 0 is the document as it began.
export function newClient(): number {
  const [high, low] = crypto.getRandomValues(new Uint32Array(2));
  return (high! & 0xfffff) * 2 ** 32 + low! || 1;
}

export function addEntry(entries: Entry[], entry: Entry): void {
  let at = entries.length;
  while (at > 0 && later(entries[at - 1]!.stamp, entry.stamp)) at--;
  entries.splice(at, 0, entry);
}

export const inForce = (entries: readonly Entry[]): Entry => entries.findLast(({ by }) => !by?.off)!;

const valueIn = ({ props, paragraph }: { readonly props: object; readonly paragraph?: object }, key: string): unknown =>
  key.startsWith('¶') ? (paragraph as Record<string, unknown>)[key.slice(1)] : (props as Record<string, unknown>)[key];

// The last index for which something holds that holds up to some point; -1 if it never does.
function lastWhere(length: number, holds: (index: number) => boolean): number {
  let low = 0, high = length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (holds(middle)) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
