// The contract between a document and whatever wants to see all of it as it would be printed: PDF, thumbnails, the
// tools that compare renderings. `src/<application>/layout/index.ts` exports `pages`, which is a `Pages`.
import type { Painters } from '../drawing/paint/load.ts';
import type { Fonts } from '../fonts/fonts.ts';
import type { Hyphenate } from '../text/hyphenation.ts';
import type { Page } from './scene.ts';

// What layout needs that is not in the document. `{ fonts, ...await loadPainters(document) }` is enough for all to be shown.
export interface PageEnvironment extends Painters {
  readonly fonts: Fonts;
  readonly hyphenate?: Hyphenate;          // where words may be divided, for documents that want it. Absent: nowhere
  readonly now?: Date;                     // for fields that show the date. Absent: they show what they were saved with
  readonly fileName?: string;
}

// The pages in order. May be a generator, so that whoever wants the first page does not wait for the last. `access` is what reads
// them for those who do not see them, `accessPage` of word/layout/access say: with it pages say what is on them, and a PDF of them
// is tagged by that. `live` adds what a reader of a PDF can open or fill in, comments and fields: `livePage` of word/layout/live and
// its like give it. Both are for the caller to bring along, for whoever does not need them need not load them.
export type Pages<D, Access = never, Live = never> = (document: D, environment: PageEnvironment & { readonly access?: Access; readonly live?: Live }) => Iterable<Page>;

export interface LiveParts {
  readonly notes?: boolean;                // the comments, as `Page.notes`
  readonly fields?: boolean;               // the places to fill in, as groups with a `Field`
  readonly descriptions?: boolean;         // sheets: what charts and diagrams show, if nobody has said it. Others have that in `access`
}
