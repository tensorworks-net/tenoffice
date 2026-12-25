// Where a document and what is done to it are kept: files of a server, rows of a database, IndexedDB of a browser. This is
// all that has to be known of it. The names are short: letters, digits, dots.
export interface Storage {
  read(name: string): Promise<Uint8Array | undefined>;
  // Puts something in the place of what was there. If the machine stops halfway, it is the one or the other.
  write(name: string, bytes: Uint8Array): Promise<void>;
  // Adds something at the end. It is there for good when the promise is fulfilled, and not before: what is told to people
  // as saved depends on it. If the machine stops before, some of it may be there.
  append(name: string, bytes: Uint8Array): Promise<void>;
  remove(name: string): Promise<void>;
  names(): Promise<readonly string[]>;
  // Takes a name for oneself, until it is given back or whoever took it is no more. Undefined if somebody else has it.
  claim(name: string): Promise<(() => void) | undefined>;
}

export function memoryStorage(): Storage {
  const all = new Map<string, Uint8Array>(), claimed = new Set<string>();
  return {
    read: async (name) => all.get(name),
    write: async (name, bytes) => void all.set(name, bytes),
    append: async (name, bytes) => void all.set(name, joined([all.get(name) ?? new Uint8Array(), bytes])),
    remove: async (name) => void all.delete(name),
    names: async () => [...all.keys()],
    claim: async (name) => {
      if (claimed.has(name)) return undefined;
      claimed.add(name);
      return () => void claimed.delete(name);
    },
  };
}

export function joined(parts: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}
