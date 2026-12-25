// One person's copy of a document that several people edit. It takes operations, turns them into changes that can be sent
// to the others, and takes theirs in; whoever has the same changes has the same document, in whatever order they came.
//
//   properties   the last one to set a property wins
//   lists, text  sequences (sequence.ts): everybody's insertions stay, deletions hide
//   formatting   as for properties, for each property of each character; what someone types into a stretch while someone
//                else formats it is formatted too
//   undo         switches a change off and everything is as if it had not been made; redo switches it on again
//
// Nothing is kept about what nobody has touched. The document stays the plain data it is; beside it are only the
// sequences and properties that changes have gone to, each found by the id of its object (change.ts). What is hidden or
// overruled is not in the document but kept here, and changes to things inside it still arrive there.
import { equal } from '../equal.ts';
import { apply, applyAll, get, type Op, type Path } from '../document/op.ts';
import { sliceText, toDelta, type DeltaItem, type Patch } from '../text/delta.ts';
import { isParagraph, isRichText, textLength, type RichText } from '../text/text.ts';
import {
  bornId, elementId, opLength, parseId, propertyId, insertionLength,
  type Change, type ChangeOp, type ObjectId, type Version,
} from './change.ts';
import { BASE, Sequence, type Id, type IdRange, type Run } from './sequence.ts';

// Somewhere a value is: the document, or what is kept of a hidden or overruled part of it.
interface Holder {
  value: unknown;
}
interface Location {
  readonly holder: Holder;
  readonly path: Path;
}

interface Applied {
  readonly change: Change;
  off: boolean;
}

// A value that competes with others for the same place. The one in force has its value in the document.
interface Entry extends Holder {
  readonly stamp: Id;
  readonly by?: Applied;       // absent: how the document began
}
interface Register {
  readonly entries: Entry[];   // by stamp
  current: Entry;
}

type Formats = ReadonlyMap<string, readonly Entry[]>; // of characters; keys of paragraph properties begin with ¶
interface RunState {
  readonly deletedBy?: readonly Applied[];
  readonly formats?: Formats;
}
type TextRun = Run<RunState>;
interface FormatMark {
  readonly by: Applied;
  readonly stamp: Id;
  readonly op: FormatOp;
}

type SetOp = Extract<ChangeOp, { key: string }>;
type InsertOp = Extract<ChangeOp, { insert: unknown } | { write: unknown }>;
type DeleteOp = Extract<ChangeOp, { delete: unknown }>;
type FormatOp = Extract<ChangeOp, { format: unknown }>;

const START: Id = [BASE, 0];
const later = (a: Id, b: Id): boolean => a[1] > b[1] || (a[1] === b[1] && a[0] > b[0]);

export class Replica<D> {
  readonly client: number;
  readonly #root: Holder;
  readonly #log: Applied[] = [];
  readonly #clients = new Map<number, Applied[]>();
  readonly #sequences = new Map<ObjectId, Sequence<RunState>>();
  readonly #registers = new Map<ObjectId, Register>();
  readonly #marks = new Map<ObjectId, FormatMark[]>();
  readonly #waiting: Change[] = [];
  #clock = 0;
  #done: Op[] = [];            // what has been done to the document since the caller last asked

  constructor(document: D, client: number = newClient()) {
    this.#root = { value: document };
    this.client = client;
  }

  get document(): D {
    return this.#root.value as D;
  }

