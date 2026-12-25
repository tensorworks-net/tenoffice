// The cover page: what is in a content control at the very beginning that says it is one, as Word has it.
import type { Op } from '../../core/document/op.ts';
import { toDelta } from '../../core/text/delta.ts';
import { edited, markersIn, omit, type Insertion } from '../../core/text/edit/index.ts';
import { blockStarts, isParagraph, PAGE_BREAK, paragraph, run, type Block } from '../../core/text/text.ts';
import { control, promptOf } from '../content.ts';
import type { ControlEnd, ControlStart, WordDocument } from '../model.ts';
import { builtInStyle } from './context.ts';
import { sectionsOf, setSectionProps } from './sections.ts';
import { wholeOps } from './whole.ts';

// Blocks as a building block of Word's, by the name of the gallery that it is from.
export const inGallery = (name: string, blocks: readonly Block[]): Block[] => [
  { type: 'controlStart', block: true, kind: 'gallery', extra: `<w:docPartObj><w:docPartGallery w:val="${name}"/><w:docPartUnique/></w:docPartObj>` } satisfies ControlStart as Block, ...blocks,
  { type: 'controlEnd', block: true } satisfies ControlEnd as Block,
];

const isCover = (block: Block | undefined): boolean => block?.type === 'controlStart' && (block as ControlStart).kind === 'gallery' && /"Cover Pages"/.test((block as ControlStart).extra ?? '');
const coverAt = ({ body }: WordDocument): number => body.blocks.findIndex((block) => !['bookmarkStart', 'bookmarkEnd'].includes(block.type));
export const hasCover = (document: WordDocument): boolean => isCover(document.body.blocks[coverAt(document)]);

const CORE = { store: '{6C3C8BC8-F283-45AE-878A-BAB7291924A1}', prefixes: "xmlns:ns0='http://purl.org/dc/elements/1.1/' xmlns:ns1='http://schemas.openxmlformats.org/package/2006/metadata/core-properties'" };

// A plain one, with the document's title, subject and author. Who changes them there changes the document's properties.
export function coverPage(document: WordDocument): Block[] {
  const { properties: { title, subject, author } } = document;
  const place = (alias: string, name: string, text: string | undefined) => {
    const props = { alias, binding: { ...CORE, path: `/ns1:coreProperties[1]/ns0:${name}[1]`, ...(text && { shown: text }) } };
    return text ? control('text', props, text) : control('text', { ...props, placeholder: true }, run(promptOf('text'), { style: builtInStyle(document, 'PlaceholderText').id }));
  };
  return [
    paragraph(place('Title', 'title', title), { style: builtInStyle(document, 'Title').id, spaceBefore: 200 }),
    paragraph(place('Subject', 'subject', subject), { style: builtInStyle(document, 'Subtitle').id }),
    paragraph(place('Author', 'creator', author), { spaceBefore: 24 }),
  ];
}

// Puts a cover page before everything else, in place of the one there is; null takes it away. It has no header or footer.
export function setCoverPage(document: WordDocument, cover: readonly Block[] | null): readonly Op[] {
  const { body } = document, starts = blockStarts(body), at = coverAt(document), from = starts[at] ?? 0, old = hasCover(document) ? markersIn(body).pairs.find(({ start }) => start === from) : undefined;
  if (!old && !cover) return [];
  const first = sectionsOf(document)[0]!.props, used = cover !== null || first.headers?.first !== undefined || first.footers?.first !== undefined;
  const styles = cover ? ['Title', 'Subtitle', 'PlaceholderText'].flatMap((id) => builtInStyle(document, id).ops) : [];
  // A section that ends on the cover does not go with it.
  const blocks = (cover ?? []).map((block) => (isParagraph(block) ? { ...block, props: omit(block.props, 'section') } : block));
  return wholeOps(document, [
    ...styles, ...setSectionProps(document, { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } }, { firstPageDiffers: used || null }).ops,
    ...edited(['body'], [...(old ? [{ at: old.start, delete: old.end + 1 - old.start }] : []), ...(cover ? [{ at: from, insert: toDelta({ blocks: inGallery('Cover Pages', [...blocks, paragraph(PAGE_BREAK)]) }) as Insertion[] }] : [])]),
  ]);
}
