// The shapes that a diagram (SmartArt) was last drawn as, by Office or when it was written, and whether they still are what
// it says. This is seen from the diagram itself: whoever edits it need not think of them, and when all is undone they are
// right again.
import { equal } from '../equal.ts';
import type { DiagramDrawn, DiagramFrame, Drawing } from './model.ts';

type Made = Pick<DiagramFrame, 'frame' | 'parts' | 'content'>;

// What shapes that were made of the diagram as it is now were made from.
export const drawnFrom = ({ frame, parts: { layout, style, colors }, content }: Made): DiagramDrawn => ({
  ...(frame && { size: { width: frame.width, height: frame.height } }), content: content ? digestOf(content) : '',
  parts: { ...(layout !== undefined && { layout }), ...(style !== undefined && { style }), ...(colors !== undefined && { colors }) },
});

const known = new WeakMap<DiagramFrame, readonly Drawing[] | undefined>();

// The shapes of a diagram, in its own coordinates. Undefined: there are none, or none that are still right.
export function drawnShapes(diagram: DiagramFrame): readonly Drawing[] | undefined {
  if (!diagram.drawn || !diagram.shapes?.length) return diagram.drawn ? undefined : diagram.shapes;
  if (!known.has(diagram)) known.set(diagram, isRight(diagram, diagram.drawn) ? diagram.shapes : undefined);
  return known.get(diagram);
}

// Whether the diagram has been edited since its file was read, or never had one.
export const isEdited = (diagram: DiagramFrame): boolean => diagram.drawn !== undefined && !isRight(diagram, diagram.drawn);

function isRight(diagram: DiagramFrame, { size, parts, content }: DiagramDrawn): boolean {
  const now = drawnFrom(diagram);
  // A size that a file rounds is still the same.
  const isAsLarge = !size || !now.size || (Math.abs(size.width - now.size.width) < 0.1 && Math.abs(size.height - now.size.height) < 0.1);
  return isAsLarge && equal(parts, now.parts) && content === now.content;
}

// ---- digests ----

// Of shapes by what their ids say in the diagram, for a copy of it has another id.
export const digestOfShapes = (shapes: readonly Drawing[]): string => digestOf(shapes.map((shape) => ({ ...shape, id: boxOf(shape) })));
export const boxOf = ({ id }: Pick<Drawing, 'id'>): string => id.slice(id.indexOf('/') + 1);

const digests = new WeakMap<object, string>();

// Of plain data: the same for equal content, however its properties are ordered.
export function digestOf(content: object): string {
  let digest = digests.get(content);
  if (digest === undefined) digests.set(content, digest = hash(plain(content)));
  return digest;
}

function plain(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(plain).join()}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? '';
  return `{${Object.entries(value).filter(([, inner]) => inner !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, inner]) => `${key}:${plain(inner)}`).join()}}`;
}

function hash(text: string): string {
  let [a, b] = [0x811c9dc5, 0x9e3779b9];
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b) ^ (b >>> 15);
  }
  return [a, b].map((part) => (part >>> 0).toString(16).padStart(8, '0')).join('');
}