  get version(): Version {
    return Object.fromEntries([...this.#clients].map(([client, changes]) => [client, changes.length]));
  }

  // The changes someone who has only those of `since` is missing, in an order that can be applied.
  changes(since: Version = {}): Change[] {
    return this.#log.filter(({ change }) => change.seq > (since[change.client] ?? 0)).map(({ change }) => change);
  }

  // ---- making changes ----

  // Applies operations, each to the document as the ones before leave it. If one does not fit, nothing happens.
  commit(ops: readonly Op[]): { readonly change: Change; readonly ops: readonly Op[] } {
    applyAll(this.document, ops);
    return this.#record((perform) => {
      for (const op of ops) for (const translated of this.#translate(op)) perform(translated);
    });
  }

  // Switches changes of this client off or back on.
  toggle(changes: readonly number[], off: boolean): { readonly change: Change; readonly ops: readonly Op[] } {
    return this.#record((perform) => {
      for (const seq of off ? changes.toReversed() : changes) perform({ undo: seq, off });
    });
  }

  #record(make: (perform: (op: ChangeOp) => void) => void): { change: Change; ops: Op[] } {
    const { [this.client]: own = 0, ...after } = this.version;
    const ops: ChangeOp[] = [];
    const change: Change = { client: this.client, seq: own + 1, start: this.#clock + 1, after, ops };
    const applied: Applied = { change, off: false };
    this.#add(applied);
    make((op) => {
      const stamp: Id = [this.client, this.#clock + 1];
      this.#clock += opLength(op);
      ops.push(op);
      this.#perform(applied, stamp, op);
    });
    return { change, ops: this.#takeDone() };
  }

  // Takes in the changes of others. Returns what they did to the document.
  merge(changes: readonly Change[]): Op[] {
    this.#waiting.push(...changes);
    for (let progress = true; progress; ) {
      progress = false;
      for (const change of this.#waiting.splice(0)) {
        const known = this.#clients.get(change.client)?.length ?? 0;
        if (change.seq <= known) continue;
        const ready = change.seq === known + 1 && Object.entries(change.after).every(([client, seq]) => (this.#clients.get(Number(client))?.length ?? 0) >= seq);
        if (!ready) {
          this.#waiting.push(change);
          continue;
        }
        progress = true;
        const applied: Applied = { change, off: false };
        this.#add(applied);
        let counter = change.start;
        for (const op of change.ops) {
          this.#perform(applied, [change.client, counter], op);
          counter += opLength(op);
        }
        this.#clock = Math.max(this.#clock, counter - 1);
      }
    }
    return this.#takeDone();
  }

  // Whether changes have come that build on others that have not.
  get incomplete(): boolean {
    return this.#waiting.length > 0;
  }

  #add(applied: Applied): void {
    this.#log.push(applied);
    const changes = this.#clients.get(applied.change.client);
    if (changes) changes.push(applied);
    else this.#clients.set(applied.change.client, [applied]);
  }

  #takeDone(): Op[] {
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
    return { object, element: this.#sequences.get(object)?.idAt(index) ?? [BASE, index], side };
  }

  // Where it is now; undefined if it is in something that has been deleted. Text deleted around it closes up.
  place({ object, element, side = -1 }: Anchor): PlaceIn | undefined {
    const { holder, path } = this.#locate(object);
    if (holder !== this.#root) return undefined;
    if (element === undefined) return { path };
    const text = get(this.document, path);
    if (!isRichText(text)) return undefined;
    if (!element) return { path, offset: side < 0 ? 0 : textLength(text) };
    const sequence = this.#sequences.get(object);
    if (!sequence) return { path, offset: element[1] + (side < 0 ? 1 : 0) };
    const { run, offset } = sequence.find(element);
    return { path, offset: sequence.indexOf(run) + (run.visible ? offset + (side < 0 ? 1 : 0) : 0) };
  }

  // ---- from places to identities ----

  #identify(path: Path): ObjectId {
    let id: ObjectId = '';
    let value: unknown = this.document;
    for (const key of path) {
      if (typeof key === 'number' && (Array.isArray(value) || isRichText(value))) id = elementId(id, this.#sequences.get(id)?.idAt(key) ?? [BASE, key]);
      else {
        id = propertyId(id, String(key));
        const current = this.#registers.get(id)?.current;
        if (current?.by) id = bornId(current.stamp);
      }
      value = get(value, [key]);
    }
    return id;
  }

  // What one operation comes to. Each is performed before the next is made, which refers to the outcome.
  *#translate(op: Op): Generator<ChangeOp> {
    if ('set' in op) {
      if (!op.path.length) throw new TypeError('A document cannot be replaced as a whole');
      const parent = op.path.slice(0, -1), key = op.path.at(-1)!;
      const container = get(this.document, parent);
      if (typeof key === 'number' && Array.isArray(container)) yield* this.#translate({ path: parent, at: key, remove: 1, insert: [op.set] });
      else if (typeof key === 'number' && isRichText(container)) yield* this.#translate({ path: parent, delta: [{ retain: key }, { delete: 1 }, { insert: op.set as never }] });
      else if (!equal((container as Record<string, unknown>)[key], op.set)) yield { object: this.#identify(parent), key: String(key), ...(op.set !== undefined && { set: op.set }) };
      return;
    }
    if ('edit' in op) throw new TypeError('Edits of this kind of value cannot be shared yet');

    const object = this.#identify(op.path);
    const sequence = this.#sequence(object);
    if ('delta' in op) {
      let at = 0;
      for (const item of op.delta) {
        if ('delete' in item) {
          if (item.delete) yield { object, delete: sequence.idsAt(at, item.delete) };
        } else if ('retain' in item) {
          if (item.retain && (item.props || item.paragraph)) {
            yield { object, format: [sequence.idAt(at), sequence.idAt(at + item.retain - 1)], ...(item.props && { props: item.props }), ...(item.paragraph && { paragraph: item.paragraph }) };
          }
          at += item.retain;
        } else if (item.insert !== '') {
          yield { object, ...sequence.gapAt(at), write: [item] };
          at += insertionLength([item]);
        }
      }
      return;
    }
    if (op.remove) yield { object, delete: sequence.idsAt(op.at, op.remove) };
    if (op.insert.length) yield { object, ...sequence.gapAt(op.at), insert: op.insert };
  }

  // ---- from identities to places ----

  #locate(id: ObjectId): Location {
    const parsed = parseId(id);
    if (parsed.type === 'document') return { holder: this.#root, path: [] };
    if (parsed.type === 'property') {
      const register = this.#registers.get(id);
      return register ? this.#locateEntry(parsed.object, parsed.key, register, register.entries[0]!) : this.#inside(parsed.object, parsed.key);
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
    const sequence = this.#sequences.get(object);
    if (!sequence) return this.#inside(object, element[1]);
    const { run, offset } = sequence.find(element);
    return run.visible ? this.#inside(object, sequence.indexOf(run) + offset) : { holder: run, path: [offset] };
  }

  #inside(object: ObjectId, key: string | number): Location {
    const { holder, path } = this.#locate(object);
    return { holder, path: [...path, key] };
  }

  #valueOf(object: ObjectId): unknown {
    const { holder, path } = this.#locate(object);
    return get(holder.value, path);
  }

  #appliedOf([client, counter]: Id): Applied | undefined {
    const changes = this.#clients.get(client);
    if (!changes) return undefined;
    let low = 0, high = changes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (changes[middle]!.change.start <= counter) low = middle + 1;
      else high = middle;
    }
    return changes[low - 1];
  }

  #opOf(id: Id): ChangeOp {
    const change = this.#appliedOf(id)?.change;
    let counter = change?.start ?? 0;
    for (const op of change?.ops ?? []) {
      counter += opLength(op);
      if (id[1] < counter) return op;
    }
    throw new RangeError(`There is no operation ${id.join('.')}`);
  }

  // The sequence of a list or text, from the first time something happens to it.
  #sequence(object: ObjectId): Sequence<RunState> {
    let sequence = this.#sequences.get(object);
    if (!sequence) {
      const value = this.#valueOf(object);
      if (isRichText(value)) sequence = new Sequence(textLength(value), splitText);
      else if (Array.isArray(value) || value === undefined) sequence = new Sequence((value ?? []).length, splitList);
      else throw new TypeError(`${object} is neither a list nor text`);
      this.#sequences.set(object, sequence);
    }
    return sequence;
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
    else if ('delete' in op) this.#delete(by, op);
    else if ('format' in op) this.#format(by, stamp, op);
    else this.#insert(by, stamp, op);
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

  #insert(by: Applied, [client, counter]: Id, op: InsertOp): void {
    const sequence = this.#sequence(op.object);
    const run = sequence.integrate(client, counter, opLength(op), op.after, op.before);
    const at = sequence.indexOf(run);
    if ('write' in op) {
      this.#apply(this.#locate(op.object), { path: [], delta: [{ retain: at }, ...op.write] });
      // Formatting by people who did not know of this text yet, of a stretch it now stands in.
      const marks = this.#marks.get(op.object)?.filter((mark) => mark.by.change.client !== client && mark.by.change.seq > (by.change.after[mark.by.change.client] ?? 0));
      if (marks?.length) {
        const order = sequence.orderOf([client, counter]);
        for (const mark of marks) {
          const [from, to] = mark.op.format;
          if (sequence.orderOf(from) < order && order < sequence.orderOf(to)) for (const part of [...sequence.covering([client, counter, run.length])]) this.#addFormat(sequence, part, mark);
        }
        return;
      }
    } else this.#apply(this.#locate(op.object), { path: [], at, remove: 0, insert: op.insert });
    sequence.join(run);
  }

  #delete(by: Applied, op: DeleteOp): void {
    const sequence = this.#sequence(op.object);
    for (const range of op.delete) {
      for (const run of sequence.covering(range)) {
        run.state = { ...run.state, deletedBy: [...(run.state?.deletedBy ?? []), by] };
        this.#show(op.object, sequence, run);
      }
    }
  }

  // Makes a run visible or not, according to who brought it in and who deleted it, and what of that is undone.
  #show(object: ObjectId, sequence: Sequence<RunState>, run: TextRun): void {
    const by = this.#appliedOf([run.client, run.counter]);
    if (by) {
      // Typing has joined what came in with several changes.
      const { start, ops } = by.change;
      const end = ops.reduce((sum, op) => sum + opLength(op), start);
      if (run.counter + run.length > end) this.#show(object, sequence, sequence.split(run, end - run.counter));
    }
    const visible = !by?.off && (run.state?.deletedBy ?? []).every(({ off }) => off);
    if (visible === run.visible) return;
    const location = this.#locate(object);
    const at = sequence.indexOf(run), { length } = run;
    const text = get(location.holder.value, location.path);
    if (isRichText(text)) {
      if (visible) this.#apply(location, { path: [], delta: [{ retain: at }, ...toDelta(run.value as RichText)] });
      else {
        run.value = sliceText(text, at, at + length);
        this.#apply(location, { path: [], delta: [{ retain: at }, { delete: length }] });
      }
    } else if (visible) this.#apply(location, { path: [], at, remove: 0, insert: run.value as unknown[] });
    else {
      run.value = (text as unknown[]).slice(at, at + length);
      this.#apply(location, { path: [], at, remove: length, insert: [] });
    }
    if (visible) run.value = undefined;
    sequence.setVisible(run, visible);
  }

  #format(by: Applied, stamp: Id, op: FormatOp): void {
    const sequence = this.#sequence(op.object);
    const mark: FormatMark = { by, stamp, op };
    const marks = this.#marks.get(op.object);
    if (marks) marks.push(mark);
    else this.#marks.set(op.object, [mark]);
    for (const run of sequence.between(...op.format)) this.#addFormat(sequence, run, mark);
  }

  #addFormat(sequence: Sequence<RunState>, run: TextRun, mark: FormatMark): void {
    const { object, props = {}, paragraph } = mark.op;
    const known = run.state?.formats;
    // What it looked like before anyone formatted it has to be remembered for each property, so a run is divided where
    // that differs, and where only a part of it is paragraph marks.
    const pieces = piecesOf(this.#contentOf(object, sequence, run));
    const keysOf = (piece: Piece): string[] => [...Object.keys(props), ...(piece.paragraph && paragraph ? Object.keys(paragraph).map((key) => `¶${key}`) : [])];
    const birth = (piece: Piece): unknown[] => keysOf(piece).map((key) => (known?.has(key) ? null : [key, valueIn(piece, key)]));
    let rest: TextRun = run;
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
        const value = key.startsWith('¶') ? (paragraph as Record<string, unknown>)[key.slice(1)] : (props as Record<string, unknown>)[key];
        addEntry(entries, { stamp: mark.stamp, by: mark.by, value });
        formats.set(key, entries);
      }
      part.state = { ...part.state, formats };
      this.#showFormat(object, sequence, part, keys);
    }
  }

  // Gives a run the formatting that is in force for some properties.
  #showFormat(object: ObjectId, sequence: Sequence<RunState>, run: TextRun, keys: readonly string[]): void {
    const props: Record<string, unknown> = {}, paragraph: Record<string, unknown> = {};
    for (const key of keys) {
      const value = inForce(run.state!.formats!.get(key)!).value ?? null;
      if (key.startsWith('¶')) paragraph[key.slice(1)] = value;
      else props[key] = value;
    }
    const item: DeltaItem = { retain: run.length, props: props as Patch<object>, paragraph: paragraph as Patch<object> };
    if (run.visible) this.#apply(this.#locate(object), { path: [], delta: [{ retain: sequence.indexOf(run) }, item] });
    else this.#apply({ holder: run, path: [] }, { path: [], delta: [item] });
  }

  #contentOf(object: ObjectId, sequence: Sequence<RunState>, run: TextRun): RichText {
    if (!run.visible) return run.value as RichText;
    const at = sequence.indexOf(run);
    return sliceText(this.#valueOf(object) as RichText, at, at + run.length);
  }

  // ---- undo ----

  // Only one's own changes, whose undoing and redoing arrive everywhere in the order they were done.
  #switch(client: number, seq: number, off: boolean): void {
    const target = this.#clients.get(client)?.[seq - 1];
    if (!target || target.off === off) return;
    target.off = off;
    let counter = target.change.start;
    for (const op of target.change.ops) {
      if ('key' in op) this.#settle(op.object, op.key, this.#registers.get(propertyId(op.object, op.key))!);
      else if ('insert' in op || 'write' in op) this.#showAll(op.object, [[client, counter, opLength(op)]]);
      else if ('delete' in op) this.#showAll(op.object, op.delete);
      else if ('format' in op) {
        const sequence = this.#sequence(op.object);
        for (const run of sequence.between(...op.format)) {
          const keys = [...(run.state?.formats ?? [])].filter(([, entries]) => entries.some(({ by }) => by === target)).map(([key]) => key);
          if (keys.length) this.#showFormat(op.object, sequence, run, keys);
        }
      }
      counter += opLength(op);
    }
  }

  #showAll(object: ObjectId, ranges: readonly IdRange[]): void {
    const sequence = this.#sequence(object);
    for (const range of ranges) for (const run of sequence.covering(range)) this.#show(object, sequence, run);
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

