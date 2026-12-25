// What a field may look at, and what several kinds of them ask.
import type { Op, Path } from '../../core/document/op.ts';
import type { FieldStart, Note, WordDocument } from '../model.ts';
import { parseInstruction, type Instruction } from './instruction.ts';
import { asNumberFormat, type Locale } from './pictures.ts';
import type { BookmarkPlace, FieldPlace, Survey } from './survey.ts';

// What fields ask for that is not in the document. Those that ask for something that is not here keep what they say.
export interface FieldFacts {
  readonly now?: Date;
  readonly file?: { readonly name?: string; readonly path?: string; readonly size?: number };
  readonly user?: { readonly name?: string; readonly initials?: string; readonly address?: string };
  readonly record?: Readonly<Record<string, string>>; // of a mail merge
  readonly recordNumber?: number;
  ask?(prompt: string, suggested: string | undefined): string | undefined; // for ASK and FILLIN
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
}

export function pageNumber({ formats }: Pick<Instruction, 'formats'>, page: PageOfField | undefined, { locale }: Here): string | undefined {
  if (!page) return undefined;
  for (const name of formats) {
    const text = asNumberFormat(page.value, name, locale);
    if (text !== undefined) return text;
  }
  return page.text;
}

export function styleNamed({ styles }: WordDocument, name: string): string | undefined {
  const wanted = name.trim().toLowerCase();
  return Object.keys(styles).find((id) => [styles[id]!.name, ...(styles[id]!.aliases?.split(',') ?? [])].some((own) => own.trim().toLowerCase() === wanted))
    ?? Object.keys(styles).find((id) => id.toLowerCase() === wanted.replaceAll(' ', ''));
}

export const isSequence = ({ instruction }: FieldStart, name: string): boolean => {
  const { name: kind, arguments: [own = ''] } = parseInstruction(instruction);
  return kind === 'SEQ' && own.toLowerCase() === name.toLowerCase();
};
