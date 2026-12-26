// Lists that are made while somebody goes through them, so that the first page of a long sheet does not wait for the others.

// What has been made once is there for all who go through it later.
export function kept<T>(source: Iterable<T>): Iterable<T> {
  const found: T[] = [];
  let rest: Iterator<T> | undefined;
  return {
    *[Symbol.iterator]() {
      for (let i = 0; ; i++) {
        if (i === found.length) {
          const next = (rest ??= source[Symbol.iterator]()).next();
          if (next.done) return;
          found.push(next.value);
        }
        yield found[i]!;
      }
    },
  };
}

export function lengthOf(list: Iterable<unknown>): number {
  let count = 0;
  for (const _ of list) count++;
  return count;
}

export function isEmpty(list: Iterable<unknown>): boolean {
  for (const _ of list) return false;
  return true;
}

export function* filtered<T>(list: Iterable<T>, isWanted: (item: T) => boolean): Generator<T> {
  for (const item of list) if (isWanted(item)) yield item;
}
