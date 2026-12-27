// Keep each usable id, giving a fresh one to anything else. A show, author or comment can have any string as an
// id in a document, but PowerPoint requires distinct unsigned integers or GUIDs in the file.
import { newGuid } from '../../core/drawing/edit/ids.ts';

export function distinctNumbers(ids: readonly string[], first = 0, end = 2 ** 32): (id: string) => string {
  const reserved = new Set(ids), taken = new Set<string>();
  let next = first;
  return (id) => {
    if (!taken.has(id) && /^(0|[1-9]\d*)$/.test(id) && Number(id) >= first && Number(id) < end) {
      taken.add(id);
      return id;
    }
    while (reserved.has(String(next))) next++;
    return String(next++);
  };
}

export function distinctGuids(): (id: string) => string {
  const seen = new Set<string>();
  return (id) => {
    const key = id.toUpperCase();
    if (seen.has(key) || !/^\{[\dA-F]{8}(-[\dA-F]{4}){3}-[\dA-F]{12}\}$/.test(key)) return newGuid();
    seen.add(key);
    return id;
  };
}
