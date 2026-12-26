// What a stranger may do to a document that is shared: any place in it gets something else, that is junk, or right in
// kind but beyond all measure, or what stands somewhere else in it; and elements come, go and move wherever there is a
// list. For the fuzz tests of what an application lets through (`fits`).
import type { Op, Path } from '../src/core/document/op.ts';
import { defined } from '../src/core/entries.ts';
import { embeds, isRichText, textLength, type RichText } from '../src/core/text/text.ts';
import { pick, type Dice } from './dice.ts';

const JUNK: readonly unknown[] = [undefined, null, true, false, 0, -1, 5, '', 'x', [], [[]], ['x'], [null], {}, { x: 1 }, { type: 'x' }, { type: 'shape' }, { blocks: [] }, new Uint8Array(3)];
const NUMBERS = [0, -0, 1, -1, 0.5, 1e-9, 1e-300, 3, 100, 255, 999, 65536, 1e6, 1e9, 1e10, 2 ** 31, 2 ** 32, 2 ** 53, 1e15, 1e300, -1e9, -1e300, Number.MAX_VALUE];
const TEXTS = ['', ' ', 'x', '0', '-1', '1e999', '__proto__', 'constructor', 'toString', '<a>', '</a>', '<a xmlns:q="u" q:b="1"/>', '&', '&#0;', ']]>', '\u0000', '\ud800', '\n', '\v', '#REF!', 'M 0 0 L', '*/ w 1 0', '{}', 'http://a b', '0,0; .5,1', 'x'.repeat(3000), '\u202e\u0301'];

interface Place { readonly path: Path; readonly value: unknown }

function* placesIn(value: unknown, path: Path): Generator<Place> {
  if (typeof value !== 'object' || value === null || value instanceof Uint8Array) return;
  if (isRichText(value)) for (const { offset, embed } of embeds(value)) yield* inside(embed, [...path, offset]);
  else for (const [key, one] of Array.isArray(value) ? value.entries() : Object.entries(value)) yield* inside(one, [...path, key]);
}
function* inside(value: unknown, path: Path): Generator<Place> {
  yield { path, value };
  yield* placesIn(value, path);
}

// By the names on the way, with the elements of a list all alike: what is there a thousand times comes up as often as
// what is there once.
const kindOf = (path: Path): string => path.filter((key) => typeof key === 'string').join('/');
export class Places {
  readonly #byKind = new Map<string, Place[]>();
  readonly #byName = new Map<string, Place[]>();
  constructor(document: unknown) {
    for (const place of placesIn(document, [])) {
      const name = String(place.path.findLast((key) => typeof key === 'string') ?? '');
      for (const [map, key] of [[this.#byKind, kindOf(place.path)], [this.#byName, name]] as const) { const known = map.get(key); if (known) known.push(place); else map.set(key, [place]); }
    }
  }
  any = (roll: Dice): Place => pick(roll, this.#byKind.get(pick(roll, [...this.#byKind.keys()]))!);
  // One place of each kind.
  each = (): readonly Place[] => [...this.#byKind.values()].map(([first]) => first!);
  // Something of the same name, from elsewhere.
  like = ({ path }: Place, roll: Dice): unknown => this.named(String(path.findLast((key) => typeof key === 'string') ?? ''), roll);
  named = (name: string, roll: Dice): unknown => { const all = this.#byName.get(name); return all && pick(roll, all).value; };
}

const other = (value: unknown, roll: Dice): unknown => (typeof value === 'number' ? pick(roll, NUMBERS) : typeof value === 'string' ? pick(roll, TEXTS) : Array.isArray(value) ? pick(roll, [[], [...value, ...value], value.slice(1)]) : pick(roll, JUNK));

// The same with one thing in it exchanged, however far inside.
function spoiled(value: unknown, places: Places, roll: Dice): unknown {
  if (typeof value !== 'object' || value === null || value instanceof Uint8Array || roll(4) === 0) return roll(3) ? other(value, roll) : pick(roll, JUNK);
  const keys = Object.keys(value);
  if (!keys.length) return pick(roll, JUNK);
  const key = pick(roll, keys), inner = spoiled((value as Record<string, unknown>)[key], places, roll);
  if (Array.isArray(value)) return value.with(Number(key), inner ?? null);
  return defined({ ...value, [key]: inner }); // what is not there cannot be sent either
}

function looks(text: RichText, places: Places, roll: Dice, path: Path): Op {
  const count = textLength(text), from = roll(count), props = (name: string): Record<string, unknown> => {
    const value = places.named(name, roll), found = typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}, key = pick(roll, [...Object.keys(found), 'size', 'font', 'color', 'fill', 'bullet', 'lineSpacing', 'level', 'tabs', 'link']);
    return { [key]: roll(3) ? spoiled(found[key] ?? pick(roll, JUNK), places, roll) ?? null : pick(roll, JUNK) ?? null };
  };
  return { path, delta: [...(from ? [{ retain: from }] : []), roll(3) ? { retain: 1 + roll(count - from), props: props('props') } : { retain: 1 + roll(count - from), paragraph: props('props') }] } as Op;
}

// Every kind of place there is, each with what is extreme for it. For a list that is to be empty, or to have all twice.
const EXTREMES = [0, -1, 1e-9, 0.5, 300, 1e4, 1e10, -1e10], WORDS = ['', 'x', '__proto__', '1e999'];
export function* extremeOps(places: Places): Generator<Op> {
  for (const { path, value } of places.each()) {
    const values = typeof value === 'number' ? EXTREMES : typeof value === 'string' ? WORDS : Array.isArray(value) ? [] : [undefined];
    if (typeof path.at(-1) !== 'number') for (const set of values) yield { path, set };
    if (Array.isArray(value) && value.length) yield* [{ path, at: 0, remove: value.length, insert: [] }, { path, at: 0, remove: 0, insert: value }];
  }
}

export function strangeOp(places: Places, roll: Dice): Op {
  const place = places.any(roll), { path, value } = place;
  if (isRichText(value) && textLength(value) && roll(2)) return looks(value, places, roll, path);
  if (Array.isArray(value) && roll(3)) {
    const at = roll(value.length + 1);
    if (value.length > 1 && roll(3) === 0) return { path, move: roll(value.length), count: 1, to: roll(value.length) };
    return { path, at, remove: Math.min(value.length - at, roll(3)), insert: Array.from({ length: roll(3) }, () => (value.length ? spoiled(pick(roll, value), places, roll) : pick(roll, JUNK)) ?? 0) };
  }
  const made = [() => pick(roll, JUNK), () => other(value, roll), () => places.like(place, roll), () => spoiled(value, places, roll), () => spoiled(value, places, roll)][roll(5)]!();
  const last = path.at(-1);
  return typeof last === 'number' ? { path: path.slice(0, -1), at: last, remove: 1, insert: [made ?? 0] } : { path, set: made };
}
