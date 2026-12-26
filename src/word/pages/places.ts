// About where pages begin, for what lies on a page and not in the text. Fonts are not known to a reader, so letters are taken to be half as
// wide as they are high. Where somebody has ended a page or a section it is exact.
import { isParagraph, type Block } from '../../core/text/text.ts';
import { sectionOf, type SectionProps, type Table } from '../model.ts';
import { numberOf } from './styles.ts';

// The first block of each page.
export function pageStarts(blocks: readonly Block[], { width, height, marginLeft, marginRight, marginTop, marginBottom }: SectionProps): number[] {
  const across = Math.max(36, width - marginLeft - marginRight), room = Math.max(72, height - marginTop - marginBottom), starts = [0];
  let filled = 0, isNew = false;
  for (const [i, block] of blocks.entries()) {
    const tall = heightOf(block, across), props = isParagraph(block) ? block.props : {};
    if (i && (isNew || props.pageBreakBefore)) { starts.push(i); filled = 0; }
    else if (filled && filled + tall > room) { starts.push(i); filled = 0; }
    for (filled += tall; filled > room; filled -= room) starts.push(Math.min(i + 1, blocks.length - 1));
    const section = sectionOf(props);
    isNew = section !== undefined && blocks[i + 1] !== undefined;
  }
  return starts;
}

function heightOf(block: Block, across: number): number {
  if (!isParagraph(block)) return block.type === 'table' ? (block as Table).rows.reduce((sum, { props }) => sum + (props.height?.points ?? 20), 0) : 0;
  let wide = 0, size = block.mark?.size ?? 11, tall = 0;
  for (const { text, embed, props } of block.content) {
    if (text !== undefined) { size = Math.max(size, props.size ?? 11); wide += (text.length * (props.size ?? 11)) / 2; }
    else if (embed?.type === 'drawing' && !('anchor' in embed)) tall += numberOf((embed as { readonly drawing?: { readonly frame?: { readonly height: number } } }).drawing?.frame?.height);
  }
  const { lineSpacing, spaceBefore, spaceAfter } = block.props, line = lineSpacing && 'exactly' in lineSpacing ? lineSpacing.exactly : size * 1.2 * (lineSpacing && 'multiple' in lineSpacing ? lineSpacing.multiple : 1);
  return Math.max(1, Math.ceil(wide / across)) * line + tall + numberOf(spaceBefore) + numberOf(spaceAfter);
}
