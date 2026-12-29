// Boxes as a tree: each stands over the middle of those that come after it, and what is under one does not get in the way of
// what is under the next. For charts of who works for whom, and for mind maps.
import { neighbors, sum, type Box, type Link, type Point, type Spacing } from './graph.ts';

export interface Tree { readonly roots: readonly number[]; readonly children: readonly (readonly number[])[] }

// What comes after what. A box that several lead to belongs to the first one that is come to; where lines go round in a circle,
// it begins with the first box of all.
export function treeOf(count: number, links: readonly Link[]): Tree {
  const { out, into } = neighbors(count, links), children: number[][] = Array.from({ length: count }, () => []), seen = new Set<number>(), roots: number[] = [];
  const grow = (root: number): void => {
    if (seen.has(root)) return;
    seen.add(root); roots.push(root);
    const open = [root];
    for (const node of open) for (const next of out[node]!) if (!seen.has(next)) { seen.add(next); children[node]!.push(next); open.push(next); } // it grows as this goes on
  };
  for (let i = 0; i < count; i++) if (!into[i]!.length) grow(i);
  for (let i = 0; i < count; i++) grow(i);
  return { roots, children };
}

interface Branch { readonly left: number[]; readonly right: number[]; readonly at: readonly (readonly [node: number, x: number])[] } // how far it reaches in each layer, from the middle of its root

// Middles across, and layers.
export function tree(boxes: readonly Box[], { roots, children }: Tree, { between, layers: gap }: Spacing): readonly Point[] {
  const branch = (node: number): Branch => {
    const half = boxes[node]!.width / 2, inner = children[node]!.map(branch);
    if (!inner.length) return { left: [-half], right: [half], at: [[node, 0]] };
    const { left, right, at, spots } = beside(inner, between), middle = (spots[0]! + spots.at(-1)!) / 2;
    return { left: [-half, ...left.map((x) => x - middle)], right: [half, ...right.map((x) => x - middle)], at: [[node, 0], ...at.map(([one, x]): readonly [number, number] => [one, x - middle])] };
  };
  const { at } = beside(roots.map(branch), between * 2), xs = new Map(at), layer = new Map<number, number>(), highs: number[] = [];
  const count = (node: number, deep: number): void => { layer.set(node, deep); highs[deep] = Math.max(highs[deep] ?? 0, boxes[node]!.height); for (const one of children[node]!) count(one, deep + 1); };
  for (const root of roots) count(root, 0);
  return boxes.map(({ width }, i): Point => [xs.get(i)! - width / 2, sum(highs.slice(0, layer.get(i)!)) + layer.get(i)! * gap]);
}

// Branches as close to each other as they can be in every layer.
function beside(all: readonly Branch[], between: number): Branch & { readonly spots: readonly number[] } {
  const left: number[] = [], right: number[] = [], at: (readonly [number, number])[] = [], spots: number[] = [];
  for (const one of all) {
    const by = Math.max(...one.left.map((x, i) => (right[i] === undefined ? -Infinity : right[i] + between - x)), at.length ? -Infinity : 0);
    spots.push(by);
    for (const [node, x] of one.at) at.push([node, x + by]);
    for (const [i, x] of one.left.entries()) left[i] = Math.min(left[i] ?? Infinity, x + by);
    for (const [i, x] of one.right.entries()) right[i] = Math.max(right[i] ?? -Infinity, x + by);
  }
  return { left, right, at, spots };
}

// The branches of a root on two sides of it, about as much on each: which of its children go to the second side.
export function halves({ children }: Tree, root: number): ReadonlySet<number> {
  const size = (node: number): number => 1 + sum(children[node]!.map(size)), sizes = children[root]!.map(size), all = sum(sizes), second = new Set<number>();
  let before = 0;
  for (const [i, node] of children[root]!.entries()) { if (before + sizes[i]! / 2 > all / 2) second.add(node); before += sizes[i]!; }
  return second;
}