const splitText = (value: unknown, offset: number): [RichText, RichText] => {
  const text = value as RichText;
  return [sliceText(text, 0, offset), sliceText(text, offset, textLength(text))];
};
const splitList = (value: unknown, offset: number): [unknown[], unknown[]] => [(value as unknown[]).slice(0, offset), (value as unknown[]).slice(offset)];

function addEntry(entries: Entry[], entry: Entry): void {
  let at = entries.length;
  while (at > 0 && later(entries[at - 1]!.stamp, entry.stamp)) at--;
  entries.splice(at, 0, entry);
}

const inForce = (entries: readonly Entry[]): Entry => entries.findLast(({ by }) => !by?.off)!;

interface Piece {
  readonly length: number;
  readonly props: object;
  readonly paragraph?: object;
}

function piecesOf(text: RichText): Piece[] {
  return text.blocks.flatMap((block): Piece[] =>
    isParagraph(block)
      ? [...block.content.map((inline) => ({ length: inline.text?.length ?? 1, props: inline.props })), ...(block.open ? [] : [{ length: 1, props: block.mark ?? {}, paragraph: block.props }])]
      : [{ length: 1, props: {} }]);
}

const valueIn = (piece: Piece, key: string): unknown =>
  key.startsWith('¶') ? (piece.paragraph as Record<string, unknown>)[key.slice(1)] : (piece.props as Record<string, unknown>)[key];

