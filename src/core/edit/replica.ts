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
import { applyAll, get, samePath, type Op, type Path } from '../document/op.ts';
import { isRichText, textLength, type RichText } from '../text/text.ts';
import { opLength, parseId, propertyId, type BringOp, type Change, type ChangeOp, type ChangeRange, type ObjectId, type Version } from './change.ts';
import { isId, malformedOp, misfit, misfitOp, type Past, type Place, type Refused } from './check.ts';
import { LIST, TEXT, written, type Piece as Look, type Step } from './elements.ts';
import type { Grids, Host, Location } from './grids.ts';
import { History, newsOf, type Applied } from './history.ts';
import { Inbox, type Piece } from './inbox.ts';
import { Names } from './names.ts';
import { PIECE, piecesOf, undoingsOf, weightOf } from './pieces.ts';
import { BASE, type Id, type IdRange, type Sequence } from './sequence.ts';
import {
  addBrought, addEntry, birthOf, byState, elementOf, inForce, lookAround, Marks, PLACE, sequenceOf, slotOf, START, unshownFormats, whereShown, withFormat, withUnshown,
  type DeleteOp, type Entry, type FormatOp, type Holder, type InsertOp, type ItemRun, type Mark, type NextStates,
  type Order, type Register, type RunState, type SetOp, type SlotOp,
} from './state.ts';
import { paragraphsAgain, sidesFrom } from './reuniting.ts';
import { takingBack } from './taking-back.ts';
import { translate, type Source } from './translate.ts';
import { typing, writingOf } from './typing.ts';

export interface ReplicaOptions {
  readonly client?: number;              // default: a random one. Never one that has been used, but for going on with its changes
  // A number for the document that all start from. Changes that people make to another one, such as the same before its
  // history was shortened, are refused then.
  readonly epoch?: number;
  // Whether a value may be put somewhere, for what an application cannot do without: a number where it needs a list is a
  // good change to a replica. It may go by nothing but what it is given, or people will not refuse the same changes.
  readonly fits?: (place: Place, value: unknown) => boolean;
  // Whether somebody may undo what somebody else has done, by their client numbers: a server that puts back what a stranger
  // did, say. Default: nobody. Like `fits`, it has to be the same for everyone, and at all times.
  readonly mayUndo?: (who: number, whose: number) => boolean;
  // Whether changes that build on others which are not here are kept until those come, which is the default. A server that is
  // sent everything in order has no use for that, and somebody could fill it with such ones: then they are refused.
  readonly waits?: boolean;
  readonly piece?: number;               // what a change may weigh before there is another one (pieces.ts). For tests
  readonly grids?: (host: Host) => Grids;
}

// The changes that something has become, none if there was nothing to do, and what it did to the document.
export interface Made {
  readonly changes: readonly Change[];
  readonly ops: readonly Op[];
}

// `instead`: if something of it has stayed. To do it all again is to switch these off, and there are none if everything has.
export interface Undone extends Made {
  readonly instead?: readonly ChangeRange[];
}

export interface Inside {
  readonly orders: ReadonlyMap<ObjectId, Order>;
  readonly registers: ReadonlyMap<ObjectId, Register>;
  readonly history: History;
  readonly grids: Grids | undefined;
}

