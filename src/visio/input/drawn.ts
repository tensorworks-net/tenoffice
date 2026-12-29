// What somebody is dragging or drawing, for the others who see the page: the shapes that are not as they are in the drawing yet. They
// are laid over it there, by their ids, and are gone when what became of them is in it, or nothing did.
import type { VisioDocument, VisioShape } from '../model.ts';
import { fits } from '../edit/fits.ts';

export interface Drawn {
  readonly page: string;                   // its id
  readonly shapes: readonly VisioShape[];
}

const MOST = 200;                          // shapes: with more, the others see what became of them when it is there

// `shown` is the drawing as it would be if that were let go of now. Undefined: nothing is any different.
export function drawnOf(drawing: VisioDocument, shown: VisioDocument, page: number): Drawn | undefined {
  const before = drawing.pages[page], after = shown.pages[page];
  if (!before || !after || before.shapes === after.shapes) return undefined;
  const known = new Set(before.shapes), shapes = after.shapes.filter((shape) => !known.has(shape));
  return shapes.length && shapes.length <= MOST ? { page: after.id, shapes } : undefined;
}

// A shape that is new to the page has a number that somebody here may have taken for another one meanwhile, so it says that it is new.
const NEW = 'new:';
export const named = (drawing: VisioDocument, { page, shapes }: Drawn): Drawn => {
  const known = new Set(drawing.pages.find(({ id }) => id === page)?.shapes.map(({ id }) => id));
  return { page, shapes: shapes.map((shape) => (known.has(shape.id) ? shape : { ...shape, id: `${NEW}${shape.id}` })) };
};

export function withDrawn(drawing: VisioDocument, drawn: readonly Drawn[]): VisioDocument {
  return drawn.reduce<VisioDocument>((document, { page: id, shapes }) => {
    const index = document.pages.findIndex((page) => page.id === id), page = document.pages[index];
    if (!page) return document;
    const over = new Map(shapes.map((shape) => [shape.id, shape])), own = page.shapes.map((shape) => over.get(shape.id) ?? shape), added = shapes.filter((shape) => shape.id.startsWith(NEW));
    return { ...document, pages: document.pages.with(index, { ...page, shapes: [...own, ...added] }) };
  }, drawing);
}

// Whether something that has come from elsewhere can be laid over a drawing.
export function isDrawn(value: unknown): value is Drawn {
  if (typeof value !== 'object' || value === null || !('page' in value) || typeof value.page !== 'string') return false;
  return 'shapes' in value && Array.isArray(value.shapes) && value.shapes.length <= MOST && value.shapes.every((shape) => fits(['pages', '*', 'shapes', '*'], shape));
}
