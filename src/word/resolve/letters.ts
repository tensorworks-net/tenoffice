// The letters of WordArt. Older formats have them as a part of the shape, and OpenDocument their looks: there the styles of the
// document do not hold, so that they are given all that those say.
import type { Drawing } from '../../core/drawing/model.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { placeWith, resolveParagraph } from './paragraph.ts';
import { themeFont } from './character.ts';
import { resolveRun } from './run.ts';

// The same drawing if there are none in it.
export function withLetters(document: WordDocument, drawing: Drawing): Drawing {
  if (drawing.type === 'group') {
    const children = drawing.children.map((child) => withLetters(document, child));
    return children.some((child, i) => child !== drawing.children[i]) ? { ...drawing, children } : drawing;
  }
  if (drawing.type !== 'shape' || !drawing.text || (drawing.body?.warp?.preset ?? 'textNoShape') === 'textNoShape') return drawing;
  const color = drawing.style?.font?.color, place = color && placeWith(color);
  const blocks = drawing.text.blocks.map((block) => {
    if (!isParagraph(block)) return block;
    const paragraph = resolveParagraph(document, block.props, place), { align } = paragraph.props;
    return { ...block, props: { ...block.props, ...(align && { align }) }, content: block.content.map((inline) => ({ ...inline, props: lettersOf(document, resolveRun(document, inline.props, paragraph).props) })) };
  });
  return { ...drawing, text: { ...drawing.text, blocks } };
}

function lettersOf(document: WordDocument, { style: _, ...props }: CharacterProps): CharacterProps {
  const { font } = props;
  return font ? { ...props, font: Object.fromEntries(Object.entries(font).map(([script, name]) => [script, (typeof name === 'string' && name.startsWith('+') && themeFont(name, document)) || name])) } : props;
}
