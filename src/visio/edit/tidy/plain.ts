// Boxes in a circle, and in rows and columns.
import { neighbors, sum, type Box, type Link, type Point } from './graph.ts';

// Around a middle, clockwise from the top, those that are joined beside each other as far as that can be.
export function circle(boxes: readonly Box[], links: readonly Link[], between: number): readonly Point[] {
  if (boxes.length === 1) return [[0, 0]];
  const order = joined(boxes.length, links), sizes = order.map((i) => Math.hypot(boxes[i]!.width, boxes[i]!.height) * 0.85 + between), all = sum(sizes), places: Point[] = [];
  // On so small a circle the way from one to the next is shorter than the arc
  const radius = Math.max(...sizes.map((size, i) => { const next = sizes[(i + 1) % sizes.length]!; return (size + next) / 4 / Math.sin(Math.min(Math.PI / 2, ((size + next) / 2 / all) * Math.PI)); }));
  let along = -sizes[0]! / 2;
  for (const [i, node] of order.entries()) {
    const angle = ((along + sizes[i]! / 2) / all) * 2 * Math.PI - Math.PI / 2, { width, height } = boxes[node]!;
    places[node] = [Math.cos(angle) * radius - width / 2, Math.sin(angle) * radius - height / 2];
    along += sizes[i]!;
  }
  return places;
}

function joined(count: number, links: readonly Link[]): readonly number[] {
  const { out, into } = neighbors(count, links), beside = out.map((all, i) => [...new Set([...all, ...into[i]!])].filter((one) => one !== i)), seen = new Set<number>(), order: number[] = [];
  const visit = (node: number): void => { if (seen.has(node)) return; seen.add(node); order.push(node); for (const next of beside[node]!.toSorted((a, b) => beside[a]!.length - beside[b]!.length)) visit(next); };
  for (let i = 0; i < count; i++) visit(i);
  // Then two change places as long as that makes the lines shorter
  const at = new Array<number>(count), far = (node: number): number => sum(beside[node]!.map((one) => { const way = Math.abs(at[one]! - at[node]!); return Math.min(way, count - way); }));
  order.forEach((node, i) => { at[node] = i; });
  if (count > 200) return order;
  for (let turn = 0, any = true; any && turn < 10; turn++) {
    any = false;
    for (let i = 0; i < count; i++) for (let k = i + 1; k < count; k++) {
      const a = order[i]!, b = order[k]!, before = far(a) + far(b);
      at[a] = k; at[b] = i;
      if (far(a) + far(b) < before) { order[i] = b; order[k] = a; any = true; } else { at[a] = i; at[b] = k; }
    }
  }
  return order;
}

const SHAPE = 1.4;                         // how much wider than high all of it is to be

// In columns as wide as the widest in them and rows as high, each in the middle of its place.
export function grid(boxes: readonly Box[], between: number, columns?: number): readonly Point[] {
  const laid = (count: number) => {
    const wide = new Array<number>(count).fill(0), high: number[] = [];
    for (const [i, { width, height }] of boxes.entries()) { const column = i % count, row = Math.floor(i / count); wide[column] = Math.max(wide[column]!, width); high[row] = Math.max(high[row] ?? 0, height); }
    return { count, wide, high, share: (sum(wide) + between * (count - 1)) / (sum(high) + between * (high.length - 1)) };
  };
  const tries = columns ? [laid(Math.min(boxes.length, Math.max(1, columns)))] : Array.from({ length: Math.min(boxes.length, 60) }, (_, i) => laid(i + 1));
  const { count, wide, high } = tries.reduce((best, one) => (Math.abs(Math.log(one.share / SHAPE)) < Math.abs(Math.log(best.share / SHAPE)) ? one : best));
  return boxes.map(({ width, height }, i): Point => {
    const column = i % count, row = Math.floor(i / count);
    return [sum(wide.slice(0, column)) + column * between + (wide[column]! - width) / 2, sum(high.slice(0, row)) + row * between + (high[row]! - height) / 2];
  });
}
