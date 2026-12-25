// In Word a cell, a header and a section end with a paragraph, but not here, where a table may be the last. Then there is one
// that takes no room, which is left out when a file is written.
import { equal } from '../../core/equal.ts';
import type { Paragraph } from '../../core/text/text.ts';

export const END: Paragraph = { type: 'paragraph', props: { spaceBefore: 0, spaceAfter: 0, lineSpacing: { exactly: 1 } }, mark: { size: 1 }, content: [] };
export const isOnlyEnd = ({ props: { section: _, ...props }, mark, content }: Paragraph): boolean => !content.length && equal(props, END.props) && equal(mark, END.mark);
