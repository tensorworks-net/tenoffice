// Several documents as one, such as the letters of a mail merge: one after the other, each from a new page on.
import { omit } from '../../core/text/edit/index.ts';
import { isParagraph, paragraph, type Block, type Paragraph, type RichText } from '../../core/text/text.ts';
import { sectionOf, type ListDefinition, type SectionProps, type WordDocument } from '../model.ts';
import { definitionOf } from '../resolve/styles.ts';
import { withFirstSection } from '../sections.ts';
import { onlyNeeded, rewrite } from './clipboard/content.ts';
import { Host } from './clipboard/host.ts';
import { headersOf } from './compare/sections.ts';

const EMPTY = 'empty', KINDS = ['headers', 'footers'] as const;

// Settings and the theme are those of the first. Styles of others that look different come along beside its own.
export function joinDocuments([first, ...others]: readonly WordDocument[]): WordDocument {
  if (!first) throw new RangeError('There are no documents to join');
  if (!others.length) return first;
  const host = new Host(first), blocks: Block[] = [...ending(first).blocks];
  let before = first;
  for (const document of others) {
    const own = withFirstSection({ ...document, headers: { ...document.headers, [EMPTY]: { blocks: [paragraph()] } } }, (section) => apart(section, before));
    blocks.push(...host.take(onlyNeeded(unbound({ ...own, body: ending(own) })), true, countedLists(document)).blocks);
    before = document;
  }
  const { listDefinitions, ...rest } = host.document, index = blocks.findLastIndex(isParagraph), last = blocks[index] as Paragraph;
  // Lists of styles begin anew in every document as far as Word can be told so, which is in every section.
  const isSingle = [first, ...others].every(({ body }) => !body.blocks.some((block) => isParagraph(block) && sectionOf(block.props)));
  return {
    ...rest, listDefinitions: isSingle ? Object.fromEntries(Object.entries(listDefinitions).map(([id, definition]) => [id, isCounted(definition) ? { ...definition, restartAfterBreak: true } : definition])) : listDefinitions,
    body: { blocks: blocks.with(index, { ...last, props: omit(last.props, 'section') }) }, section: sectionOf(last.props)!,
  };
}

// Controls that show something of the document they are in, its title or its data, go on showing that of their own.
const unbound = ({ body, headers, ...rest }: WordDocument): WordDocument => ({ ...rest, ...(rewrite({ body, headers }, (value, key) => (key === 'binding' ? undefined : value)) as Pick<WordDocument, 'body' | 'headers'>) });

const isCounted = ({ levels }: ListDefinition | undefined = { levels: [] }): boolean => levels.some(({ format }) => format !== 'bullet' && format !== 'none');

// Those that count, but for the ones that belong to styles.
function countedLists(document: WordDocument): ReadonlySet<string> {
  const ofStyles = new Set(Object.values(document.styles).map(({ paragraph }) => paragraph?.list?.id));
  return new Set(Object.keys(document.lists).filter((id) => !ofStyles.has(id) && isCounted(definitionOf(document, id))));
}

// The text with its last section said where it ends, as that of all others is.
function ending({ body: { blocks }, section }: WordDocument): RichText {
  const index = blocks.findLastIndex((block) => block.type !== 'controlEnd'), last = blocks[index];
  return { blocks: isParagraph(last) ? blocks.with(index, { ...last, props: { ...last.props, section } }) : [...blocks, paragraph([], { section })] };
}

// From a new page on, and without the headers of what comes before, which a section that says nothing of them would have.
function apart({ start, ...section }: SectionProps, before: WordDocument): SectionProps {
  const { shows } = headersOf(before).at(-1)!;
  const own = Object.fromEntries(KINDS.map((kind) => [kind, { ...Object.fromEntries(Object.keys(shows[kind]).map((variant) => [variant, EMPTY])), ...section[kind] }]));
  return { ...section, ...own, ...((start === 'evenPage' || start === 'oddPage') && { start }) };
}
