import { isParagraph, type Inline, type RichText } from '../../core/text/text.ts';
import type { Ruby } from '../model.ts';
import { rubyCode } from '../rtf/fields-write.ts';

// The code of the field: both texts, and between them what makes one of them.
export function writeRuby(ruby: Ruby): RichText {
  const { before, between, after } = rubyCode(ruby), plain = (text: string): Inline => ({ text, props: {} });
  const contentOf = ({ blocks }: RichText): readonly Inline[] => blocks.flatMap((block) => (isParagraph(block) ? block.content : []));
  return { blocks: [{ type: 'paragraph', props: {}, content: [plain(` ${before}`), ...contentOf(ruby.text), plain(between), ...contentOf(ruby.base), plain(after)] }] };
}