export class Replica<D> {
  readonly client: number;
  readonly #origin: D;
  readonly #root: Holder;
  readonly #options: ReplicaOptions;
  readonly #piece: number;
  readonly #orders = new Map<ObjectId, Order>();
  readonly #registers = new Map<ObjectId, Register>();
  readonly #behind = new Set<Order>();                          // the document does not show everything about these yet
  readonly #names: Names;
  readonly #inbox: Inbox;
  readonly #past: Past = {
    history: () => this.#history,
    kindOf: (object) => this.#names.kindOf(object),
    isInText: (object) => this.#names.isInText(object),
    order: (object) => this.#order(object),
    misfitCells: (op) => this.#grids!.misfit(op),
    placeOf: (object) => this.#names.placeOf(object),
    fits: (place, value) => this.#options.fits?.(place, value) ?? true,
    mayUndo: (who, whose) => this.#options.mayUndo?.(who, whose) ?? false,
  };
  readonly #source: Source = {
    document: () => this.document,
    identify: (path) => this.#names.identify(path),
    order: (object) => this.#order(object),
    grids: () => this.#grids,
  };
  #history: History;
  #grids: Grids | undefined;
  #waiting: { holder: Holder; readonly ops: Op[] }; // while the document is brought up to date: what is still to be done to it
  #done: Op[] = [];            // what has been done to the document since someone last asked

  constructor(document: D, options: ReplicaOptions | number = {}) {
    this.#options = typeof options === 'number' ? { client: options } : options;
    this.client = this.#options.client ?? newClient();
    this.#piece = this.#options.piece ?? PIECE;
    this.#origin = document;
    this.#root = { value: document };
    this.#waiting = { holder: this.#root, ops: [] };
    this.#names = new Names({
      root: this.#root, orders: this.#orders, registers: this.#registers, history: () => this.#history, grids: () => this.#grids,
    });
    this.#history = new History(this.#options.epoch);
    this.#inbox = new Inbox(this.#options.epoch);
    this.#begin();
  }

  #begin(): void {
    this.#grids = this.#options.grids?.({
      order: (object) => this.#order(object),
      orderIfAny: (object) => this.#orders.get(object),
      locate: (object) => this.#names.locate(object),
      apply: (location, op) => this.#apply(location, op),
    });
  }

  get document(): D {
    return this.#root.value as D;
  }

  get version(): Version {
    return this.#history.version;
  }

  // The changes that someone who has only those of `since` is missing, or only some of them: up to another version.
  changes(since: Version = {}, upTo?: Version): Change[] {
    return this.#history.between(since, upTo);
  }

  // A copy that only knows the changes of a version: the document as it was then. It is for looking at.
  at(version: Version): Replica<D> {
    const copy = new Replica(this.#origin, { ...this.#options, client: this.client });
    copy.merge(this.changes({}, version));
    return copy;
  }

  // What is behind the document, for those who say how it came about (versions.ts).
  get inside(): Inside {
    return { orders: this.#orders, registers: this.#registers, history: this.#history, grids: this.#grids };
  }

  // ---- making changes ----

  // Applies operations, each to the document as the ones before leave it. If one does not fit, nothing happens. They are
  // asked for one by one, so that whoever gives them can look at the document (and take what was `done`) in between.
  commit(ops: Iterable<Op>): Made {
    return this.#whole(() => this.#record((perform) => {
      for (const op of ops) {
        for (const translated of translate(op, this.#source)) perform(translated);
        this.#update();
      }
    }));
  }

  // For who comes back after working without hearing of the others (reuniting.ts): `known` is what both sides had, `own` are the numbers with
  // which one has written since.
  reunite(known: Version, own: readonly number[] = [this.client]): Made {
    const { inside } = this;
    return this.commit(paragraphsAgain({ inside, sideOf: sidesFrom(known, own), document: () => this.document, find: (object) => this.find(object) }));
  }

  // Undoes some steps, each of which was done at once, but for what others have gone on with (taking-back.ts).
  undo(steps: readonly (readonly ChangeRange[])[]): Undone {
    const { off, rest, isAll } = takingBack(steps, this.inside, (object) => this.find(object)), made = this.#switch(off, true, rest);
    return { ...made, ...(!isAll && { instead: made.changes.map(({ client, seq }): ChangeRange => [client, seq, 1]) }) };
  }

  // Switches changes off or back on, whatever others have built on them.
  toggle(changes: readonly ChangeRange[], off: boolean): Made {
    return this.#switch(changes, off);
  }

  #switch(changes: readonly ChangeRange[], off: boolean, others: readonly ChangeOp[] = []): Made {
    return this.#whole(() => this.#record((perform) => {
      const pieces = [...undoingsOf(changes, this.#history, this.#piece)];
      for (const undo of off ? pieces.reverse() : pieces) perform({ undo, off }, this.#piece); // the last one first, as it was not there yet
      for (const op of others) perform(op);
      this.#update();
    }));
  }

  // A change that does nothing but know of all there is here. Whoever builds on it has to name only this one, and not the last
  // of each of the fifty who are writing at the moment: something for a server to do now and then.
  acknowledge(): Change {
    const history = this.#history, { client } = this;
    const change: Change = { client, seq: history.known(client) + 1, after: history.newsFor(client), ops: [] };
    history.add(change);
    return change;
  }

  // Otherwise a change in which nothing happened is not kept. A large one is several.
  #record(make: (perform: (op: ChangeOp, weight?: number) => void) => void): Made {
    const history = this.#history, { client } = this, changes: Change[] = [];
    let ops: ChangeOp[] = [], applied: Applied | undefined, counter = this.nextCounter, full = 0;
    const perform = (op: ChangeOp, weight: number): void => {
      if (applied && full + weight > this.#piece) [ops, applied, full] = [[], undefined, 0];
      const change: Change = applied ? changes.at(-1)! : { client, seq: history.known(client) + 1, after: history.newsFor(client), ops };
      const reason = misfitOp(op, counter, change, this.#past);
      if (reason) throw new TypeError(reason);
      if (!applied) {
        applied = history.add(change);
        changes.push(change);
      }
      ops.push(op);
      this.#perform(applied, [client, counter], op);
      counter += opLength(op);
      full += weight;
    };
    make((op, weight) => {
      // Nobody else would take it, nor anything that is done after it.
      if (malformedOp(op)) throw new TypeError(`${'object' in op ? op.object : 'Undoing'} would get something that cannot be sent to others`);
      if (weight !== undefined) perform(op, weight);
      else for (const piece of piecesOf(op, [client, counter], this.#piece)) perform(piece, weightOf(piece));
    });
    if (changes.length === 1) history.fold(changes[0]!);
    return { changes, ops: this.done() };
  }

  // If something goes wrong halfway, everything is made from the beginning again without it.
  #whole<T>(act: () => T): T {
    const { document } = this, done = [...this.#done];
    this.#history.mark();
    try {
      return act();
    } catch (error) {
      if (this.#history.marked) {
        this.#beginAgain(this.#history.between({}, this.#history.marked));
        this.#root.value = document; // equal, and what was made from it can go on being used
      }
      this.#done = done;
      throw error;
    }
  }

  #beginAgain(changes: readonly Change[]): void {
    for (const part of [this.#orders, this.#registers, this.#behind]) part.clear();
    this.#waiting.ops.length = 0;
    this.#history = new History(this.#options.epoch);
    this.#root.value = this.#origin;
    this.#begin();
    const inbox = new Inbox(this.#options.epoch);
    inbox.hold(changes);
    for (let piece; (piece = inbox.next(this.#history, [])); ) this.#take(piece);
    this.#update();
  }

  // Takes in the changes of others, which wait until those they build on have come. Returns what they did to the document,
  // and those that make no sense, with nothing of them taken over. Everybody refuses the same ones.
  merge(changes: Iterable<Change>): { readonly ops: readonly Op[]; readonly refused: readonly Refused[] } {
    const refused = this.#inbox.receive(changes, this.#history);
    try {
      this.#whole(() => {
        try {
          for (let piece; (piece = this.#next(refused)); ) this.#take(piece);
          this.#update();
        } catch (error) {
          this.#inbox.hold(this.#history.between(this.#history.marked ?? this.version));
          throw error;
        }
      });
    } catch {
      // Something is wrong with one of them that shows only when it is done. Taken one by one, it shows with which.
      for (let piece: Piece | undefined; (piece = this.#next(refused)); ) {
        const { change } = piece, take = piece;
        try {
          this.#whole(() => {
            this.#take(take);
            this.#update();
          });
        } catch (error) {
          refused.push({ change, reason: String(error) });
        }
      }
    }
    if (this.#options.waits === false) refused.push(...this.#inbox.empty());
    return { ops: this.done(), refused };
  }

  // What has come and can be taken in now. Of what is only one more letter nothing has to be asked.
  #next(refused: Refused[]): Piece | undefined {
    for (let piece; (piece = this.#inbox.next(this.#history, refused)); ) {
      const letter = piece.from ? undefined : this.#history.letterOf(piece.change);
      if (letter !== undefined) return { change: { ...piece.change, typed: letter }, from: 1, to: 2, news: newsOf(piece.change.after) };
      const reason = piece.from ? undefined : misfit(piece.change, this.#past);
      if (!reason) return piece;
      refused.push({ change: piece.change, reason });
    }
    return undefined;
  }

  #take(piece: Piece): void {
    if (piece.from) return this.#type(piece);
    const { change } = piece, applied = this.#history.add(change), starts = this.#history.startsOf(applied);
    for (const [i, op] of change.ops.entries()) {
      const reason = i ? misfitOp(op, starts[i]!, change, this.#past) : undefined; // for what the ones before it have brought in
      if (reason) throw new TypeError(reason);
      this.#perform(applied, [change.client, starts[i]!], op);
    }
  }

  // Letters behind the last one that somebody typed.
  #type({ change: { client, ops, typed }, from, to, news }: Piece): void {
    const op = writingOf(ops)!, letters = typed!.slice(from - 1, to - 1), { counter, isNew } = this.#history.type(client, letters, news);
    const order = this.#order(op.object), { sequence, elements } = order, last: Id = [client, counter - 1];
    this.#behind.add(order);
    const run = isNew || this.#newMarks(order, client).length ? undefined : sequence.growing(last), value = run && elements.typed?.(run.value, letters);
    if (value) sequence.grow(run, letters.length, value);
    else this.#insert([client, counter], order, typing(op, last, letters) as InsertOp);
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
    const object = this.#names.identify(path);
    if (offset === undefined) return { object };
    const index = side < 0 ? offset - 1 : offset;
    if (index < 0 || index >= textLength(get(this.document, path) as RichText)) return { object, element: null, side };
    return { object, element: this.#orders.get(object)?.sequence.idAt(index) ?? [BASE, index], side };
  }

  // Where it is now. Undefined if it is in something that has been deleted, or has not come yet, or if whoever sent it sent
  // nonsense. Text deleted around it closes up.
  place({ object, element, side = -1 }: Anchor): PlaceIn | undefined {
    const path = this.find(object);
    if (!path || element === undefined) return path && { path };
    const text = get(this.document, path);
    if (!isRichText(text)) return undefined;
    if (!element) return { path, offset: side < 0 ? 0 : textLength(text) };
    if (!isId(element)) return undefined;
    const sequence = this.#orders.get(object)?.sequence, [client, counter] = element;
    if (!sequence) return client === BASE && counter < textLength(text) ? { path, offset: counter + (side < 0 ? 1 : 0) } : undefined;
    if (!sequence.has([client, counter, 1])) return undefined;
    const { run, offset } = sequence.find(element);
    return { path, offset: sequence.indexOf(run) + (run.visible ? offset + (side < 0 ? 1 : 0) : 0) };
  }

  // The name of what is at a path, for those who keep something about it, and the other way around.
  identify(path: Path): ObjectId {
    return this.#names.identify(path);
  }

  // Undefined if it is not in the document now.
  find(object: ObjectId): Path | undefined {
    const location = this.#names.locateIfKnown(object);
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

  // The elements of a list or text, or the rows or columns of a grid, from the first time something happens to them.
  #order(object: ObjectId): Order {
    let order = this.#orders.get(object);
    if (!order) {
      const parsed = parseId(object);
      const axis = parsed.type === 'property' ? this.#grids?.axis(parsed.object, parsed.key) : undefined;
      const { holder, path } = this.#names.locate(axis && parsed.type === 'property' ? parsed.object : object);
      const value = get(holder.value, path);
      const isList = Array.isArray(value) || (value === undefined && this.#names.kindOf(object) === 'nothing');
      const elements = axis ?? (isRichText(value) ? TEXT : isList ? LIST : undefined);
      if (!elements) throw new TypeError(`${object} is neither a list nor text`);
      order = {
        owner: axis && parsed.type === 'property' ? parsed.object : object,
        sequence: sequenceOf(value, elements),
        elements, marks: new Marks(), moved: new Set(), brought: [], isRearranged: false, wasAbsent: value === undefined, insertions: 0,
      };
      this.#orders.set(object, order);
    }
    return order;
  }

  // ---- doing it ----

  // Every change to a value goes through here, whether it is in the document or put away.
  #apply(location: Location, op: Op): void {
    this.#applyLater(location, op);
    this.#catchUp();
  }

  // Those about parts that have nothing to do with each other, such as the cells of a table, are done together.
  #applyLater({ holder, path }: Location, op: Op): void {
    const placed: Op = { ...op, path: [...path, ...op.path] };
    this.#meet(holder, placed.path);
    this.#waiting.holder = holder;
    this.#waiting.ops.push(placed);
    if (holder === this.#root) this.#done.push(placed);
  }

  // What is somewhere, now that all is done that may have to do with it.
  #valueAt({ holder, path }: Location): unknown {
    this.#meet(holder, path);
    return get(holder.value, path);
  }

  // Of paths that are as long as each other none is within another. Only the last may be the same.
  #meet(holder: Holder, path: Path): void {
    const last = this.#waiting.ops.at(-1);
    if (last && (this.#waiting.holder !== holder || last.path.length !== path.length || samePath(last.path, path))) this.#catchUp();
  }

  #catchUp(): void {
    const { holder, ops } = this.#waiting;
    if (ops.length) holder.value = applyAll(holder.value, ops.splice(0));
  }

  #perform(by: Applied, id: Id, op: ChangeOp): void {
    if ('undo' in op) for (const changed of this.#history.switch(by, op)) this.#settleAll(changed);
    else if ('key' in op) this.#set(by, id, op);
    else if ('cells' in op || 'carry' in op) this.#grids!.write(by, id, op);
    else {
      const order = this.#order(op.object);
      this.#behind.add(order);
      if ('delete' in op) this.#delete(by, order, op);
      else if ('format' in op) this.#format(by, id, order, op);
      else if ('move' in op) this.#move(by, id, order, op);
      else if ('bring' in op) this.#bring(by, id, order, op);
      else this.#insert(id, order, op);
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
    const location = this.#names.locate(object);
    register.current.value = get(location.holder.value, [...location.path, key]);
    register.current = winner;
    this.#apply(location, { path: [key], set: winner.value });
    winner.value = undefined;
  }

  #insert([client, counter]: Id, order: Order, op: InsertOp): void {
    const { sequence, elements } = order;
    const run = sequence.integrate(client, counter, opLength(op), op.after, op.before);
    run.value = 'insert' in op ? (this.#grids ? op.insert.map(this.#grids.unpack) : op.insert)
      : 'write' in op ? written(op.write)
      : elements.blank!(op.add);
    order.insertions++;
    sequence.touch(run);
    if (op.after && op.before) this.#blend(order, run, sequence.find(op.after).run.state, sequence.find(op.before).run.state);
    // Formatting by people who did not know of these elements yet, of a stretch they now stand in.
    const marks = this.#newMarks(order, client), place = marks.length ? sequence.orderOf([client, counter]) : 0;
    for (const mark of marks) if (isWithin(sequence, mark.op.format, place)) {
      const content = this.#contentOf(order);
      for (const part of [...sequence.covering([client, counter, opLength(op)])]) this.#addFormat(order, part, mark, content(part));
    }
  }

  // Gives what is written the look of what is around it, as `lookAround` has it.
  #blend({ sequence, elements }: Order, run: ItemRun, left: RunState | undefined, right: RunState | undefined): void {
    if (!left?.formats || !right?.formats) return;
    const history = this.#history, { client } = run;
    const isKnown = (by: Applied): boolean => by.client === client || by.seq <= history.knownTo(client, by.client);
    for (const piece of elements.pieces(run.value)) {
      const part = run;
      if (piece.length < part.length) run = sequence.split(part, piece.length);
      part.state = lookAround(left, right, piece, isKnown);
      if (part.state && part.state !== left) history.remember(client, part.state.formats!.size);
    }
  }

  // What others have formatted and someone did not know of when they made their last change.
  #newMarks({ marks }: Order, client: number): readonly Mark[] {
    return marks.newTo(client, (other) => this.#history.knownTo(client, other));
  }

  #delete(by: Applied, { sequence, moved }: Order, op: DeleteOp): void {
    const deleted = byState((state): RunState => {
      this.#history.remember(by.client, 1);
      return { ...state, deletedBy: [...(state?.deletedBy ?? []), by] };
    });
    for (const range of op.delete) {
      for (const run of sequence.covering(range)) {
        run.state = deleted(run.state);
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

  #bring(by: Applied, place: Id, order: Order, { after, before, bring: [behind, last] }: BringOp): void {
    const run = order.sequence.integrate(...place, 1, after, before);
    run.value = { insert: ' ' };           // it can be formatted along with what is around it
    run.state = PLACE;
    addBrought(order.brought, { place, by, after: behind, last });
    order.isRearranged = true;
  }

  #format(by: Applied, id: Id, order: Order, op: FormatOp): void {
    const mark: Mark = { by, id, op };
    order.marks.add(mark);
    const content = this.#contentOf(order), next: NextStates = new Map();
    for (const { run, index } of order.sequence.between(op.format)) this.#addFormat(order, run, mark, content(run, index), next);
  }

  #addFormat({ sequence, elements }: Order, run: ItemRun, mark: Mark, content: unknown, next: NextStates = new Map()): void {
    // What it looked like before anyone formatted it has to be remembered for each property, so a run is divided where
    // that differs, and where only a part of it is paragraph marks.
    const { state } = run, pieces = elements.pieces(content), birth = (piece: Look): readonly unknown[] => birthOf(state, piece, mark.op);
    let rest = run;
    for (let i = 0; i < pieces.length; ) {
      const piece = pieces[i]!, before = birth(piece);
      let length = 0;
      do length += pieces[i++]!.length; while (i < pieces.length && equal(birth(pieces[i]!), before));
      const part = rest;
      if (length < part.length) rest = sequence.split(part, length);
      if (!before.length) continue;
      let becomes = next.get(state);
      if (!becomes || !equal(becomes.birth, before)) {
        next.set(state, (becomes = { birth: before, to: withFormat(state, piece, mark) }));
        this.#history.remember(mark.by.client, before.length);
      }
      part.state = becomes.to;
      sequence.touch(part);
    }
  }

  // Of a run, hidden or not, that is or would be at an index.
  #contentOf({ owner, sequence, elements }: Order): (run: ItemRun, at?: number) => unknown {
    const { holder, path } = this.#names.locate(owner), value = get(holder.value, path);
    return (run, at) => {
      if (run.value !== undefined) return run.value;
      at ??= sequence.indexOf(run);
      return elements.slice(value, at, at + run.length);
    };
  }

  // ---- undo ----

  // Everything that a change, or a stretch of them, is about, now that it is on or off.
  #settleAll(target: Applied): void {
    for (const [i, op] of target.ops.entries()) {
      if ('undo' in op) continue;
      if ('key' in op) this.#settle(op.object, op.key, this.#registers.get(propertyId(op.object, op.key))!);
      else if ('cells' in op || 'carry' in op) this.#grids!.settle(op);
      else {
        const order = this.#order(op.object), { sequence, moved } = order;
        this.#behind.add(order);
        if ('bring' in op) {
          order.isRearranged = true;
          continue;
        }
        if ('format' in op) {
          const becomes = withUnshown(target);
          for (const { run } of sequence.between(op.format)) {
            const state = becomes(run.state);
            if (!state) continue;
            run.state = state;
            sequence.touch(run);
          }
          continue;
        }
        const isInsertion = !('delete' in op || 'move' in op);
        if (isInsertion) order.insertions += target.off ? -1 : 1;
        const ranges: readonly IdRange[] = 'delete' in op ? op.delete
          : 'move' in op ? op.move
          : [[target.client, this.#history.startsOf(target)[i]!, opLength(op) + target.count - 1]];
        for (const range of ranges) for (const run of sequence.covering(range)) this.#touch(sequence, moved, run);
      }
    }
  }

  // ---- bringing the document up to date ----

  #update(): void {
    for (const order of this.#behind) this.#updateOrder(order);
    this.#catchUp();
    this.#behind.clear();
    this.#grids?.update();
  }

  #updateOrder(order: Order): void {
    const { owner, sequence, elements, moved, wasAbsent } = order;
    const location = this.#names.locate(owner);
    for (const run of moved) this.#updateSlot(location, sequence, run);
    moved.clear();
    if (order.isRearranged) for (const move of sequence.arrange(order.brought.filter(({ by }) => !by.off))) this.#apply(location, { path: [], ...move });
    order.isRearranged = false;
    const outside = elements.limit === undefined ? undefined : this.#outside(sequence, elements.limit);

    if (elements.limit !== undefined) this.#catchUp(); // rows and columns are two orders of one grid, and other sheets may come between them
    const value = this.#valueAt(location);
    const steps: Step<unknown>[] = [], shown: ItemRun[] = [], formatting = unshownFormats();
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
    for (const op of elements.ops(steps, value)) this.#applyLater(location, op);
    for (const run of shown.reverse()) sequence.join(run); // from the end, where a list is cut quickly
    if (wasAbsent && (this.#valueAt(location) === undefined) !== !order.insertions) {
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
    return !element.state?.isPlace && !this.#history.appliedOf([element.client, element.counter])?.off &&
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

// Whether a place, as `orderOf` has it, is between the two elements of one of these pairs.
function isWithin(sequence: Sequence<unknown>, pairs: readonly Id[], place: number): boolean {
  let low = 0, high = pairs.length / 2;    // how many begin before it
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sequence.orderOf(pairs[middle * 2]!) < place) low = middle + 1;
    else high = middle;
  }
  return low > 0 && place < sequence.orderOf(pairs[low * 2 - 1]!);
}
