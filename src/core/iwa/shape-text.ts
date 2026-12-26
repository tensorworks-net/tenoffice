// The text of shapes, and of cells of tables on slides, with everything that styles say written out: a presentation of Keynote has styles
// for text by name, for which there is no place on slides.
import type { TextField } from '../drawing/model.ts';
import type { CharacterProps, ParagraphProps } from '../text/properties.ts';
import { embedded, LINE_BREAK, paragraph, run, type Inline, type Paragraph, type RichText } from '../text/text.ts';
import { dateText } from './format.ts';
import type { Message } from './message.ts';
import type { Reading } from './reading.ts';
import { labelOf, numberOf, paragraphsOf, piecesLook, smartOf, type StoryPiece } from './story.ts';
import { characterOf, paragraphOf } from './style.ts';

const USUAL_SIZE = 11;
export const visible = (text: string): string => text.replaceAll('\u2028', LINE_BREAK).replace(/[\0-\x08\x0c-\x1f\ufffc]/g, '');

export interface TextLook { readonly paragraph: ParagraphProps; readonly character: CharacterProps }

export function textLook({ styles }: Reading, style: number | undefined): TextLook {
  return { character: characterOf(styles.look(style, 11)), paragraph: paragraphOf(styles.look(style, 12)) };
}

export function storyText(reading: Reading, storage: Message, usual?: number): RichText {
  const blocks: Paragraph[] = [];
  for (const { style = usual, list, level, start, pieces } of paragraphsOf(storage)) {
    const { character, paragraph: look } = textLook(reading, style), size = character.size ?? USUAL_SIZE;
    const content = pieces.flatMap((piece) => inlinesOf(reading, piece, character, size));
    blocks.push(paragraph(content, { ...look, ...(level && { level }), ...listLook(reading, look, list, level, size, start) }, character));
  }
  return { blocks };
}

function listLook({ styles, pictureOf }: Reading, { indentStart = 0, indentFirst = 0 }: ParagraphProps, list: number | undefined, level: number, size: number, start: number | undefined): ParagraphProps {
  const label = list === undefined ? undefined : labelOf(styles.look(list), level);
  if (!label) return {};
  const picture = pictureOf(label.media), width = label.width * size, isLabeled = label.bullet.type !== 'none';
  const bullet = picture !== undefined ? { type: 'picture' as const, picture, ...(label.bullet.size && { size: label.bullet.size }) } : { ...label.bullet, ...(start !== undefined && label.bullet.type === 'number' && { start }) };
  return { indentStart: indentStart + label.at + (isLabeled ? width : 0), indentFirst: isLabeled ? -width : indentFirst, bullet };
}

function inlinesOf(reading: Reading, piece: StoryPiece, around: CharacterProps, size: number): Inline[] {
  const { file, styles } = reading, smart = smartOf(file, piece.smart), number = numberOf(file, piece.attachment);
  const props = { ...around, ...characterOf(piecesLook(styles, piece), size), ...(smart?.type === 'link' && { link: { url: smart.url } }) };
  if (number) { const field: TextField = { type: 'field', field: number === 'page' ? 'slidenum' : 'slidecount', text: '1' }; return [embedded(field, props)]; }
  if (piece.attachment !== undefined) { reading.missing.add('Drawings in the text of shapes'); return []; }
  const text = smart?.type === 'date' && !piece.text ? dateText(smart.seconds, smart.pattern) : visible(piece.text);
  return text ? [run(text, props)] : [];
}
