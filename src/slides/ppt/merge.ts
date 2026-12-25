// Beside each shape PowerPoint 2007 and later leave its DrawingML, with the text blotted out: every character is an
// underscore there, for the text itself is in the old records, which other programs change. When there are as many
// characters in both, the formatting is taken from the DrawingML and what is written from the records.
import type { CharacterProps, Hyperlink } from '../../core/text/properties.ts';
import { inlineLength, isParagraph, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';

const lengthOf = ({ content }: Paragraph): number => content.reduce((sum, inline) => sum + inlineLength(inline), 0);

export function mergeText(blotted: RichText, written: RichText): RichText | undefined {
  const over = written.blocks.filter(isParagraph), under = blotted.blocks.filter(isParagraph);
  if (over.length !== under.length || over.some((block, i) => lengthOf(block) !== lengthOf(under[i]!))) return undefined;
  return { blocks: under.map((block, i) => ({ ...block, content: mergeContent(block.content, over[i]!.content) })) };
}

function mergeContent(blotted: readonly Inline[], written: readonly Inline[]): Inline[] {
  const result: Inline[] = [];
  const next = pieces(written);
  for (const { text, embed, props } of blotted) {
    for (let left = text === undefined ? 1 : text.length; left > 0;) {
      const piece = next(left), length = inlineLength(piece), looks = withLink(props, piece.props.link);
      // Fields are in both, but only DrawingML knows all of them. Where only one has a field it is believed.
      if (embed) result.push({ embed: embed.type === 'field' && piece.embed?.type === 'field' ? { ...piece.embed, ...embed } : embed, props: looks });
      else if (piece.embed) result.push({ embed: piece.embed, props: looks });
      else add(result, piece.text ?? '', looks);
      left -= length;
    }
  }
  return result;
}

// Links in the DrawingML lead to parts that are not with it.
const withLink = ({ link: _, ...props }: CharacterProps, link: Hyperlink | undefined): CharacterProps => (link ? { ...props, link } : props);

function add(result: Inline[], text: string, props: CharacterProps): void {
  const last = result.at(-1);
  if (last?.text !== undefined && JSON.stringify(last.props) === JSON.stringify(props)) result[result.length - 1] = { text: last.text + text, props: last.props };
  else result.push({ text, props });
}

// Hands out the text in pieces of at most the length asked for.
function pieces(content: readonly Inline[]): (most: number) => Inline {
  let index = 0, from = 0;
  return (most) => {
    while (index < content.length - 1 && from >= inlineLength(content[index]!)) [index, from] = [index + 1, 0];
    const inline = content[index]!;
    if (inline.text === undefined) {
      from = 1;
      return inline;
    }
    const text = inline.text.slice(from, from + most);
    from += text.length;
    return { text, props: inline.props };
  };
}
