// What the reader of a text needs to know of the file around it.
import type { OdfInput } from '../../core/odf/context.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { Embed } from '../../core/text/text.ts';
import type { AnchorPosition, Comment, FieldStart } from '../model.ts';
import type { Change } from './changes.ts';
import type { FieldSource } from './fields.ts';
import type { ListBook } from './lists.ts';
import type { StyleReader } from './styles.ts';

// Of the whole file
export interface OdtShared {
  readonly lists: ListBook;
  readonly changes: ReadonlyMap<string, Change>;
  readonly comments: Record<string, Comment>;
  readonly fields: FieldSource;
  readonly empty: Set<FieldStart>;         // fields that are there without what they show
  readonly referred: ReadonlyMap<string, ReadonlySet<string>>; // what text:sequence-ref asks of each sequence: 'category-and-value'…
  readonly notes: ReadonlySet<string>;     // ids of the notes that text:note-ref names
  readonly noteStyles: Readonly<Record<'footnote' | 'endnote', { readonly anchor?: string; readonly symbol?: string }>>;
  readonly onPages: { readonly page: number; readonly embed: Embed }[]; // drawings that are anchored to a page
  readonly count: (what: string) => number; // for ids: 1, 2, 3…
  readonly repeats: { left: number };      // cells that are only there because the file says "so many times"
  readonly marksNumbers: boolean;          // numbers are formatted as the ends of their paragraphs are
  readonly gapAfterNotes: boolean;         // the number of a note is as wide as the first line hangs over
  readonly countsFrom: AnchorPosition['above']; // what drawings are placed in a paragraph by
  readonly room: () => number;             // how wide the text is on the first page
  readonly runsLeft: () => boolean;        // whether text there goes from right to left
}

// Of one of its parts, for content.xml and styles.xml have automatic styles of their own
export interface OdtInput extends OdfInput {
  readonly part: 'content.xml' | 'styles.xml';
  readonly look: StyleReader;
  readonly shared: OdtShared;
}

export const NO_PROPS: CharacterProps = Object.freeze({});

// Whether a section is: always, or because of a condition that was true when it was saved, but not if it only has the condition.
export const isHidden = ({ 'text:display': display, 'text:is-hidden': hidden }: Readonly<Record<string, string | undefined>>): boolean => display === 'none' || (display === 'condition' && hidden === 'true');
