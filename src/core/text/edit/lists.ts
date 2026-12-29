// Bullets, and letters that become larger and smaller, for texts in shapes. Documents of Word have lists of their own.
import type { Bullet, ParagraphProps } from '../properties.ts';
import type { TextContext } from './context.ts';
import { formatParagraphRanges, formatRanges } from './format.ts';
import type { TextEdit, TextSelection } from './selection.ts';

const DOT: Bullet = { type: 'character', text: '•', font: 'Arial' };
const HANG = 22.5;

// Gives the paragraphs bullets or numbers, or takes them away if all have such already. What they would have without
// saying so is not said.
export function toggleBullets<D>(document: D, selection: TextSelection, context: TextContext<D>, bullet: Bullet = DOT): TextEdit {
  const ranges = context.ranges(document, selection), kind = (props: ParagraphProps): string => `${props.bullet?.type ?? 'none'} ${props.bullet?.type === 'number' ? props.bullet.scheme : props.bullet?.type === 'character' ? props.bullet.text : ''}`;
  let all = true;
  formatParagraphRanges(document, ranges, ({ paragraph }, { path }) => { all &&= kind(context.paragraph(document, path, paragraph)) === kind({ bullet }); return {}; });
  const ops = formatParagraphRanges(document, ranges, ({ paragraph }, { path }) => {
    const { bullet: _, indentStart: __, indentFirst: ___, ...rest } = paragraph.props, plain = context.paragraph(document, path, { ...paragraph, props: rest });
    if (all) return (plain.bullet?.type ?? 'none') === 'none' ? { bullet: null, indentStart: null, indentFirst: null } : { bullet: { type: 'none' }, indentStart: (plain.indentStart ?? 0) + (plain.indentFirst ?? 0), indentFirst: 0 };
    if (kind(plain) === kind({ bullet })) return { bullet: null, indentStart: null, indentFirst: null };
    return { bullet, ...((plain.indentFirst ?? 0) < 0 ? { indentStart: null, indentFirst: null } : { indentStart: (plain.indentStart ?? 0) + HANG, indentFirst: -HANG }) };
  });
  return { ops, selection };
}

const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96];

// Each letter to the next size there is in the menu; beyond its ends by ones and tens.
export const resizeText = <D>(document: D, selection: TextSelection, context: TextContext<D>, direction: 1 | -1): TextEdit => ({
  selection, ops: formatRanges(document, context.ranges(document, selection), ({ props, paragraph }, { path }) => {
    const size = context.character(document, path, paragraph!, props).size ?? 18;
    const next = direction > 0 ? SIZES.find((step) => step > size + 0.01) ?? size + 10 : SIZES.findLast((step) => step < size - 0.01) ?? size - 1;
    return { size: Math.max(1, Math.min(4000, size > 96 && direction < 0 ? Math.max(96, size - 10) : size < 8 && direction > 0 ? Math.min(8, size + 1) : next)) };
  }),
});
