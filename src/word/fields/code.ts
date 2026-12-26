// The code of a field as readers find it: text with a look, in which there may be pictures, paragraphs and other fields.
import { equal } from '../../core/equal.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { sliceText } from '../../core/text/delta.ts';
import { isParagraph, type Inline, type RichText } from '../../core/text/text.ts';
import type { FieldStart } from '../model.ts';

// As text, and as it stood there if there is more to it than that. `look` is what the start of the field says of all of it.
export function instructionOf(code: RichText, look: CharacterProps = {}): Pick<FieldStart, 'instruction' | 'code'> {
  let instruction = '', more = code.blocks.length > 1;
  for (const block of code.blocks) {
    if (!isParagraph(block)) continue;
    if (instruction) instruction += ' ';
    for (const { text, embed } of block.content) {
      if (text !== undefined) instruction += text;
      else if (embed?.type === 'fieldStart') {
        instruction += `\x13 ${(embed as FieldStart).instruction} \x14`;
        more ||= (embed as FieldStart).code !== undefined;
      } else if (embed?.type === 'fieldEnd') instruction += '\x15';
      else more = true;
    }
  }
  more ||= labelOf(code).some(({ props }) => !equal(props, look));
  return { instruction: instruction.trim(), ...(more && { code }) };
}

// How its first letter looks, as what is computed for the field does.
export const lookOf = ({ blocks }: RichText): CharacterProps | undefined =>
  (blocks.flatMap((block) => (isParagraph(block) ? block.content : [])) as readonly Inline[]).find(({ text }) => text?.trim())?.props;

// Buttons have no result: they show what their code says after the name of a macro or place, as it is formatted there. Readers
// put it where the result would be.
export function labelOf(code: RichText): readonly Inline[] {
  const [block] = code.blocks;
  if (!block || !isParagraph(block)) return [];
  const text = block.content.map(({ text: own }) => own ?? '\ufffc').join(''), name = /^\s*(?:MACRO|GOTO)BUTTON\s+[^\s\\\ufffc][^\s\ufffc]*\s+/i.exec(text)?.[0];
  const label = name && name.length < text.length ? sliceText({ blocks: [block] }, name.length, text.length).blocks[0] : undefined;
  return label && isParagraph(label) ? label.content : [];
}
