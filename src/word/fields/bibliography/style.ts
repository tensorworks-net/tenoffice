// What a style of citations is.
import type { Source } from '../../model.ts';

// One source within a citation, and what the author wants to be said of it.
export interface Cited {
  readonly source: Source;
  readonly number: number;                 // that it has where they are numbered
  readonly title?: boolean;                // there is another one by the same people
  readonly without: ReadonlySet<'author' | 'year' | 'title'>;
  readonly pages?: string;
  readonly volume?: string;
}

export interface CitationStyle {
  readonly numbered?: true;                // in the order in which they are cited, and not by the names of their authors
  readonly sameAuthor?: string;            // instead of the names if they are those of the entry before
  readonly brackets: readonly [before: string, between: string, after: string];
  readonly cite: (cited: Cited) => string;
  readonly who: (source: Source) => string; // what an entry begins with
  readonly entry: (source: Source, who: string) => string;
}

export const titleOf = (source: Source): string =>
  source.shortTitle || source.title || source.internetSiteTitle || source.bookTitle || source.patentNumber || source.caseNumber || source.tag;
