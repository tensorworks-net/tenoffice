// The groups of groups that the values of a treemap or a sunburst are in.
import type { DataValue, Series } from '../model.ts';
import { asNumber } from './statistics.ts';

export interface Branch {
  readonly name: string;
  readonly index: number;                  // by which its look and its label are found: branches and leaves are counted as they come
  readonly row: number;                    // of its value, or of the first of those in it
  readonly size: number;
  readonly children: readonly Branch[];    // the largest first
}

// Groups are named at their first member, or at each. A row whose inner names are missing ends further out. Where there are
// no names at all, the rows are numbered.
export function branchesOf({ categories, values }: Pick<Series, 'categories' | 'values'>): Branch[] {
  const levels: readonly (readonly DataValue[])[] = categories ? [...(categories.levels ?? []).toReversed(), categories.values ?? []] : [(values?.values ?? []).map((_, row) => row + 1)];
  const rows = (values?.values ?? []).map((value, index) => ({ index, size: Math.max(asNumber(value), 0) }));
  let count = 0;
  const inside = (members: typeof rows, level: number): Branch[] => {
    const names = levels[level];
    if (!names) return [];
    const groups: { name: string; members: typeof rows }[] = [], innermost = level === levels.length - 1;
    for (const row of members) {
      const name = names[row.index], text = name === null || name === undefined ? '' : String(name), last = groups.at(-1);
      if (!innermost && last && (!text || text === last.name)) last.members.push(row);
      else groups.push({ name: text, members: [row] });
    }
    return groups.map(({ name, members: own }): Branch => {
      const index = name ? count++ : -1, children = inside(own, level + 1).filter((child) => child.name !== '');
      return { name, index, row: own[0]!.index, size: own.reduce((sum, { size }) => sum + size, 0), children };
    }).filter(({ size }) => size > 0).toSorted((a, b) => b.size - a.size);
  };
  return inside(rows, 0);
}
