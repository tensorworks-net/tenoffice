// Master lookup shared by the legacy readers, save and page resolution. None
// of these operations need to load the formula evaluator to inspect an instance.
import type { Contents, Master, VisioShape } from '../model.ts';

const DEEPEST_MASTER = 8;

const shapesById = new WeakMap<Contents, ReadonlyMap<string, VisioShape>>();
function shapesIn(contents: Contents): ReadonlyMap<string, VisioShape> {
  let known = shapesById.get(contents);
  if (!known) {
    const all = new Map<string, VisioShape>(), add = (shapes: readonly VisioShape[]): void => {
      for (const shape of shapes) { all.set(shape.id, shape); if (shape.shapes) add(shape.shapes); }
    };
    add(contents.shapes);
    shapesById.set(contents, known = all);
  }
  return known;
}

// The shape and its successive originals. Older files need this chain while reading, before there are
// views of a page or any values to cache.
export function shapeLevels(shape: VisioShape, masters: ReadonlyMap<string, Master>, parentMaster?: Master): { chain: readonly VisioShape[]; master: Master | undefined; inherited: readonly VisioShape[] | undefined } {
  const master = shape.master === undefined ? undefined : masters.get(shape.master);
  const chain: VisioShape[] = [shape];
  let above: Master | undefined = master ?? parentMaster, wanted = master ? (master.shapes.length === 1 ? master.shapes[0] : undefined) : shape.masterShape === undefined || !above ? undefined : shapesIn(above).get(shape.masterShape);
  while (wanted && chain.length < DEEPEST_MASTER && !chain.includes(wanted)) {
    chain.push(wanted);
    const next: Master | undefined = wanted.master === undefined ? above : masters.get(wanted.master);
    wanted = !next ? undefined : wanted.master !== undefined ? (next.shapes.length === 1 ? next.shapes[0] : undefined) : wanted.masterShape === undefined ? undefined : shapesIn(next).get(wanted.masterShape);
    above = next;
  }
  const inherited = master && master.shapes.length > 1 ? master.shapes : chain[1]?.shapes;
  return { chain, master, inherited };
}

// A group on the page can leave out all the children it has from its master.
// A deletion explicitly mentions that child and must prevent its reappearance.
export function* implicitShapes(shape: VisioShape, inherited: readonly VisioShape[]): IterableIterator<VisioShape> {
  const mentioned = new Set(shape.shapes?.map(({ masterShape }) => masterShape));
  for (const { id, type, deleted } of inherited) {
    if (!deleted && !mentioned.has(id)) yield { cells: {}, sections: {}, id: `${shape.id}.${id}`, type, masterShape: id };
  }
}
