// Which pages somebody wants, as in every dialog for printing: '1-3, 5, 8-'. They are counted from 1.
export interface PageRange {
  has(page: number): boolean;
  readonly last: number;                   // after which there is none, or Infinity
}

const PART = /^(?:(\d+)|(\d*)\s*[-–]\s*(\d*))$/;

export function pageRange(text: string): PageRange {
  const parts = text.split(/[,;]/).map((part) => part.trim()).filter(Boolean).map((part): readonly [number, number] => {
    const [all, one, from, to] = PART.exec(part) ?? [];
    if (!all || !/\d/.test(all)) throw new RangeError(`"${part}" says no pages: "1-3, 5, 8-" does`);
    if (one) return [Number(one), Number(one)];
    const first = from ? Number(from) : 1, last = to ? Number(to) : Infinity;
    return first <= last ? [first, last] : [last, first];
  });
  if (!parts.length) return { has: () => true, last: Infinity };
  return { has: (page) => parts.some(([first, last]) => page >= first && page <= last), last: Math.max(...parts.map(([, last]) => last)) };
}

// Those of the pages. Any after the last one that is wanted are not even made. That there is none is an error, for nobody wants that.
export function* pagesInRange<T>(pages: Iterable<T>, text = ''): Generator<T> {
  const range = pageRange(text);
  let number = 0, found = !text;
  for (const page of pages) {
    if (range.has(++number)) { found = true; yield page; }
    if (number >= range.last) break;
  }
  if (!found) throw new RangeError(`There are no pages ${text}`);
}
