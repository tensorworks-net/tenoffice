// Whether two values made of plain data are the same. A property that is undefined counts as absent.
import { entryOf } from './entries.ts';

export function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if ('equals' in a && typeof a.equals === 'function') return a.equals(b) === true; // it knows best, as the grid of a sheet does
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => equal(value, b[i]));
  }
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    return a instanceof Uint8Array && b instanceof Uint8Array && a.length === b.length && a.every((value, i) => value === b[i]);
  }
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  for (const key in left) if (!equal(entryOf(left, key), entryOf(right, key))) return false;
  for (const key in right) if (entryOf(right, key) !== undefined && entryOf(left, key) === undefined) return false;
  return true;
}
