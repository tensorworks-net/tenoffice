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
import { apply, get, type Op, type Path } from '../document/op.ts';
import { applyDelta } from '../text/delta.ts';
import { isRichText, richText, textLength, type RichText } from '../text/text.ts';
import {
  bornId, elementId, isPlainObject, opLength, parseId, propertyId,
  type Change, type ChangeOp, type ObjectId, type Version,
} from './change.ts';
import { malformedOp, misfit, misfitOp, type Kind, type Past, type Refused } from './check.ts';
import { LIST, TEXT, type Elements, type Piece, type Step } from './elements.ts';
import type { Grids, Host, Location } from './grids.ts';
import { History, type Applied } from './history.ts';
import { Inbox } from './inbox.ts';
import { BASE, type Id, type IdRange, type Sequence } from './sequence.ts';
import {
  addEntry, elementOf, formatting, inForce, sequenceOf, slotOf, START, valueIn, whereShown,
  type CellsOp, type DeleteOp, type Entry, type FormatOp, type Holder, type InsertOp, type ItemRun, type Mark,
  type Order, type Register, type RunState, type SetOp, type SlotOp,
} from './state.ts';
import { translate, type Source } from './translate.ts';

export interface ReplicaOptions {
  readonly client?: number;              // default: a random one. Never one that has been used, but for going on with its changes
  // A number for the document that all start from. Changes that people make to another one, such as the same before its
  // history was shortened, are refused then.
  readonly epoch?: number;
  readonly grids?: (host: Host) => Grids;
}

const NO_TEXT: RichText = richText([]);

