// Indents are said in points and, in East Asian documents, in characters as well, which win. Whoever sets one in points means that
// one: the characters go, and where a style or a level of a list has them they become 0, which is how Word says that they do not count.
import type { Path } from '../../core/document/op.ts';
import { patch, type Patch } from '../../core/text/delta.ts';
import { NO_LIST, type ParagraphProps } from '../../core/text/properties.ts';
import type { Paragraph } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { styleSheet } from '../resolve/styles.ts';
import { WORD } from './context.ts';

// The first line comes first, for what hangs in characters moves the start.
const SIDES = [['indentFirst', 'indentFirstChars'], ['indentStart', 'indentStartChars'], ['indentEnd', 'indentEndChars']] as const;
const PROBE = 1234;

// `change` with what it takes for its indents to be seen.
export function inPoints(document: WordDocument, path: Path, paragraph: Paragraph, change: Patch<ParagraphProps>): Patch<ParagraphProps> {
  let result = change;
  for (const [side, chars] of SIDES) {
    const value = change[side];
    if (value === undefined || change[chars] !== undefined) continue;
    // Without a value that of the style is meant, but for a new item, which is as its list says.
    const isSaid = value !== null || (change.list && change.list.id !== NO_LIST.id && styleSheet(document).level(change.list)?.paragraph?.[chars] === undefined);
    const wins = isSaid && WORD.paragraph(document, path, { ...paragraph, props: patch(paragraph.props, { ...result, [side]: PROBE, [chars]: null }) })[side] !== PROBE;
    if (wins) result = { ...result, [chars]: 0 };
    else if (paragraph.props[chars] !== undefined) result = { ...result, [chars]: null };
  }
  return result;
}
