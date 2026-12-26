// The sections of a document from outside of its text.
import { equal } from '../core/equal.ts';
import { isParagraph } from '../core/text/text.ts';
import { sectionOf, type NoteProps, type SectionProps, type Settings, type WordDocument } from './model.ts';

export const allSections = ({ body, section }: WordDocument): SectionProps[] => [...body.blocks.flatMap((block) => (isParagraph(block) ? sectionOf(block.props) ?? [] : [])), section];

function mapSections(document: WordDocument, change: (section: SectionProps) => SectionProps): WordDocument {
  const blocks = document.body.blocks.map((block) => {
    const section = isParagraph(block) ? sectionOf(block.props) : undefined;
    return section && isParagraph(block) ? { ...block, props: { ...block.props, section: change(section) } } : block;
  });
  return { ...document, body: { ...document.body, blocks }, section: change(document.section) };
}

// The document with another first section: that of the paragraph that ends it, or its own if there is but one.
export function withFirstSection(document: WordDocument, change: (section: SectionProps) => SectionProps): WordDocument {
  const { blocks } = document.body, index = blocks.findIndex((block) => isParagraph(block) && sectionOf(block.props)), last = blocks[index];
  if (!isParagraph(last)) return { ...document, section: change(document.section) };
  return { ...document, body: { blocks: blocks.with(index, { ...last, props: { ...last.props, section: change(sectionOf(last.props)!) } }) } };
}

// ---- how notes are numbered ----

// For Word each section says that. It writes it for the document as well, but does not heed it there: a .docx and an .rtf with
// roman numbers from iii on for the document alone have 1, 2, 3 in Word 2021. Only where endnotes stand is said by the document.
type Kind = 'footnotes' | 'endnotes';
const KINDS: readonly Kind[] = ['footnotes', 'endnotes'];
const rules = (kind: Kind, { [kind]: { position, ...own } = {} }: Pick<Settings, Kind>): NoteProps => (position && kind === 'footnotes' && position !== 'pageBottom' ? { position, ...own } : own);
const kindsSaid = (settings: Settings): readonly Kind[] => KINDS.filter((kind) => Object.keys(rules(kind, settings)).length);

export const withNotes = (section: SectionProps, settings: Settings): SectionProps =>
  ({ ...section, ...Object.fromEntries(kindsSaid(settings).map((kind) => [kind, { ...rules(kind, settings), ...section[kind] }])) });
export const spreadNotes = (document: WordDocument): WordDocument => (kindsSaid(document.settings).length ? mapSections(document, (section) => withNotes(section, document.settings)) : document);

// The other way: what all sections say like the document is said once, and what the document alone says is left out.
export function gatherNotes(document: WordDocument): WordDocument {
  const { footnotes, endnotes, ...settings } = document.settings, said = kindsSaid(document.settings), sections = allSections(document);
  if (!said.length) return document;
  const common = said.filter((kind) => sections.every((section) => equal(rules(kind, section), rules(kind, document.settings)))), isLost = (kind: Kind): boolean => said.includes(kind) && !common.includes(kind);
  const place = isLost('endnotes') ? endnotes?.position && { position: endnotes.position } : endnotes;
  return mapSections({ ...document, settings: { ...settings, ...(footnotes && !isLost('footnotes') && { footnotes }), ...(place && { endnotes: place }) } }, (section) => {
    const { footnotes: _, endnotes: __, ...rest } = section;
    return { ...rest, ...Object.fromEntries(KINDS.flatMap((kind) => (section[kind] && !common.includes(kind) ? [[kind, section[kind]]] : []))) };
  });
}

// How far from the text the numbers of lines stand: what the section says, or what Word has if it does not, which 0 means as well in its files
const BESIDE = 18, BESIDE_COLUMNS = 9;

export function besideLines({ lineNumbers, columns }: SectionProps, { textRules }: Settings): number {
  const usual = (columns?.count ?? 1) > 1 ? BESIDE_COLUMNS : BESIDE, said = lineNumbers?.distance;
  return textRules === 'writer' ? said ?? usual : said || usual;
}
