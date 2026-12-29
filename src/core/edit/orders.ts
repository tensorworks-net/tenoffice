// The lists and texts of a document, and the rows and columns of its grids: all of them are sequences (sequence.ts). Here is what
// operations do to those. The document says nothing of it until its replica brings it up to date with all that is `behind`.
import { get } from '../document/op.ts';
import { equal } from '../equal.ts';
import { isRichText } from '../text/text.ts';
import { opLength, parseId, type BringOp, type ChangeOp, type ObjectId } from './change.ts';
import { LIST, TEXT, written, type Piece as Look } from './elements.ts';
import type { Grids } from './grids.ts';
import type { Applied, History } from './history.ts';
import type { Names } from './names.ts';
import type { Id, IdRange, Sequence } from './sequence.ts';
import {
  addBrought, addEntry, birthOf, byState, elementOf, lookAround, Marks, PLACE, sequenceOf, slotOf, START, withFormat, withUnshown,
  type DeleteOp, type FormatOp, type InsertOp, type ItemRun, type Mark, type NextStates, type Order, type RunState, type SlotOp,
} from './state.ts';
import { typing, type Writing } from './typing.ts';

// What of a replica they have to do with. Each may be another one later.
interface Around {
  readonly names: () => Names;
  readonly history: () => History;
  readonly grids: () => Grids | undefined;
}
export type OrderOp = InsertOp | DeleteOp | FormatOp | SlotOp | BringOp;

export class Orders {
  readonly all = new Map<ObjectId, Order>();
  readonly behind = new Set<Order>();
  readonly #around: Around;

  constructor(around: Around) {
    this.#around = around;
  }

  get #names(): Names { return this.#around.names(); }
  get #history(): History { return this.#around.history(); }
  get #grids(): Grids | undefined { return this.#around.grids(); }

  // The elements of a list or text, or the rows or columns of a grid, from the first time something happens to them.
  of(object: ObjectId): Order {
    let order = this.all.get(object);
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
      this.all.set(object, order);
    }
    return order;
  }

  perform(by: Applied, id: Id, op: OrderOp): void {
    const order = this.of(op.object);
    this.behind.add(order);
    if ('delete' in op) this.#delete(by, order, op);
    else if ('format' in op) this.#format(by, id, order, op);
    else if ('move' in op) this.#move(by, id, order, op);
    else if ('bring' in op) this.#bring(by, id, order, op);
    else this.#insert(id, order, op, by);
  }

  // Letters behind the last ones that somebody typed. `op` is the one with which they began, `isNew` whether something came between.
  type([client, counter]: Id, op: Writing, letters: string, isNew: boolean): void {
    const order = this.of(op.object), { sequence, elements } = order, last: Id = [client, counter - 1];
    this.behind.add(order);
    const run = isNew || this.#newMarks(order, client).length ? undefined : sequence.growing(last);
    const value = run && elements.typed?.(run.value, letters);
    if (value) sequence.grow(run, letters.length, value);
    else this.#insert([client, counter], order, typing(op, last, letters));
  }

  // One of the operations of a change is on now, or off.
  settle(target: Applied, index: number, op: OrderOp): void {
    const order = this.of(op.object), { sequence, moved } = order;
    this.behind.add(order);
    if ('bring' in op) {
      order.isRearranged = true;
      return;
    }
    if ('format' in op) {
      const becomes = withUnshown(target);
      for (const { run } of sequence.between(op.format)) {
        const state = becomes(run.state);
        if (!state) continue;
        run.state = state;
        sequence.touch(run);
      }
      return;
    }
    const isInsertion = !('delete' in op || 'move' in op);
    if (isInsertion) order.insertions += target.off ? -1 : 1;
    const ranges: readonly IdRange[] = 'delete' in op ? op.delete
      : 'move' in op ? op.move
      : [[target.client, this.#history.startsOf(target)[index]!, opLength(op) + target.count - 1]];
    for (const range of ranges) for (const run of sequence.covering(range)) this.#touch(sequence, moved, run);
  }

  #insert([client, counter]: Id, order: Order, op: InsertOp, by?: Applied): void {
    const { sequence, elements } = order;
    // A replacement is written after the letters it deletes. Only this very change
    // counts, so the answer is the same however others' edits reached us.
    const replacing = !!(by && 'write' in op && op.after && sequence.find(op.after).run.state?.deletedBy?.includes(by));
    const run = sequence.integrate(client, counter, opLength(op), op.after, op.before, replacing);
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

  // Whether a run should be in the document: someone brought it in, nobody deleted it, and it has not been moved elsewhere.
  isThere(run: ItemRun): boolean {
    const element = elementOf(run);
    return !element.state?.isPlace && !this.#history.appliedOf([element.client, element.counter])?.off &&
      (element.state?.deletedBy ?? []).every(({ off }) => off) && slotOf(element) === run;
  }

  // Only so many rows fit in a sheet. The runs that come after them are kept outside, until there is room again.
  outside(sequence: Sequence<RunState>, limit: number): Set<ItemRun> {
    const outside = new Set<ItemRun>();
    let excess = sequence.length - limit;
    for (const run of sequence.runs('touched')) excess += (this.isThere(run) ? run.length : 0) - (run.visible ? run.length : 0);
    for (let run = sequence.previous(undefined); run && !run.visible; run = sequence.previous(run)) {
      if (!run.touched && this.isThere(run)) excess += run.length;
    }
    for (let run = sequence.previous(undefined); run; run = sequence.previous(run)) {
      if (!this.isThere(run)) continue;
      if (excess <= 0 && run.visible && !run.touched) break;
      if (excess > 0 && excess < run.length) run = sequence.split(run, run.length - excess); // and then the part before it
      if (excess > 0) outside.add(run);
      sequence.touch(run);
      excess -= run.length;
    }
    return outside;
  }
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
