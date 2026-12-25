// Records whose keys are names from outside: out of files, from other people's changes, typed by somebody. Every object
// has a `constructor` and a `toString`, so `styles[id]` finds something under these names that nobody has put there, and
// setting `__proto__` gives an object other ancestors instead of an entry. Wherever a key is any string, entries are read
// and set with these two, and looked for with `Object.hasOwn`; test/entries.test.ts finds the places that do not.
// Literals with computed keys, spreading and `Object.fromEntries` are safe as they are; `Object.assign` is not.

export const entryOf = <T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined =>
  (record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined);

export function setEntry<T, V extends T>(record: Record<string, T>, key: string, value: V): V {
  if (key === '__proto__') Object.defineProperty(record, key, { value, configurable: true, enumerable: true, writable: true });
  else record[key] = value;
  return value;
}

export function setEntries<T>(record: Record<string, T>, more: Readonly<Record<string, T>> | undefined): void {
  for (const [key, value] of Object.entries(more ?? {})) setEntry(record, key, value);
}

// Without the properties that are undefined.
export const defined = <T extends object>(object: T): T => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined)) as T;

// What a literal gives, and nothing with a class: what documents and changes are made of.
export function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
