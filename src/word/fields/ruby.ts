// Phonetic guides are fields that draw one text over another: EQ \* jc2 \* "Font:MS Mincho" \* hps10 \o\ad(\s\up 9(small),base).
// Such a field has no result, so who does not know it sees nothing at all.
import { sliceText } from '../../core/text/delta.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { Ruby } from '../model.ts';

export const RUBY_ALIGN = ['center', 'distributeLetter', 'distributeSpace', 'left', 'right', 'rightVertical'];

const CODE = /^(\s*EQ\s+((?:\\\*\s*(?:"[^"]*"|[^\s"\\]+)\s*)+)\\o\s*(?:\\a[a-z]\s*)?\(\s*\\s\s*\\up\s*(\d*)\s*\()(.*?)\)\s*[,;](.*)\)$/is;

export function readRuby({ blocks: [block, ...more] }: RichText): Ruby | undefined {
  if (!block || more.length || !isParagraph(block)) return undefined;
  const code = block.content.map(({ text }) => text ?? '\ufffc').join('').trimEnd(), found = code.endsWith(')') ? CODE.exec(code) : undefined;
  if (!found) return undefined;
  const [all, start = '', options = '', raise, small = '', base = ''] = found, end = all.lastIndexOf(')');
  const align = RUBY_ALIGN[Number(/\bjc(\d)/i.exec(options)?.[1])], size = Number(/\bhps(\d+)/i.exec(options)?.[1]) / 2;
  const piece = (from: number, length: number): RichText => ({ blocks: sliceText({ blocks: [block] }, from, from + length).blocks.map((part) => ({ ...part, open: true })) });
  return {
    type: 'ruby', base: piece(end - base.length, base.length), text: piece(start.length, small.length), ...(align && { align }), ...(raise && { raise: Number(raise) }), ...(size && { size }),
  };
}
