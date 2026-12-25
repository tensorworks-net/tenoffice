// The order of places in a document: a path with an offset at its end, or that of a row or a cell.
export type Place = readonly (string | number)[];

const PARTS = ['headers', 'footers', 'body', 'comments'];

// What is within something comes after where that is.
export function compare(a: Place, b: Place): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const [x, y] = [a[i]!, b[i]!];
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    return i ? String(x).localeCompare(String(y)) : PARTS.indexOf(String(x)) - PARTS.indexOf(String(y));
  }
  return a.length - b.length;
}
