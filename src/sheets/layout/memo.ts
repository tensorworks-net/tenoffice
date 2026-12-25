// Remembers what was made for some objects for as long as they are around. Documents are never changed, only replaced
// where an edit touched them, so this is all there is to keeping results up to date.
export function memoize<K extends readonly object[], V>(make: (...keys: K) => V): (...keys: K) => V {
  const root = new WeakMap<object, unknown>();
  return (...keys) => {
    let map = root;
    for (let i = 0; i < keys.length - 1; i++) {
      let next = map.get(keys[i]!) as WeakMap<object, unknown> | undefined;
      if (!next) map.set(keys[i]!, (next = new WeakMap()));
      map = next;
    }
    const key = keys.at(-1)!;
    let value = map.get(key) as V | undefined;
    if (value === undefined) map.set(key, (value = make(...keys)));
    return value;
  };
}
