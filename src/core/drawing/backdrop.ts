// What is behind the drawings of a canvas or a diagram, for files that only know groups: a rectangle, the first in it.
import type { Drawing, Group } from './model.ts';

export function withBackdrop({ id, inner, background, children }: Group): readonly Drawing[] {
  const { fill = { type: 'none' }, line = { fill: { type: 'none' } }, effects } = background ?? {};
  if (!background?.fill && !background?.line) return children;
  return [{ type: 'shape', id: `${id}:background`, frame: inner, geometry: { preset: 'rect' }, fill, line, ...(effects && { effects }) }, ...children];
}
