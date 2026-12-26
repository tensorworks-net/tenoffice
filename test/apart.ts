// People who work on one document for days without a network, and then meet: one on a plane, and ten who see each other's work.
// Everything they write can be told from everything else, so it shows afterwards what is there twice, torn apart or in a place
// where nobody has put it. apart.test.ts asks for that, and apart.speed.ts shows it and how long it takes to come together.
import type { Edit, Op } from '../src/core/document/op.ts';
import type { Editor } from '../src/core/edit/editor.ts';

// What people do in an application. How often is said by the first number.
export interface Trade<D> {
  readonly original: () => D;
  readonly edit: (document: D, options: { readonly epoch: number; readonly client: number }) => Editor<D>;
  readonly habits: Readonly<Record<string, readonly [often: number, act: (person: Person<D>) => void]>>;
  // What is not as anybody has made it, by what is wrong with it. `all` are the people, who know what they did.
  readonly odd: (document: D, all: readonly Person<D>[]) => Readonly<Record<string, readonly string[]>>;
}

export class Person<D> {
  readonly name: string;
  readonly editor: Editor<D>;
  readonly notes = new Map<string, string>(); // what is worth knowing afterwards
  edits = 0;
  #seed: number;
  #things = 0;

  constructor(name: string, editor: Editor<D>, seed: number) {
    this.name = name;
    this.editor = editor;
    this.#seed = seed;
  }

  get document(): D { return this.editor.document; }

  roll(below: number): number {
    this.#seed = (this.#seed * 48271) % 2147483647;
    return Math.floor((this.#seed / 2147483647) * below);
  }

  pick<T>(all: readonly T[]): T | undefined { return all[this.roll(all.length)]; }

  // The name of the next thing that they make, as nobody else has any.
  thing(): string { return `${this.name}${++this.#things}`; }

  do({ ops }: Pick<Edit<unknown>, 'ops'>): void {
    if (!ops.length) return;
    this.editor.apply(ops as Op[]);
    this.edits++;
  }
}

export interface Meeting<D> {
  readonly document: D;                    // that everybody has afterwards
  readonly alone: D;                       // what the one on the plane had, and the others
  readonly together: D;
  readonly people: readonly Person<D>[];
  readonly ann: Person<D>;
  readonly room: Editor<D>;
}
export interface Days { readonly alone: number; readonly together: number; readonly others?: number; readonly seed?: number }

const EPOCH = 7;

// The two sides, before they meet.
export function apart<D>({ original, edit, habits }: Trade<D>, { alone, together, others = 10, seed = 1 }: Days) {
  const start = original(), all = Object.values(habits), sum = all.reduce((sum, [often]) => sum + often, 0);
  const person = (name: string, client: number): Person<D> => new Person(name, edit(start, { epoch: EPOCH, client }), seed * 1000 + client);
  const work = (one: Person<D>): void => {
    let left = one.roll(sum);
    for (const [often, act] of all) if ((left -= often) < 0) return act(one);
  };
  const ann = person('ann', 100), team = Array.from({ length: others }, (_, i) => person(`${String.fromCharCode(98 + i)}ob`, 101 + i));
  while (ann.edits < alone) work(ann);
  const room = edit(start, { epoch: EPOCH, client: 1 }), done = (): number => team.reduce((sum, { edits }) => sum + edits, 0);
  const meet = ({ editor }: Person<D>): void => {
    editor.merge(room.changes(editor.version));
    room.merge(editor.changes(room.version));
  };
  while (done() < together) {
    const one = ann.pick(team)!;
    if (one.roll(4)) meet(one);            // or what they do next they do without having heard the last of the others
    work(one);
    meet(one);
  }
  for (const one of team) meet(one);
  return { ann, team, room };
}

export function meet<D>(trade: Trade<D>, days: Days): Meeting<D> {
  const { ann, team, room } = apart(trade, days), alone = ann.document, together = room.document;
  const theirs = room.changes(ann.editor.version);
  room.merge(ann.editor.changes(room.version));
  ann.editor.merge(theirs);
  return { document: room.document, alone, together, people: [ann, ...team], ann, room };
}

// ---- words that can be told apart ----

// The words of something that has been written: `bob7.0 bob7.1 …`.
export const wordsOf = (thing: string, count: number): string[] => Array.from({ length: count }, (_, i) => `${thing}.${i}`);
export interface Word { readonly thing: string; readonly at: number; readonly text: string }
export const readWords = (text: string): Word[] => Array.from(text.matchAll(/([a-z]+\d+)\.(\d+)/g), ([text, thing, at]) => ({ thing: thing!, at: Number(at), text }));

// What is there more than once.
export function twice(names: Iterable<string>): string[] {
  const seen = new Set<string>(), more = new Set<string>();
  for (const name of names) (seen.has(name) ? more : seen).add(name);
  return [...more];
}
