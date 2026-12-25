// Lists out of paragraphs that only say on which level of which list they are.
import type { AccessNode } from './tree.ts';

export interface ListPlace {
  readonly list: string;                   // paragraphs of the same one belong together
  readonly level: number;                  // from 0
  readonly ordered?: boolean;
}

export interface ListedNode {
  readonly node: AccessNode;
  readonly place?: ListPlace;
}

// The nodes with their lists around them: an item holds its paragraph and the list of those below it.
export function withLists(nodes: readonly ListedNode[]): AccessNode[] {
  const result: AccessNode[] = [];
  for (let i = 0; i < nodes.length;) {
    const { node, place } = nodes[i]!;
    if (!place) {
      result.push(node);
      i++;
      continue;
    }
    const first = i;
    while (i < nodes.length && nodes[i]!.place?.list === place.list) i++;
    result.push(...listsOf(nodes.slice(first, i), 1));
  }
  return result;
}

// A level that is skipped makes no list of its own, for it would have an item with nothing in it.
function listsOf(nodes: readonly ListedNode[], level: number): AccessNode[] {
  const top = Math.min(...nodes.map(({ place }) => place!.level)), lists: AccessNode[] = [];
  let items: AccessNode[] = [], ordered = false;
  const finish = (): void => {
    if (items.length) lists.push({ role: 'list', level, ...(ordered && { ordered }), children: items });
    items = [];
  };
  for (let i = 0; i < nodes.length;) {
    const { node, place } = nodes[i]!, own = place!.level === top, first = own ? i + 1 : i, isOrdered = place!.ordered === true;
    if (own && items.length && isOrdered !== ordered) finish();
    if (own) ordered = isOrdered;
    let end = first;
    while (end < nodes.length && nodes[end]!.place!.level > top) end++;
    const below = end > first ? listsOf(nodes.slice(first, end), level + 1) : [];
    items.push({ role: 'item', children: own ? [node, ...below] : below });
    i = end;
  }
  finish();
  return lists;
}

// Whether a label counts: '1.', 'iv)', but not '•', nor the 'o' that Word has for a bullet.
export const isNumber = (label: string | undefined): boolean => label !== undefined && label !== 'o' && /[\p{L}\p{N}]/u.test(label);
