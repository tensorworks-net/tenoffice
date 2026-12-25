// What is behind the drawings of a canvas or a diagram, for files that only know groups: a rectangle, the first in it.
import type { Drawing, Frame, Group } from './model.ts';

type Box = Pick<Frame, 'x' | 'y' | 'width' | 'height'>;
type BoxOf = (drawing: Drawing) => Box | undefined; // that a file gives for a drawing

export function withBackdrop({ id, inner, background, children }: Group): readonly Drawing[] {
  const { fill = { type: 'none' }, line = { fill: { type: 'none' } }, effects } = background ?? {};
  if (!background?.fill && !background?.line) return children;
  return [{ type: 'shape', id: `${id}:background`, frame: inner, geometry: { preset: 'rect' }, fill, line, ...(effects && { effects }) }, ...children];
}

// What the boxes of the children of a group cover together. Undefined if this is the same as the group's own coordinates.
export function unlikeChildren({ children, inner }: Group, boxOf: BoxOf = ({ frame }) => frame): Box | undefined {
  const boxes = children.flatMap((child) => boxOf(child) ?? []);
  if (!boxes.length) return undefined;
  const [x, y] = [Math.min(...boxes.map((box) => box.x)), Math.min(...boxes.map((box) => box.y))];
  const [right, bottom] = [Math.max(...boxes.map((box) => box.x + box.width)), Math.max(...boxes.map((box) => box.y + box.height))];
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(inner.width, inner.height) / 1000;
  const same = near(x, inner.x) && near(y, inner.y) && near(right, inner.x + inner.width) && near(bottom, inner.y + inner.height);
  return same ? undefined : { x, y, width: right - x, height: bottom - y };
}

// For a group that stands for something with a box of its own, a chart or a diagram, where groups are as large as what is in
// them: a shape that is not seen fills the box, unless one that is seen does.
export function withRoom(group: Group, boxOf?: BoxOf): Group {
  if (withBackdrop(group) !== group.children || !unlikeChildren(group, boxOf)) return group;
  return { ...group, children: [{ type: 'shape', id: `${group.id}:room`, frame: group.inner, ...UNSEEN }, ...group.children] };
}
export const UNSEEN = { geometry: { preset: 'rect' }, fill: { type: 'none' }, line: { fill: { type: 'none' } }, effects: {} } as const;
