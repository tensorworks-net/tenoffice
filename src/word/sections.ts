// The sections of a document from outside of its text.
import { isParagraph } from '../core/text/text.ts';
import { sectionOf, type SectionProps, type WordDocument } from './model.ts';

export const allSections = ({ body, section }: WordDocument): SectionProps[] => [...body.blocks.flatMap((block) => (isParagraph(block) ? sectionOf(block.props) ?? [] : [])), section];

// The document with another first section: that of the paragraph that ends it, or its own if there is but one.
export function withFirstSection(document: WordDocument, change: (section: SectionProps) => SectionProps): WordDocument {
  const { blocks } = document.body, index = blocks.findIndex((block) => isParagraph(block) && sectionOf(block.props)), last = blocks[index];
  if (!isParagraph(last)) return { ...document, section: change(document.section) };
  return { ...document, body: { blocks: blocks.with(index, { ...last, props: { ...last.props, section: change(sectionOf(last.props)!) } }) } };
}
