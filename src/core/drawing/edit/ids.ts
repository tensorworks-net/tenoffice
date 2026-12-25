// New ids. They are random, for two people may add things at once, and of the kind the file formats have, so that they
// are still the same after the document was written and read.
import type { Drawing } from '../model.ts';

// A number from `from` up to, but not including, `to`, as text. By default one that a shape, slide, row or column can have.
export function newNumber(from = 256, to = 2 ** 31): string {
  const [high, low] = crypto.getRandomValues(new Uint32Array(2));
  return String(from + (((high! & 0xfffff) * 2 ** 32 + low!) % (to - from)));
}

export function newGuid(): string {
  const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte, i) => (i === 6 ? (byte & 15) | 64 : i === 8 ? (byte & 63) | 128 : byte).toString(16).padStart(2, '0')).join('');
  return `{${[hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-').toUpperCase()}}`;
}

// All drawings, those in groups after their group.
export function* everyDrawing(drawings: readonly Drawing[]): Generator<Drawing> {
  for (const drawing of drawings) {
    yield drawing;
    if (drawing.type === 'group') yield* everyDrawing(drawing.children);
  }
}

// The drawings with each changed, those in groups before their group.
export const mapDrawings = (drawings: readonly Drawing[], change: (drawing: Drawing) => Drawing): Drawing[] =>
  drawings.map((drawing) => change(drawing.type === 'group' ? { ...drawing, children: mapDrawings(drawing.children, change) } : drawing));

// Copies to go beside their originals: with ids of their own, and connectors between them joining the copies. Connectors
// to what is not copied are free at that end.
export function copies(drawings: readonly Drawing[]): { readonly drawings: Drawing[]; readonly ids: ReadonlyMap<string, string> } {
  const ids = new Map(Array.from(everyDrawing(drawings), ({ id }) => [id, newNumber()])), used = new Set<string>();
  return {
    ids,
    drawings: mapDrawings(drawings, (drawing) => {
      const own = ids.get(drawing.id)!, id = used.has(own) ? newNumber() : own, copy = { ...drawing, id }; // in SmartArt two may be called alike
      used.add(id);
      if (copy.type === 'diagram' && copy.shapes) return { ...copy, shapes: mapDrawings(copy.shapes, (shape) => ({ ...shape, id: shape.id.replace(/^[^/]+(?=\/)/, id) })) }; // they are called after it
      if (copy.type !== 'shape' || !copy.connector) return copy;
      const { start, end } = copy.connector;
      const glued = (to: typeof start) => (to && ids.has(to.shape) ? { ...to, shape: ids.get(to.shape)! } : undefined);
      const connector = { ...(glued(start) && { start: glued(start)! }), ...(glued(end) && { end: glued(end)! }) };
      return { ...copy, connector };
    }),
  };
}
