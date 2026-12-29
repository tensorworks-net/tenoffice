// How many shapes a drawing has that are nowhere in its file but in a master. Each copy of a master has all of the master's shapes
// that it does not mention, so a few thousand bytes can stand for a thousand copies of a group of thousands: such a file is refused
// before somebody asks for its pages.
import { ExcessError } from '../../core/package/inflate.ts';
import type { Contents, Master, VisioDocument, VisioShape } from '../model.ts';

const MOST = 2 ** 16;                      // drawings that we know have some dozens

export function checkCopies({ pages, masters }: Pick<VisioDocument, 'pages' | 'masters'>): void {
  const known = new Map(masters.map((one) => [one.id, one])), shapesOf = new Map<Contents, Map<string, VisioShape>>(), sizes = new Map<VisioShape, number>();
  let count = 0;
  const sizeOf = (shape: VisioShape): number => {
    let size = sizes.get(shape);
    if (size === undefined) sizes.set(shape, size = (shape.shapes ?? []).reduce((sum, one) => sum + sizeOf(one), 1));
    return size;
  };
  const within = (master: Master, id: string): VisioShape | undefined => {
    let all = shapesOf.get(master);
    if (!all) {
      const found = all = new Map<string, VisioShape>(), add = (shapes: readonly VisioShape[]): void => { for (const one of shapes) { found.set(one.id, one); add(one.shapes ?? []); } };
      add(master.shapes);
      shapesOf.set(master, all);
    }
    return all.get(id);
  };
  const look = (shape: VisioShape, above: Master | undefined): void => {
    if (shape.deleted) return;
    const own = shape.master === undefined ? undefined : known.get(shape.master), master = own ?? above;
    const from = own ? (own.shapes.length > 1 ? own.shapes : own.shapes[0]?.shapes) : master && shape.masterShape !== undefined ? within(master, shape.masterShape)?.shapes : undefined;
    if (from?.length) {
      const mentioned = new Set(shape.shapes?.map(({ masterShape }) => masterShape));
      for (const one of from) {
        if (!mentioned.has(one.id)) count += sizeOf(one);
        if (count > MOST) throw new ExcessError('The drawing has too many copies of large masters');
      }
    }
    for (const one of shape.shapes ?? []) look(one, master);
  };
  for (const { shapes } of [...pages, ...masters]) for (const shape of shapes) look(shape, undefined);
}
