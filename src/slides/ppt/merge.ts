// Beside each shape PowerPoint 2007 and later leave its DrawingML, with the text blotted out: every character is an
// underscore there, for the text itself is in the old records, which other programs change. When there are as many
// characters in both, the formatting is taken from the DrawingML and what is written from the records.
import type { CharacterProps, Hyperlink } from '../../core/text/properties.ts';
import { inlineLength, isParagraph, type Inline, type Paragraph, type RichText } from '../../core/text/text.ts';
import { plainOf } from './plain.ts';
import { isTextShadow } from './text-shadow.ts';

export function mergeText(blotted: RichText, written: RichText): RichText | undefined {
  const over = written.blocks.filter(isParagraph), under = blotted.blocks.filter(isParagraph);
  if (over.length !== under.length) return undefined;
  const blocks = under.flatMap((block, i): Paragraph[] => {
    const content = mergeContent(block.content, over[i]!.content);
    return content ? [{ ...block, ...(block.mark && { mark: withShadow(block.mark, over[i]!.mark) }), content }] : [];
  });
  return blocks.length === under.length ? { blocks } : undefined;
}

// Undefined if one has more characters than the other.
function mergeContent(blotted: readonly Inline[], written: readonly Inline[]): Inline[] | undefined {
  const result: Inline[] = [], from = new Cursor(written);
  for (const { text, embed, props } of blotted) {
    if (embed) {
      // Fields that the records know are marks there, and other ones, and formulas, are the characters that they showed.
      const mark = from.next()?.embed, plain = mark ? 1 : plainOf(embed, props).length, pieces = from.take(plain);
      if (!pieces) return undefined;
      result.push({ embed: embed.type === 'field' && mark?.type === 'field' ? { ...mark, ...embed } : embed, props: withLink(props, pieces[0]?.props.link) });
      continue;
    }
    const pieces = from.take(text?.length ?? 0);
    if (!pieces) return undefined;
    for (const piece of pieces) {
      const looks = withShadow(withLink(props, piece.props.link), piece.props);
      if (piece.embed) result.push({ embed: piece.embed, props: looks });
      else add(result, piece.text ?? '', looks);
    }
  }
  return from.next() ? undefined : result;
}

// Links in the DrawingML lead to parts that are not with it. But only there is it said that one has the color of its text.
const withLink = ({ link: under, ...props }: CharacterProps, link: Hyperlink | undefined): CharacterProps =>
  (link ? { ...props, link: under?.color ? { ...link, color: under.color } : link } : props);

// The shadow of the records has its color from the background that there is now, whatever was right when the DrawingML was made.
const withShadow = ({ effects, ...props }: CharacterProps, written: CharacterProps | undefined): CharacterProps =>
  (!effects || !isTextShadow(effects) ? { ...props, ...(effects && { effects }) } : { ...props, ...(written?.effects && { effects: written.effects }) });

// Runs that look the same are one.
export function add(result: Inline[], text: string, props: CharacterProps): void {
  const last = result.at(-1);
  if (last?.text !== undefined && JSON.stringify(last.props) === JSON.stringify(props)) result[result.length - 1] = { text: last.text + text, props: last.props };
  else result.push({ text, props });
}

// Goes through the text piece by piece.
class Cursor {
  readonly #content: readonly Inline[];
  #index = 0;
  #from = 0;

  constructor(content: readonly Inline[]) { this.#content = content.filter((inline) => inlineLength(inline) > 0); }

  next(): Inline | undefined { return this.#content[this.#index]; }

  // The next characters, or undefined if there are not so many.
  take(length: number): Inline[] | undefined {
    const pieces: Inline[] = [];
    for (let left = length; left > 0;) {
      const inline = this.next();
      if (!inline) return undefined;
      const piece = inline.text === undefined ? inline : { text: inline.text.slice(this.#from, this.#from + left), props: inline.props }, taken = inlineLength(piece);
      pieces.push(piece);
      left -= taken;
      this.#from += taken;
      if (this.#from >= inlineLength(inline)) [this.#index, this.#from] = [this.#index + 1, 0];
    }
    return pieces;
  }
}
