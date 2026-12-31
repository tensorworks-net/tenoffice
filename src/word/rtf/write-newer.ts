// What is newer than the shapes of RTF: looks from the theme, effects, charts, diagrams. They are written in the nearest way
// that those have, and in full as DrawingML beside them (`metroBlob`), as Word does.
import { paintAnyChart } from '../../core/chart/paint/complete.ts';
import type { Color } from '../../core/color.ts';
import { sizeOf } from '../../core/drawing/edit/media.ts';
import type { Drawing, Frame, Shape } from '../../core/drawing/model.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { entryOf } from '../../core/entries.ts';
import { isEnough, withoutStyle, writtenFonts, type ArtPictureStore, type ArtProps } from '../../core/ole/art/index.ts';
import type { RichText } from '../../core/text/text.ts';
import { withLetters } from '../resolve/index.ts';
import { asOlder, besideShape, isWordArt, withStyleColor } from '../doc/write-newer.ts';
import type { Numbers } from './numbers.ts';

// The properties that a shape is written with.
export interface OldLook { readonly type: number; readonly props: ArtProps; readonly isFlipped: boolean }
export interface OldLooks {
  readonly pictures: ArtPictureStore;      // where those that `of` has the numbers of are
  of(drawing: Drawing, frame: Frame): OldLook;
  box(frame: Frame): Frame;                // as in the file
  scheme(index: number): Color | undefined;
}

export class Newer {
  readonly #document;
  readonly #environment: DrawingEnvironment;

  constructor({ document, colors }: Numbers) {
    const { theme, media } = document;
    this.#document = document;
    this.#environment = { fonts: writtenFonts, theme, colors, images: (id) => sizeOf(entryOf(media, id)), chart: paintAnyChart };
  }

  // Charts and diagrams as their picture, or else drawn as shapes.
  shapes(drawing: Drawing): Drawing { return asPicture(asOlder(withLetters(this.#document, drawing), this.#environment, this.#document.media, () => {})); }

  // A shape with all of its looks, and its text with the color it has from them.
  own<D extends Drawing>(drawing: D): D { return withoutStyle(drawing, this.#document.theme); }
  text(shape: Shape): RichText | undefined { return withStyleColor(shape, this.#document); }

  // Undefined where the old properties say all there is.
  beside(drawing: Drawing, looks: OldLooks): Uint8Array | undefined {
    // The text itself is in shptxt. Its DrawingML placeholder is for part zero of the first text (lTxid).
    return isAllSaid(drawing, looks) ? undefined : besideShape(drawing, this.#document.media, (shape) => (shape.text && !isWordArt(shape) ? 0x10000 : undefined));
  }
}

function isAllSaid(drawing: Drawing, looks: OldLooks): boolean {
  if (drawing.type === 'group') return !drawing.fill && !drawing.effects && drawing.children.every((child) => isAllSaid(child, looks));
  const { frame = { x: 0, y: 0, width: 0, height: 0 } } = drawing, { type, props, isFlipped } = looks.of(drawing, frame);
  return isEnough(drawing, { type, props, flags: [...(frame.flipH ? ['flipH' as const] : []), ...(isFlipped ? ['flipV' as const] : [])], box: looks.box(frame) }, looks);
}

function asPicture(drawing: Drawing): Drawing {
  if (drawing.type === 'group') {
    const children = drawing.children.map(asPicture);
    return children.some((child, i) => child !== drawing.children[i]) ? { ...drawing, children } : drawing;
  }
  if (drawing.type === 'picture' || drawing.type === 'shape' || drawing.type === 'object' || !('image' in drawing) || !drawing.image) return drawing;
  const { id, name, description, frame, image } = drawing;
  return { type: 'picture', id, ...(name && { name }), ...(description && { description }), ...(frame && { frame }), image };
}
