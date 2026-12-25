// The sections around an index (§17.16.5.28): with \c it stands in a section of its own, whose columns that is the number
// of. The text before it ends its section in the paragraph with the beginning of the field, and the index ends its own in
// an empty one behind the last entry, both within the result. So making the index anew must keep or make them.
import { edited, type Insertion } from '../../core/text/edit/pieces.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { blockStarts, isParagraph } from '../../core/text/text.ts';
import { sectionOf, type SectionProps } from '../model.ts';
import type { Here } from './context.ts';
import type { Instruction } from './instruction.ts';

export interface IndexColumns {
  readonly section: SectionProps;          // of the index
  readonly before?: ParagraphProps;        // of the paragraphs that end the sections
  readonly after: ParagraphProps;
}

// Undefined: it stands in the text as it is.
export function columnsOf({ switches }: Instruction, here: Here): IndexColumns | undefined {
  const { document, memory, place: { at: { text, paragraph }, start, end } } = here, given = Number(switches.get('c')), count = given >= 1 && given <= 4 ? Math.floor(given) : undefined;
  const starts = blockStarts(text), own = starts.findLastIndex((offset) => offset <= start);
  const ending = text.blocks.flatMap((block, i) => (isParagraph(block) && block.props.section && starts[i + 1]! > start + 1 && starts[i + 1]! <= end ? block.props : []));
  const last = ending.at(-1), old = last && sectionOf(last);
  if (last && old) {
    const section = withColumns(old, count);
    return { section, ...(ending.length > 1 && { before: ending[0] }), after: { ...last, section } };
  }
  if (count === undefined || text !== document.body) return undefined;
  const following = text.blocks.findIndex((block, i) => i >= own && isParagraph(block) && block.props.section);
  const block = text.blocks[following], around = (isParagraph(block) && sectionOf(block.props)) || document.section;
  if ((around.columns?.count ?? 1) === count) return undefined;
  // What is behind the index goes on where that ends, and with the numbers of its pages.
  const { headers: _, footers: __, formatChange: ___, pageNumbers: { start: first, ...numbers } = {}, ...others } = around;
  if (following < 0) memory.changes.push({ path: ['section', 'start'], set: 'continuous' }, ...(first === undefined ? [] : [{ path: ['section', 'pageNumbers', 'start'], set: undefined }]));
  else memory.changes.push(...edited(['body'], [{ at: starts[following + 1]! - 1, retain: 1, paragraph: { section: { ...around, start: 'continuous', ...(around.pageNumbers && { pageNumbers: numbers }) } } }]));
  const section = withColumns({ ...others, start: 'continuous', ...(Object.keys(numbers).length && { pageNumbers: numbers }) }, count);
  return { section, before: { ...paragraph.props, section: around }, after: { section } };
}

const withColumns = (section: SectionProps, count: number | undefined): SectionProps =>
  (count === undefined || (section.columns?.count ?? 1) === count ? section : { ...section, columns: { count, gap: 36 } });

export const inColumns = (entries: readonly Insertion[], { before, after }: IndexColumns): Insertion[] =>
  [...(before ? [{ insert: '\n', paragraph: before }] : []), ...entries, { insert: '\n', paragraph: after }];
