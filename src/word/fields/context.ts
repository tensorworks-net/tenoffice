// What a field may look at, and what several kinds of them ask.
import type { Op, Path } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { FieldStart, Note, WordDocument } from '../model.ts';
import { parseInstruction, type Instruction } from './instruction.ts';
import { asNumberFormat, numberFormat, separatorsOf, type Locale } from './pictures.ts';
import { isBefore, type BookmarkPlace, type FieldPlace, type Survey } from './survey.ts';

// What fields ask for that is not in the document. Those that ask for something that is not here keep what they say.
export interface FieldFacts {
  readonly now?: Date;
  readonly file?: { readonly name?: string; readonly path?: string; readonly size?: number };
  readonly user?: { readonly name?: string; readonly initials?: string; readonly address?: string };
  readonly merge?: MergeFacts;
  ask?(prompt: string, suggested: string | undefined, once: boolean): string | undefined; // for ASK and FILLIN. `once`: not for every letter
}

// What a mail merge puts into a document. The values of a row go by the names of the columns.
export type Row = Readonly<Record<string, string | number | boolean | Date | null | undefined>>;
export interface MergeFacts {
  readonly rows: readonly Row[];
  readonly at?: number;                    // the row the letter begins with. NEXT goes on to the one after it
  readonly letter?: number;                // which one it is, counted from 1
}

// Where things are in a document that has been laid out.
export interface Pagination {
  readonly pages: number;
  pageOf(path: Path, offset: number): PageOfField | undefined;
  noteNumber?(note: Note): string | undefined;
}
export interface PageOfField {
  readonly index: number;
  readonly value: number;                  // the number it has
  readonly text: string;                   // as the section writes it: 'iv'
  readonly section: number;
  readonly sectionPages: number;
}

// Everything a field may look at.
export interface Here {
  readonly document: WordDocument;
  readonly survey: Survey;
  readonly facts: FieldFacts;
  readonly pagination?: Pagination | undefined;
  readonly place: FieldPlace;
  readonly locale: Locale;
  readonly memory: Memory;
  readonly depth: number;                  // of fields within the codes of others
}

// What is remembered from one field to the next.
export class Memory {
  readonly results = new Map<FieldStart, string>();                // what the fields before this one say now
  readonly sequences = new Map<string, { value: number; order: number }>();
  readonly variables = new Map<string, string>();                   // by SET and ASK, whose names go in small letters
  readonly marks: BookmarkPlace[] = [];                             // bookmarks that a table of contents needs to lead to,
  readonly styles = new Set<string>();                              // and styles the document does not have
  readonly changes: Op[] = [];                                      // to be made around the fields, before their own
  passed = 0;                                                       // rows that NEXT has gone on by
  skipped = false;                                                  // there is to be no letter for this row
}

export function localeOf({ settings, defaults }: WordDocument, props: CharacterProps): Locale {
  const language = props.language ?? defaults.character.language ?? 'en-US', decimal = settings.decimalSymbol || '.', usual = separatorsOf(language);
  return { language, decimal, group: usual?.decimal === decimal && usual.group !== undefined ? usual.group : decimal === ',' ? '.' : ',' };
}

export function pageNumber({ formats }: Pick<Instruction, 'formats'>, page: PageOfField | undefined, { locale }: Here): string | undefined {
  if (!page) return undefined;
  for (const name of formats) {
    const text = asNumberFormat(page.value, name, locale);
    if (text !== undefined) return text;
  }
  return page.text;
}

// A numeric picture or a named number format works on the actual number, even
// when the section shows letters or includes a chapter number in the text.
export function pageValue({ formats, switches }: Instruction, page: Pick<PageOfField, 'text' | 'value'>): string | number {
  return switches.has('#') || formats.some((name) => numberFormat(name)) ? page.value : page.text;
}

export function pageReference(field: Instruction, mark: BookmarkPlace, place: FieldPlace, page: Pick<PageOfField, 'index' | 'text' | 'value'>, own: number | undefined): string | number {
  if (own === page.index && mark.at.part === 'body' && place.at.part === 'body') return isBefore(mark, mark.from, place, place.start) ? 'above' : 'below';
  const number = pageValue(field, page);
  return own !== undefined && typeof number === 'string' ? `on page ${number}` : number;
}

export function styleNamed({ styles }: WordDocument, name: string): string | undefined {
  const wanted = name.trim().toLowerCase();
  return Object.keys(styles).find((id) => [entryOf(styles, id)!.name, ...(entryOf(styles, id)!.aliases?.split(',') ?? [])].some((own) => own.trim().toLowerCase() === wanted))
    ?? Object.keys(styles).find((id) => id.toLowerCase() === wanted.replaceAll(' ', ''));
}

export const isSequence = ({ instruction }: FieldStart, name: string): boolean => {
  const { name: kind, arguments: [own = ''] } = parseInstruction(instruction);
  return kind === 'SEQ' && own.toLowerCase() === name.toLowerCase();
};
