// Text that is made smaller to stay in its shape. PowerPoint puts what comes of it into the records, sizes in whole points and
// lines closer together, and only the DrawingML beside them says from what and by how much.
import { cascadeCharacter, cascadeParagraph } from '../../core/drawing/list-style.ts';
import type { ListStyle, TextBody } from '../../core/drawing/model.ts';
import type { CharacterProps, LineSpacing, ParagraphProps, Spacing } from '../../core/text/properties.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';

interface Fit { readonly scale: number; readonly spacing: number }

const DEFAULT_SIZE = 18, CLOSEST = 0.1;

// Undefined if the text is as large as it says.
export function shrinking(body: TextBody | undefined): Fit | undefined {
  if (body?.fit?.type !== 'text') return undefined;
  const { scale = 1, spacing = 1 } = body.fit;
  return (scale < 1 || spacing < 1) && scale > 0 ? { scale, spacing } : undefined;
}

export function shrunkText(text: RichText, { scale, spacing }: Fit, styles: readonly (ListStyle | undefined)[]): RichText {
  const space = (value: Spacing): Spacing => (typeof value === 'number' ? value * scale : value);
  const lines = (given: LineSpacing | undefined): LineSpacing => {
    if (given && 'exactly' in given) return { exactly: given.exactly * scale };
    if (given && 'atLeast' in given) return { atLeast: given.atLeast * scale };
    return { multiple: Math.max(CLOSEST, (given?.multiple ?? 1) - (1 - spacing)) };
  };
  return { ...text, blocks: text.blocks.map((block) => {
    if (!isParagraph(block)) return block;
    const level = block.props.level ?? 0, below = cascadeCharacter(styles, level).size ?? DEFAULT_SIZE;
    const smaller = (props: CharacterProps): CharacterProps => ({ ...props, size: Math.max(1, Math.round((props.size ?? below) * scale)) });
    const { lineSpacing, spaceBefore, spaceAfter } = cascadeParagraph(styles, level, block.props);
    const props: ParagraphProps = {
      ...block.props, lineSpacing: lines(lineSpacing),
      ...(spaceBefore !== undefined && { spaceBefore: space(spaceBefore) }), ...(spaceAfter !== undefined && { spaceAfter: space(spaceAfter) }),
    };
    return { ...block, props, content: block.content.map((inline) => ({ ...inline, props: smaller(inline.props) })), mark: smaller(block.mark ?? {}) };
  }) };
}
