// What was made of a document's objects, kept for as long as they are. Documents never change, so the same object says the
// same; a changed one is another, and what was made of the old one is forgotten together with it.
type Keys = readonly [object, ...unknown[]];
const KEPT = 8; // for one first key: those used last

export class Memory<T> {
  readonly #entries = new WeakMap<object, { readonly keys: Keys; readonly value: T }[]>();

  // What was made for the same keys, or what `make` makes for them now. Most often it is what was asked for last.
  get(keys: Keys, make: () => T): T {
    let known = this.#entries.get(keys[0]);
    if (!known) this.#entries.set(keys[0], known = []);
    let at = known.length - 1;
    while (at >= 0 && !isSame(known[at]!.keys, keys)) at--;
    if (at >= 0 && at === known.length - 1) return known[at]!.value;
    const entry = at < 0 ? { keys, value: make() } : known.splice(at, 1)[0]!;
    if (at < 0 && known.length === KEPT) known.shift();
    known.push(entry);
    return entry.value;
  }
}

function isSame(a: Keys, b: Keys): boolean {
  for (let i = a.length - 1; i > 0; i--) if (a[i] !== b[i]) return false; // the first is, or there would be no list
  return true;
}

export function remember<K extends Keys, T>(make: (...keys: K) => T): (...keys: K) => T {
  const memory = new Memory<T>();
  return (...keys) => memory.get(keys, () => make(...keys));
}
