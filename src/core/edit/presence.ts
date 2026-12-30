// Who else is here, and where: the names and colors of the others, and what they have selected.
//
//   const presence = new Presence(editor, { name: 'Ann', color: '#c2185b' }, (sign) => …send it to the others…);
//   presence.update();                     // whenever something else is selected
//   presence.receive(sign);                // that somebody has sent
//   presence.subscribe((others) => …);     // draw what they have selected. After an edit `presence.others` is right at once
//
// A selection is sent as what it is at, not where that is: it stays at its letters, cells and shapes whatever anybody does,
// and need only be sent when it is somewhere else. While somebody writes it always is, a letter further on. But that is
// where everyone who has got the letter would look for them, so nothing is sent for it.
import { isPlainObject } from '../entries.ts';
import { equal } from '../equal.ts';
import type { Editor } from './editor.ts';
import type { Anchor } from './replica.ts';
import { Pulse } from './pulse.ts';

export interface Person {
  readonly name: string;
  readonly color: string;                  // '#c2185b'
}

// What is sent: plain data.
export interface Sign {
  readonly client: number;
  readonly time: number;                   // by the clock of whoever sends it. Only for which of two is the later one
  readonly who?: Person;                   // not there: they are gone
  readonly at?: unknown;                   // what they have selected, if anything
}

export interface Other<S> extends Person {
  readonly client: number;
  readonly selection?: S;                  // in the document as it is now. Not there: nothing, or what it was in is gone
}

export interface PresenceOptions {
  readonly every?: number;                 // milliseconds between two signs, at least. Default 100
  readonly alive?: number;                 // how often one is sent if nothing happens. Default 15,000
  readonly gone?: number;                  // after how long without a sign somebody is taken to be gone. Default 100,000: a page that is out of sight may be let do something only once a minute
  // Whether something is a selection of this application, for a stranger may send anything: `isTextSelection`.
  readonly isSelection?: (value: unknown) => boolean;
}

// What it has to know of an editor, whatever document that is for.
type Selecting<S> = Pick<Editor<unknown, S>, 'client' | 'selection' | 'keep' | 'restore' | 'at' | 'on'>;

interface Known<S> {
  readonly other: Other<S>;
  readonly sign: Sign;
  readonly kept: unknown;                  // the last selection of theirs that could be found
  readonly seen: number;
}

export class Presence<S> {
  readonly #editor: Selecting<S>;
  readonly #send: (sign: Sign) => void;
  readonly #options: Required<PresenceOptions>;
  readonly #known = new Map<number, Known<S>>();
  readonly #listeners = new Set<(others: readonly Other<S>[]) => void>();
  readonly #pulse: Pulse;
  readonly #telling: Pulse;
  readonly #stop: () => void;
  #isMoved = false;                        // there were edits since the selections of the others were found
  #who: Person;
  #last: Sign | undefined;
  #sent = 0;
  #time = 0;

