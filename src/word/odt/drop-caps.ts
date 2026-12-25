// Large letters at the start of a paragraph: style:drop-cap in its style (§17.9) ↔ a paragraph of its own before it, in a
// frame that the text runs around, as Word has it.
import { integer, length, round, toLength } from '../../core/odf/values.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Inline } from '../../core/text/text.ts';
import { frameOf, type FrameProps } from '../model.ts';
import type { ParagraphLook, StyleReader } from './styles.ts';

export function withDropCap(block: Block, look: ParagraphLook, styles: StyleReader): readonly Block[] {
  if (!isParagraph(block) || !look.dropCap) return [block];
  const { attributes } = look.dropCap, lines = integer(attributes['style:lines']) ?? 2, wanted = attributes['style:length'], first = block.content.findIndex(({ text }) => text !== undefined);
  const whole = block.content.slice(first).map(({ text }) => text ?? '\ufffc').join(''), count = wanted === 'word' ? /^\S*/.exec(whole)![0].length : integer(wanted) ?? 1;
  if (first < 0 || !count || !whole) return [block];
  const cap: Inline[] = [], rest: Inline[] = block.content.slice(0, first);
  let left = count;
  for (const inline of block.content.slice(first)) {
    const { text, props } = inline;
    if (left <= 0 || text === undefined) {
      rest.push(inline);
      if (text === undefined) left = 0;
      continue;
    }
    // Not in the middle of a character
    const at = Math.min(left, text.length), end = at < text.length && /[\udc00-\udfff]/.test(text[at]!) ? at + 1 : at;
    cap.push({ text: text.slice(0, end), props });
    if (end < text.length) rest.push({ text: text.slice(end), props });
    left -= end;
  }
  if (!cap.length) return [block];
  const style = attributes['style:style-name'], size = block.mark?.size ?? look.below.size ?? 12, distance = length(attributes['style:distance']);
  const large = (props: CharacterProps): CharacterProps => ({ ...styles.span(style, props, look.below), size: round((props.size ?? size) * lines * 1.2, 1) });
  const frame: FrameProps = { dropCap: 'drop', lines, wrap: 'around', ...(distance && { marginX: distance }), x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 } };
  const { pageBreakBefore, list, section: _, indentFirst: __, ...props } = block.props;
  const before: ParagraphProps = { ...props, ...(list && { list }), ...(pageBreakBefore && { pageBreakBefore }), keepWithNext: true, spaceBefore: block.props.spaceBefore ?? 0, spaceAfter: 0, lineSpacing: { exactly: round(size * lines * 1.2, 1) }, frame };
  const { pageBreakBefore: ___, ...after } = block.props;
  return [{ ...block, props: before, content: cap.map(({ text, props: own }) => ({ text: text!, props: large(own) })) }, { ...block, props: after, content: rest }];
}

// The element for a paragraph that is the drop cap of the one after it.
export function dropCapOf(block: Block | undefined): XmlElement | undefined {
  const frame = isParagraph(block) ? frameOf(block.props) : undefined;
  if (!frame?.dropCap || !isParagraph(block)) return undefined;
  const letters = block.content.reduce((sum, { text }) => sum + (text?.length ?? 0), 0);
  return letters ? xml('style:drop-cap', { 'style:lines': frame.lines ?? 3, 'style:length': letters, 'style:distance': frame.marginX ? toLength(frame.marginX) : undefined }) : undefined;
}