export class Replica<D> {
  readonly client: number;
  readonly #origin: D;
  readonly #root: Holder;
  readonly #options: ReplicaOptions;
  readonly #orders = new Map<ObjectId, Order>();
  readonly #registers = new Map<ObjectId, Register>();
  readonly #behind = new Set<Order>();                          // the document does not show everything about these yet
  readonly #inbox: Inbox;
  readonly #past: Past = {
    history: () => this.#history,
    kindOf: (object) => this.#kindOf(object),
    isInText: (object) => this.#isInText(object),
    order: (object) => this.#order(object),
    misfitCells: (op) => this.#grids!.misfit(op),
  };
  readonly #source: Source = {
    document: () => this.document,
    identify: (path) => this.#identify(path),
    order: (object) => this.#order(object),
    grids: () => this.#grids,
  };
  #history: History;
  #grids: Grids | undefined;
  #done: Op[] = [];            // what has been done to the document since someone last asked

  constructor(document: D, options: ReplicaOptions | number = {}) {
    this.#options = typeof options === 'number' ? { client: options } : options;
    this.client = this.#options.client ?? newClient();
    this.#origin = document;
    this.#root = { value: document };
    this.#history = new History(this.#options.epoch);
    this.#inbox = new Inbox(this.#options.epoch);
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
    return this.#history.version;
  }

  // The changes someone who has only those of `since` is missing, in an order that can be applied.
  changes(since: Version = {}): Change[] {
    return this.#history.since(since);
  }

  // ---- making changes ----

  // Applies operations, each to the document as the ones before leave it. If one does not fit, nothing happens. They are
  // asked for one by one, so that whoever gives them can look at the document (and take what was `done`) in between.
  commit(ops: Iterable<Op>): { readonly change: Change; readonly ops: readonly Op[] } {
    return this.#whole(() => this.#record((perform) => {
      for (const op of ops) {
        for (const translated of translate(op, this.#source)) perform(translated);
        this.#update();
      }
    }));
  }

  // Switches changes of this client off or back on.
  toggle(changes: readonly number[], off: boolean): { readonly change: Change; readonly ops: readonly Op[] } {
    const known = changes.filter((seq) => seq <= this.#history.known(this.client));
    return this.#record((perform) => {
      for (const seq of off ? known.toReversed() : known) perform({ undo: seq, off });
      this.#update();
    });
  }

  // A change in which nothing happened is not kept.
  #record(make: (perform: (op: ChangeOp) => void) => void): { change: Change; ops: Op[] } {
    const history = this.#history, ops: ChangeOp[] = [], seq = history.known(this.client) + 1, start = history.endOf(this.client, seq - 1) + 1;
    const change: Change = { client: this.client, seq, start, time: history.time + 1, after: history.newsFor(this.client), ops };
    let applied: Applied | undefined, counter = start;
    make((op) => {
      // Nobody else would take it, nor anything that is done after it.
      if (malformedOp(op)) throw new TypeError(`This cannot be sent to others: ${Object.keys(op).join(', ')} of ${'object' in op ? op.object : 'a change'}`);
      const reason = misfitOp(op, counter, change, this.#past);
      if (reason) throw new TypeError(reason);
      applied ??= history.add(change);
      ops.push(op);
      this.#perform(applied, [this.client, counter], op);
      counter += opLength(op);
    });
    return { change, ops: this.done() };
  }

  // If something goes wrong halfway, everything is made from the beginning again without it.
  #whole<T>(act: () => T): T {
    const { document } = this, { length } = this.#history, done = [...this.#done];
    try {
      return act();
    } catch (error) {
      if (this.#history.length > length) {
        const changes = this.#history.first(length);
        for (const part of [this.#orders, this.#registers, this.#behind]) part.clear();
        this.#history = new History(this.#options.epoch);
        this.#root.value = this.#origin;
        this.#begin();
        for (const change of changes) this.#take(change);
        this.#update();
        this.#root.value = document; // equal, and what was made from it can go on being used
      }
      this.#done = done;
      throw error;
    }
  }

  // Takes in the changes of others, which wait until those they build on have come. Returns what they did to the document,
  // and those that make no sense, with nothing of them taken over. Everybody refuses the same ones.
  merge(changes: Iterable<Change>): { readonly ops: readonly Op[]; readonly refused: readonly Refused[] } {
    const { length } = this.#history, refused = this.#inbox.receive(changes, this.#history);
    try {
      this.#whole(() => {
        try {
          for (const change of this.#ready(refused)) this.#take(change);
          this.#update();
        } catch (error) {
          this.#inbox.hold(this.#history.first(Infinity).slice(length));
          throw error;
        }
      });
    } catch {
      // Something is wrong with one of them that shows only when it is done. Taken one by one, it shows with which.
      for (const change of this.#ready(refused)) {
        try {
          this.#whole(() => {
            this.#take(change);
            this.#update();
          });
        } catch (error) {
          refused.push({ change, reason: String(error) });
        }
      }
    }
    return { ops: this.done(), refused };
  }

  *#ready(refused: Refused[]): Generator<Change> {
    for (const change of this.#inbox.ready(() => this.#history)) {
      const reason = misfit(change, this.#past);
      if (reason) refused.push({ change, reason });
      else yield change;
    }
  }


  #take(change: Change): void {
    const applied = this.#history.add(change), starts = this.#history.startsOf(change);
    for (const [i, op] of change.ops.entries()) {
      const reason = i ? misfitOp(op, starts[i]!, change, this.#past) : undefined; // for what the ones before it have brought in
      if (reason) throw new TypeError(reason);
      this.#perform(applied, [change.client, starts[i]!], op);
    }
  }

  #kindOf(object: ObjectId): Kind | undefined {
    const order = this.#orders.get(object), parsed = parseId(object), location = this.#locateIfKnown(object);
    if (order) return order.elements === TEXT ? 'text' : order.elements === LIST ? 'list' : 'rows';
    if (!location) return undefined;
    const value = get(location.holder.value, location.path);
    if (isRichText(value)) return 'text';
    if (Array.isArray(value)) return 'list';
    if (isPlainObject(value)) return 'object';
    if (value !== undefined && typeof value !== 'function') return typeof value === 'object' && !(value instanceof Uint8Array) && this.#grids ? 'grid' : 'value';
    // What is not there may come: a list in a property that is absent, or the rows of a grid.
    const around = parsed.type === 'property' ? this.#kindOf(parsed.object) : undefined;
    if (around === 'grid' && parsed.type === 'property') return this.#grids!.axis(parsed.object, parsed.key) && 'rows';
    return around === 'object' || around === 'text' ? 'nothing' : undefined;
  }

  #isInText(object: ObjectId): boolean {
    const parsed = parseId(object);
    if (parsed.type === 'element') return this.#kindOf(parsed.object) === 'text';
    return parsed.type === 'born' && 'write' in this.#history.opOf(parsed.id);
  }

  // Whether changes have come that build on others that have not.
  get incomplete(): boolean {
    return !this.#inbox.isEmpty;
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

  // Where it is now. Undefined if it is in something that has been deleted, or has not come yet. Text deleted around it
  // closes up.
  place({ object, element, side = -1 }: Anchor): PlaceIn | undefined {
    const path = this.find(object);
    if (!path || element === undefined) return path && { path };
    const text = get(this.document, path);
    if (!isRichText(text)) return undefined;
    if (!element) return { path, offset: side < 0 ? 0 : textLength(text) };
    const sequence = this.#orders.get(object)?.sequence, [client, counter] = element;
    if (!sequence) return client === BASE && counter < textLength(text) ? { path, offset: counter + (side < 0 ? 1 : 0) } : undefined;
    if (!sequence.has([client, counter, 1])) return undefined;
    const { run, offset } = sequence.find(element);
    return { path, offset: sequence.indexOf(run) + (run.visible ? offset + (side < 0 ? 1 : 0) : 0) };
  }

  // The name of what is at a path, for those who keep something about it, and the other way around.
  identify(path: Path): ObjectId {
    return this.#identify(path);
  }

  // Undefined if it is not in the document now.
  find(object: ObjectId): Path | undefined {
    const location = this.#locateIfKnown(object);
    return location?.holder === this.#root ? location.path : undefined;
  }

  // Where an element of a list is, or would be if it were there: how many come before it.
  position(object: ObjectId): { readonly index: number; readonly shown: boolean } {
    const parsed = parseId(object);
    if (parsed.type !== 'element' && parsed.type !== 'born') throw new TypeError(`${object} is not in a list`);
    const list = parsed.type === 'element' ? parsed.object : (this.#history.opOf(parsed.id) as InsertOp).object;
    const id: Id = parsed.type === 'element' ? [BASE, parsed.index] : parsed.id, order = this.#orders.get(list);
    if (!order) return { index: id[1], shown: true };
    const { run, offset } = order.sequence.find(id), shown = whereShown(run), place = shown ?? slotOf(run);
    return { index: order.sequence.indexOf(place) + (shown ? offset : 0), shown: shown !== undefined };
  }

  // The counter that the next thing that is brought in here will have.
  get nextCounter(): number {
    return this.#history.endOf(this.client, this.#history.known(this.client)) + 1;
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
        if (current?.by) id = bornId(current.id);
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
    const op = this.#history.opOf(parsed.id);
    if ('key' in op) {
      const register = this.#registers.get(propertyId(op.object, op.key))!;
      return this.#locateEntry(op.object, op.key, register, register.entries.find(({ id: [client, counter] }) => client === parsed.id[0] && counter === parsed.id[1])!);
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

  // What a stranger names may be nothing at all.
  #locateIfKnown(object: ObjectId): Location | undefined {
    try {
      return this.#locate(object);
    } catch {
      return undefined;
    }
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

  #perform(by: Applied, id: Id, op: ChangeOp): void {
    if ('undo' in op) this.#switch(by.change.client, op.undo, op.off);
    else if ('key' in op) this.#set(by, id, op);
    else if ('cells' in op) this.#grids!.write(by, id, op);
    else {
      const order = this.#order(op.object);
      this.#behind.add(order);
      if ('delete' in op) this.#delete(by, order, op);
      else if ('format' in op) this.#format(by, id, order, op);
      else if ('move' in op) this.#move(by, id, order, op);
      else this.#insert(by, id, order, op);
    }
  }

  #set(by: Applied, id: Id, op: SetOp): void {
    const property = propertyId(op.object, op.key);
    let register = this.#registers.get(property);
    if (!register) {
      const beginning: Entry = { id: START, value: undefined };
      this.#registers.set(property, (register = { entries: [beginning], current: beginning }));
    }
    addEntry(register.entries, { id, by, value: op.set });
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
      const known = this.#history.knownBy(by.change, other);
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
        const slots = [...(run.state?.slots ?? [{ id: START, value: run }])];
        addEntry(slots, { id: [client, slot], by, value: place });
        run.state = { ...run.state, slots };
        this.#touch(sequence, moved, run);
        after = [client, slot];
      }
    }
  }

  #format(by: Applied, id: Id, order: Order, op: FormatOp): void {
    const mark: Mark = { by, id, op }, marks = order.marks.get(by.change.client);
    if (marks) marks.push(mark);
    else order.marks.set(by.change.client, [mark]);
    for (const run of order.sequence.between(...op.format)) this.#addFormat(order, run, mark);
  }

  #addFormat(order: Order, run: ItemRun, { by, id, op: { props = {}, paragraph = {} } }: Mark): void {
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
        const entries = [...(formats.get(key) ?? [{ id: START, value: valueIn(piece, key) }])];
        addEntry(entries, { id, by, value: valueIn({ props, paragraph }, key) });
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
    const target = this.#history.of(client, seq);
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
          : [[client, this.#history.startsOf(target.change)[i]!, opLength(op)]];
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
    return !this.#history.appliedOf([element.client, element.counter])?.off &&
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
