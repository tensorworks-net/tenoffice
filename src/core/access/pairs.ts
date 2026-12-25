// Which of the children there were is which of those there are now, so that an element stays what it stands for.
import { equal } from '../equal.ts';
import type { AccessNode } from './tree.ts';

// For each of the new ones the index of the old one, or undefined if it is new.
export function pairs(old: readonly AccessNode[], now: readonly AccessNode[]): readonly (number | undefined)[] {
  if (old.length === 0) return now.map(() => undefined);
  if (now[0] && keyOf(now[0]) !== undefined) {
    const places = new Map(old.map((node, i) => [keyOf(node), i]));
    return now.map((node) => places.get(keyOf(node)));
  }
  // What says the same at the start and at the end is the same, and between them is what has been edited.
  const most = Math.min(old.length, now.length);
  let start = 0, end = 0;
  while (start < most && saysTheSame(old[start]!, now[start]!)) start++;
  while (end < most - start && saysTheSame(old.at(-1 - end)!, now.at(-1 - end)!)) end++;
  const free = old.length - end;
  return now.map((node, i) => {
    if (i < start) return i;
    if (i >= now.length - end) return i - now.length + old.length;
    return i < free && old[i]!.role === node.role ? i : undefined;
  });
}

// Rows and cells have numbers: of a sheet that is scrolled, most are still there, one further up.
const keyOf = ({ role, row, column }: AccessNode): string | undefined => (column !== undefined ? `column ${column}` : row !== undefined ? `row ${row}` : role === 'row' ? 'row' : undefined);

function saysTheSame(a: AccessNode, b: AccessNode): boolean {
  if (a === b) return true;
  if (a.role !== b.role || a.text !== b.text || a.name !== b.name || a.level !== b.level) return false;
  const { children: before } = a, { children: after } = b;
  if (before === after) return a.text !== undefined || !!before?.length || equal(a.box, b.box); // two empty paragraphs say the same, but may not be the same
  return before !== undefined && before.length === after?.length && before.every((child, i) => saysTheSame(child, after[i]!));
}
