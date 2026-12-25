// What tables of contents, the index and tables of authorities have in common: the fields that mark an entry, the pages that
// it refers to, and the paragraphs that it is put into.
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { insertion, type Insertion } from '../../core/text/edit/pieces.ts';
import type { SectionProps, WordDocument } from '../model.ts';
import { resolveParagraph } from '../resolve/paragraph.ts';
import { allSections } from '../sections.ts';
import { isSequence, pageNumber, styleNamed, type Here, type PageOfField } from './context.ts';
import { parseInstruction, type Instruction } from './instruction.ts';
import { isBefore, textBetween, type FieldPlace, type ParagraphPlace } from './survey.ts';

export function entryFields(name: string, { survey }: Here): (FieldPlace & { readonly field: Instruction })[] {
  return survey.fields.flatMap((place) => {
    const field = parseInstruction(place.field.instruction);
    return place.at.part !== 'header' && field.name === name ? [{ ...place, field } as unknown as FieldPlace & { readonly field: Instruction }] : [];
  });
}

export function isInside(bookmark: string | undefined, at: ParagraphPlace, offset: number, { survey }: Here): boolean {
  if (!bookmark) return true;
  const mark = survey.bookmarks.get(bookmark.toLowerCase());
  if (!mark) return false;
  // A text within the bookmark's own is where the object is that has it.
  const own = at.path.length > mark.at.path.length && mark.at.path.every((step, i) => at.path[i] === step) ? (at.path[mark.at.path.length] as number) : at.text === mark.at.text ? offset : -1;
  return own >= mark.at.start && own >= mark.from - 1 && own < Math.max(mark.to, mark.from + 1);
}

// ---- paragraphs ----

// The style's id. One that the document does not have is asked for.
export function styleFor({ document, memory }: Here, name: string, id: string): string {
  const own = styleNamed(document, name);
  if (own === undefined) memory.styles.add(id);
  return own ?? id;
}

// Tabs, if the style does not have them: one at the right margin, and one behind the number.
export function tabs(document: WordDocument, style: string, width: number, numbered: boolean, level: number, paged: boolean): Pick<ParagraphProps, 'tabs'> {
  const own = propsOfStyle(document, style).tabs ?? [], right = own.some(({ align }) => align === 'end');
  if (right || !(numbered || paged)) return {};
  return { tabs: [...(numbered ? [{ at: 22 * Math.min(level + (level > 1 ? 1 : 0), 6) }] : []), ...(paged ? [{ at: width, align: 'end', leader: 'dot' } as const] : [])] };
}

export const columnWidth = (document: WordDocument, number: number): number => widthIn(allSections(document)[number - 1] ?? document.section);
export function widthIn({ width, marginLeft, marginRight, gutter = 0, columns }: SectionProps): number {
  const room = width - marginLeft - marginRight - gutter;
  return columns && columns.count > 1 ? columns.widths?.[0]?.width ?? (room - columns.gap * (columns.count - 1)) / columns.count : room;
}

// What a paragraph has that says no more than its style. `resolveParagraph` remembers by the object, so it is always the same.
const bare = new Map<string | undefined, ParagraphProps>();
export function propsOfStyle(document: WordDocument, style: string | undefined): ParagraphProps {
  let props = bare.get(style);
  if (!props) bare.set(style, (props = style === undefined ? {} : { style }));
  return resolveParagraph(document, props).props;
}

// ---- pages that entries refer to ----

export interface Reference {
  readonly first: PageOfField;
  readonly last?: PageOfField | undefined; // of the pages of a bookmark, if there is more than one
  readonly before: string;                 // the number of its chapter
  readonly look: CharacterProps;
}

// Where the field of an entry is, or the bookmark it names. `table`: the field of the index or table that it is for.
export function referenceOf({ switches }: Instruction, { at, start }: FieldPlace, table: Instruction, here: Here): Reference | undefined {
  const { survey, pagination } = here;
  const range = survey.bookmarks.get((switches.get('r') ?? '').toLowerCase());
  const first = range ? pagination?.pageOf(range.at.path, range.from) : pagination?.pageOf(at.path, start), last = range && pagination?.pageOf(range.at.path, range.to);
  return first && { before: chapter(at, start, table.switches, here), first, last: last && last.index > first.index ? last : undefined, look: { ...(switches.has('b') && { bold: true }), ...(switches.has('i') && { italic: true }) } };
}

// The pages in their order, each once.
export function pagesOf(references: readonly Reference[], { formats, switches }: Instruction, here: Here): Insertion[] {
  const pages = new Map<string, Insertion>();
  for (const { first, last, before, look } of references.toSorted((a, b) => a.first.index - b.first.index)) {
    const text = before + pageNumber({ formats }, first, here)! + (last ? `${switches.get('g') || '\u2013'}${pageNumber({ formats }, last, here)!}` : '');
    if (!pages.has(text)) pages.set(text, insertion(text, look));
  }
  return [...pages.values()];
}

// The number of the chapter before that of the page, for \s.
export function chapter(at: ParagraphPlace, offset: number, switches: ReadonlyMap<string, string>, here: Here): string {
  const name = switches.get('s');
  if (!name) return '';
  const last = here.survey.fields.findLast((other) => other.at.part === 'body' && isSequence(other.field, name) && isBefore(other, other.start, { at }, offset + 1));
  return last ? `${textBetween(last.at.text, last.start + 1, last.end)}${switches.get('d') || '-'}` : '';
}