  constructor(editor: Selecting<S>, who: Person, send: (sign: Sign) => void, options: PresenceOptions = {}) {
    const { every = 100, alive = 15_000, gone = 100_000, isSelection = () => true } = options;
    this.#editor = editor;
    this.#who = who;
    this.#send = send;
    this.#options = { every, alive, gone, isSelection };
    this.#pulse = new Pulse(every, () => this.#tellThem());
    const timer = setInterval(() => this.#look(), Math.min(alive, gone) / 3);
    // Whoever draws the document after an edit asks where the others are then. It need not be looked for more often than that.
    this.#telling = new Pulse(every, () => this.#tellHere());
    const off = editor.on(({ origin }) => {
      if (origin !== 'remote') this.update();
      if (!this.#known.size) return;
      this.#isMoved = true;
      this.#telling.ask();
    });
    this.#stop = () => { clearInterval(timer); off(); };
    this.update();
  }

  get who(): Person {
    return this.#who;
  }

  set who(who: Person) {
    this.#who = who;
    this.update();
  }

  // The others, in the order in which they came.
  get others(): readonly Other<S>[] {
    if (this.#isMoved) for (const [client, known] of this.#known) this.#known.set(client, this.#found(known));
    this.#isMoved = false;
    return [...this.#known.values()].map(({ other }) => other);
  }

  // To be called when something else is selected. Edits are noticed.
  update(): void {
    this.#pulse.ask();
  }

  // Says it once more, for those who have not heard it, or have been told that we are gone.
  repeat(): void {
    this.#last = undefined;
    this.update();
  }

  // Takes anything, for it comes from others.
  receive(sign: unknown): void {
    if (!isSign(sign)) return;
    const { client } = sign, known = this.#known.get(client);
    if (client === this.#editor.client || (known && known.sign.time >= sign.time)) return;
    if (sign.who) this.#known.set(client, this.#found({ sign, kept: known?.kept, seen: performance.now(), other: { client, ...sign.who } }));
    else this.#known.delete(client);
    if (!equal(known?.other, this.#known.get(client)?.other)) this.#tellHere();
  }

  // Somebody (their `client`, as their signs have it) or, without that, everybody is not there anymore: whoever carries the signs has seen
  // them go, or the line to them is lost.
  forget(client?: number): void {
    const { size } = this.#known;
    if (client === undefined) this.#known.clear(); else this.#known.delete(client);
    if (this.#known.size < size) this.#tellHere();
  }

  subscribe(run: (others: readonly Other<S>[]) => void): () => void {
    this.#listeners.add(run);
    run(this.others);
    return () => void this.#listeners.delete(run);
  }

  // Goes, and says so.
  close(): void {
    this.#stop();
    this.#pulse.stop();
    this.#telling.stop();
    this.#send(this.#sign({}));
    this.#known.clear();
    this.#tellHere();
  }

  // ---- telling the others ----

  #tellThem(): void {
    const { selection } = this.#editor, kept = selection === undefined ? undefined : this.#editor.keep(selection);
    const at = kept === undefined ? undefined : mapAnchors(kept, (anchor) => (equal(anchor, this.#behind(this.#editor.client)) ? WRITING : anchor));
    if (this.#last && equal(this.#last.at, at) && equal(this.#last.who, this.#who) && performance.now() - this.#sent < this.#options.alive) return;
    this.#last = this.#sign({ who: this.#who, ...(at !== undefined && { at }) });
    this.#sent = performance.now();
    this.#send(this.#last);
  }

  #sign(rest: Pick<Sign, 'who' | 'at'>): Sign {
    this.#time = Math.max(Date.now(), this.#time + 1);
    return { client: this.#editor.client, time: this.#time, ...rest };
  }

  // Behind the last thing that somebody wrote, if they have done nothing else since.
  #behind(client: number): Anchor | undefined {
    const { history } = this.#editor.at().inside, known = history.known(client), op = history.of(client, known)?.ops.at(-1);
    return op && 'write' in op ? { object: op.object, element: [client, history.endOf(client, known)], side: -1 } : undefined;
  }

  // ---- what they tell ----

  // Where somebody is now. What has not come yet, or is gone, cannot be found: until it can, they are where they were.
  #found({ sign, kept, seen, other: { client, name, color } }: Known<S>): Known<S> {
    for (const next of sign.at === undefined ? [] : [this.#expanded(sign), kept]) {
      const selection = next === undefined ? undefined : this.#restored(next);
      if (selection !== undefined) return { sign, kept: next, seen, other: { client, name, color, selection } };
    }
    return { sign, kept, seen, other: { client, name, color } };
  }

  #expanded({ client, at }: Sign): unknown {
    const behind = this.#behind(client);
    let isKnown = true;
    const kept = mapAnchors(at, (anchor) => {
      if (anchor !== WRITING) return anchor;
      isKnown &&= behind !== undefined;
      return behind;
    });
    return isKnown ? kept : undefined;
  }

  #restored(kept: unknown): S | undefined {
    try {
      const selection = this.#editor.restore(kept);
      return this.#options.isSelection(selection) ? selection : undefined;
    } catch {
      return undefined; // it is no selection at all
    }
  }

  // Now and then: whether somebody has gone without saying so, and whether they might think that of us.
  #look(): void {
    if (performance.now() - this.#sent >= this.#options.alive) this.update();
    const { size } = this.#known;
    for (const [client, { seen }] of this.#known) if (performance.now() - seen > this.#options.gone) this.#known.delete(client);
    if (this.#known.size < size) this.#tellHere();
  }

  #tellHere(): void {
    const { others } = this;
    for (const run of [...this.#listeners]) run(others);
  }
}

// A name and a color that can be shown as they are, and no more than a selection has.
export function isSign(value: unknown): value is Sign {
  if (!isPlainObject(value)) return false;
  const { client, time, who, at } = value as Partial<Sign>;
  return Number.isSafeInteger(client) && client! > 0 && Number.isFinite(time) && (who === undefined || isPerson(who)) && isKept(at, 12);
}
const isPerson = (value: unknown): boolean => {
  if (!isPlainObject(value)) return false;
  const { name, color } = value as Partial<Person>;
  return typeof name === 'string' && name.length <= 200 && typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
};
// Nobody sends paths: they might lead nowhere, and what is anchored is known to be there.
const isKept = (value: unknown, depth: number): boolean =>
  typeof value !== 'object' || value === null || (depth > 0 && !('path' in value) && Object.values(value).every((inner) => isKept(inner, depth - 1)));

// In place of an anchor: behind the last letter that came from whoever says so.
const WRITING = 'writing';

// What `Editor.keep` gives has an anchor for each place.
function mapAnchors(kept: unknown, map: (anchor: unknown) => unknown): unknown {
  if (Array.isArray(kept)) return kept.map((item) => mapAnchors(item, map));
  if (typeof kept !== 'object' || kept === null) return kept;
  if ('anchor' in kept && 'rest' in kept) return { ...kept, anchor: map(kept.anchor) };
  return Object.fromEntries(Object.entries(kept).map(([key, inner]) => [key, mapAnchors(inner, map)]));
}
