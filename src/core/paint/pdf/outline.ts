// The bookmarks: a table of contents beside the pages (ISO 32000-1, 12.3.3).
import { name, type PdfDictionary, type PdfFile, type PdfValue, type Ref } from './file.ts';
import type { Heading } from './structure.ts';

export interface OutlineEntry {
  readonly title: string;
  readonly page: number;                   // of the file, from 0
  readonly y?: number;                     // from the page's top
  readonly children?: readonly OutlineEntry[];
  readonly closed?: boolean;
}

// Headings as a tree. One of a deeper level than the one before is a part of it, however many levels are left out. So many
// levels are open.
export function outlineOf(headings: readonly Heading[], open: number): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  for (let i = 0; i < headings.length; ) {
    const { level, title, page, y } = headings[i]!, from = ++i;
    while (i < headings.length && headings[i]!.level > level) i++;
    entries.push({ title, page, y, closed: open < 2, children: outlineOf(headings.slice(from, i), open - 1) });
  }
  return entries;
}

export function addOutline(file: PdfFile, entries: readonly OutlineEntry[], destination: (entry: OutlineEntry) => PdfValue): Ref {
  const root = file.reserve();
  // Gives how many lines there are to see below the parent when it is open; of a closed one that is written as less than 0.
  const add = (entries: readonly OutlineEntry[], parent: Ref, more: PdfDictionary, closed = false): number => {
    const refs = entries.map(() => file.reserve());
    let shown = entries.length;
    for (const [i, entry] of entries.entries()) {
      const { title, children = [] } = entry;
      const own = { Title: title, Parent: parent, Prev: refs[i - 1], Next: refs[i + 1], Dest: destination(entry) };
      if (!children.length) file.add(own, refs[i]);
      else {
        const below = add(children, refs[i]!, own, entry.closed);
        if (!entry.closed) shown += below;
      }
    }
    file.add({ ...more, First: refs[0], Last: refs.at(-1), Count: closed ? -shown : shown }, parent);
    return shown;
  };
  add(entries, root, { Type: name('Outlines') });
  return root;
}
