// Text boxes that are linked: the first holds a text, and what does not fit into it goes on in the next. Which they are,
// and where; shapes.ts says what comes to stand in each.
import type { Path } from '../../core/document/op.ts';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import type { RichText } from '../../core/text/text.ts';
import type { InlineDrawing, WordDocument } from '../model.ts';
import { withPaths } from './within.ts';

export interface LinkedBox {
  readonly shape: Shape;
  readonly path: Path;                     // of the shape in the document
}
// The boxes that belong together, by what says so in each of them.
export type LinkedBoxes = ReadonlyMap<NonNullable<Shape['textFlow']>, readonly LinkedBox[]>;

export function linkedBoxes({ body, headers }: WordDocument): LinkedBoxes {
  const result = new Map<NonNullable<Shape['textFlow']>, readonly LinkedBox[]>();
  const inHeaders = Object.entries(headers).map(([id, text]) => [['headers', id], text] as const);
  const texts: readonly (readonly [Path, RichText])[] = [[['body'], body], ...inHeaders];
  for (const [root, text] of texts) {
    // Copies of boxes have the same names. They come in the order of the text, so those of one copy are found together.
    const found = new Map<string, { copies: LinkedBox[][]; counts: Map<number, number> }>();
    for (const { embed, path } of withPaths(text, root)) {
      if (embed.type !== 'drawing') continue;
      for (const box of shapesIn((embed as InlineDrawing).drawing, [...path, 'drawing'])) {
        const { id, part } = box.shape.textFlow ?? {};
        if (id === undefined || part === undefined) continue;
        let group = found.get(id);
        if (!group) found.set(id, (group = { copies: [], counts: new Map() }));
        // A large or missing sequence number must not make a sparse array of that length. The nth occurrence
        // of a part belongs to the nth copy of the chain.
        const index = group.counts.get(part) ?? 0;
        group.counts.set(part, index + 1);
        (group.copies[index] ??= []).push(box);
      }
    }
    for (const { copies } of found.values()) for (const boxes of copies) {
      boxes.sort((a, b) => a.shape.textFlow!.part - b.shape.textFlow!.part);
      for (const { shape } of boxes) result.set(shape.textFlow!, boxes);
    }
  }
  return result;
}

function* shapesIn(drawing: Drawing, path: Path): Generator<LinkedBox> {
  if (drawing.type === 'shape') yield { shape: drawing, path };
  if (drawing.type === 'group') for (const [i, child] of drawing.children.entries()) yield* shapesIn(child, [...path, 'children', i]);
}
