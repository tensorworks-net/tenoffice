// What both formats of PowerPoint ask of the animations in them.
import type { TimeNode, TimeTarget, Timing } from './model.ts';

interface Shapes { has(id: string): boolean }

// What moves nothing by itself, and only says when its children do.
const GROUPS: ReadonlySet<TimeNode['type']> = new Set(['parallel', 'sequence', 'exclusive']);

// Animations can outlive the shapes that they were for, and other programs save some that are for nothing. Then they end here,
// with all that has nothing left to do.
export function livingTiming(timing: Timing, shapes: Shapes): Timing | undefined {
  const { root, builds, ...rest } = timing, tree = root && withoutGone(root, shapes), left = builds?.filter(({ shape }) => shapes.has(shape));
  if (tree === root && left?.length === builds?.length) return timing;
  return tree || left?.length ? { ...rest, ...(tree && { root: tree }), ...(left?.length && { builds: left }) } : undefined;
}

function withoutGone(node: TimeNode, shapes: Shapes): TimeNode | undefined {
  const isGone = (target: TimeTarget | undefined): boolean => target?.shape !== undefined && !shapes.has(target.shape);
  if (isGone(node.target) || (!node.target && !GROUPS.has(node.type)) || node.start?.some(({ target }) => isGone(target))) return undefined;
  const kept = (list: readonly TimeNode[]): readonly TimeNode[] => {
    const left = list.map((child) => withoutGone(child, shapes));
    return left.every((child, i) => child === list[i]) ? list : left.filter((child) => child !== undefined);
  };
  const { children, followers } = node, left = children && kept(children), after = followers && kept(followers);
  if (left === children && after === followers) return node;
  return left?.length || !children?.length ? { ...node, ...(left && { children: left }), ...(after && { followers: after }) } : undefined;
}
