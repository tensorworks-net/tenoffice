// What PDF/UA-1 (ISO 14289-1) wants of the structure beyond what every tagged file has here: what a program can do for it, and what
// is still missing then, for a person to add.
import { type Element, marksOf } from './structure.ts';
import type { Ref } from './file.ts';

// Headings one level deeper than the one they are under, however many levels are left out; tables with rows of the same length.
export function makeRegular(root: Element): void {
  const above: number[] = [];
  for (const element of elementsOf(root)) {
    const level = Number(/^H(\d)$/.exec(element.role)?.[1]);
    if (level) {
      while (above.length && above.at(-1)! >= level) above.pop();
      above.push(level);
      element.role = HEADINGS[Math.min(above.length, HEADINGS.length) - 1]!;
    } else if (element.role === 'Table') fillRows(element);
  }
}
const HEADINGS = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6'] as const;

function fillRows(table: Element): void {
  const rows = table.children.filter((child): child is Element => 'role' in child && child.role === 'TR'), lengths = rows.map(() => 0);
  for (const [i, { children }] of rows.entries()) for (const cell of children) {
    const { columns = 1, rows: down = 1 } = 'role' in cell ? cell.tag ?? {} : {};
    for (let row = i; row < Math.min(rows.length, i + down); row++) lengths[row]! += columns;
  }
  const longest = Math.max(...lengths);
  for (const [i, { children }] of rows.entries()) for (let length = lengths[i]!; length < longest; length++) children.push({ role: 'TD', children: [] });
}

// On which pages there are pictures or formulas that nothing is said about, by their places in `pages`.
export function undescribed(root: Element, pages: readonly Ref[]): number[] {
  const found = new Set<number>();
  for (const { role, tag, children } of elementsOf(root)) {
    if ((role !== 'Figure' && role !== 'Formula') || tag?.alt?.trim()) continue;
    const [mark] = marksOf(children);
    if (mark) found.add(pages.indexOf(mark.page));
  }
  return [...found].sort((a, b) => a - b);
}

function* elementsOf(element: Element): Generator<Element> {
  yield element;
  for (const child of element.children) if ('role' in child) yield* elementsOf(child);
}

// '2, 5, 8 and 3 more'
export function listed(pages: readonly number[]): string {
  const said = pages.slice(0, 8).map((page) => page + 1).join(', ');
  return `${pages.length > 1 ? 'pages' : 'page'} ${said}${pages.length > 8 ? ` and ${pages.length - 8} more` : ''}`;
}
