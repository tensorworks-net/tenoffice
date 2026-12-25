// Whether the records say all there is of a shape's text, so that no DrawingML has to: characters with fonts, as cells have
// them, and one alignment for all.
import type { Color } from '../../../core/color.ts';
import type { Drawing } from '../../../core/drawing/model.ts';
import type { CharacterProps, ParagraphProps } from '../../../core/text/properties.ts';
import { isParagraph } from '../../../core/text/text.ts';
import { HORIZONTAL } from '../read/drawings.ts';

type Checks<T> = { readonly [K in keyof T]?: (value: NonNullable<T[K]>) => boolean };

const LONGEST_FONT = 31, UNDERLINES = ['none', 'single', 'double'];
const always = (): boolean => true;
const passes = <T extends object>(value: T, checks: Checks<T>): boolean =>
  (Object.entries(value) as [keyof T, T[keyof T]][]).every(([name, one]) =>
    one === undefined || (checks[name]?.(one as NonNullable<T[keyof T]>) ?? false));

const checksOf = (isKnown: (color: Color) => boolean): Checks<CharacterProps> => ({
  bold: always, italic: always, script: always, color: isKnown,
  underline: (kind) => UNDERLINES.includes(kind), strike: (kind) => kind === 'none' || kind === 'single',
  size: (size) => Number.isInteger(size * 20),
  font: (font) => passes(font, { latin: (name) => name.length > 0 && name.length <= LONGEST_FONT && !name.startsWith('+') }),
});

// `isKnown` tells the colors that the palette has.
export function isTextEnough(drawing: Drawing, isKnown: (color: Color) => boolean): boolean {
  if (drawing.type !== 'shape' || !drawing.text) return true;
  if (drawing.listStyle || drawing.body?.warp) return false;
  const { blocks } = drawing.text, checks = checksOf(isKnown), first = blocks.find(isParagraph)?.props.align;
  const paragraph: Checks<ParagraphProps> = { align: (align) => align === first && HORIZONTAL.some((one) => one === align) };
  return blocks.every((block) => isParagraph(block) && block.props.align === first && passes(block.props, paragraph)
    && passes(block.mark ?? {}, checks)
    && block.content.every(({ text, props }) =>
      text && !text.includes('\v') && props.font && props.size && passes(props, checks)));
}
