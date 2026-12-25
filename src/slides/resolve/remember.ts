// What was made of a document's objects, kept for as long as they are. Documents never change, so the same object says the
// same; a changed one is another, and what was made of the old one is forgotten together with it.
type Keys = readonly [object, ...unknown[]];
const KEPT = 8; // for one first key: those used last

export class Memory<T> {
  readonly #entries = new WeakMap<object, { readonly keys: Keys; readonly value: T }[]>();

  // What was made for the same keys, or what `make` makes for them now.
  get(keys: Keys, make: () => T): T {
    const known = this.#entries.get(keys[0]) ?? [];
    const at = known.findIndex((entry) => entry.keys.every((key, i) => key === keys[i]));
    const entry = at < 0 ? { keys, value: make() } : known.splice(at, 1)[0]!;
    if (at < 0 && known.length === KEPT) known.shift();
    known.push(entry);
    this.#entries.set(keys[0], known);
    return entry.value;
  }
}

export function remember<K extends Keys, T>(make: (...keys: K) => T): (...keys: K) => T {
  const memory = new Memory<T>();
  return (...keys) => memory.get(keys, () => make(...keys));
}
