// The layout of a document: its pages, made one at a time and no sooner than they are asked for, and kept from one
// version of the document to the next as far as an edit leaves them as they were.
//
//   const layout = layoutDocument(document, { fonts });
//   layout.pageAt(0);                      the first page, and no more work than that
//   layout.finish();                       all of them
//   const next = layout.update(edited);    the edited document; pages before and after the edit are taken over
import type { Fonts } from '../../core/fonts/fonts.ts';
import type { WordDocument } from '../model.ts';
import { Context, emptyMemory, type Memory } from './context.ts';
import type { Markup } from './inlines.ts';
import { firstPage, layPage, quoteOf, type Totals } from './pages.ts';
import { Source, type SourceOptions } from './source.ts';
import type { Band, Cursor, LaidPage, NotePlace, PageStart } from './types.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import { equal } from '../../core/equal.ts';

export interface WordLayoutOptions {
  readonly fonts: Fonts;
  readonly markup?: Markup;                // tracked changes: 'all' (default) shows them
  readonly fieldCodes?: boolean;           // fields show what they are instead of what they say
  readonly presets?: Presets;              // the shapes that have names: `await loadPresets()`. Absent: rectangles
  // Where a word may be divided, for documents that want it. Absent: only where they say so themselves.
  readonly hyphenate?: (word: string, language?: string) => readonly number[];
}

export const layoutDocument = (document: WordDocument, options: WordLayoutOptions): WordLayout =>
  new WordLayout(new Context(new Source(document, { markup: 'all', fieldCodes: false, ...options }), emptyMemory()));

// Pages of an earlier version that may come back once the layout is past what has changed.
interface Earlier {
  readonly pages: readonly LaidPage[];
  readonly from: number;                   // the first block after the last change, counted as it was then
  readonly shift: number;                  // how much further on it is now
  readonly totals: Totals | undefined;
}

export class WordLayout {
  readonly context: Context;
  readonly #pages: LaidPage[];
  readonly #earlier: Earlier | undefined;
  #totals: Totals | undefined;

  constructor(context: Context, pages: LaidPage[] = [], earlier?: Earlier) {
    this.context = context;
    this.#pages = pages;
    this.#earlier = earlier;
    this.#totals = earlier?.totals;
  }

  get document(): WordDocument { return this.context.document; }
  // Those made so far.
  get pages(): readonly LaidPage[] { return this.#pages; }
  get complete(): boolean { return this.#pages.length > 0 && !this.#pages.at(-1)!.next; }

  // A page, once all before it are there; undefined if there are not so many.
  pageAt(index: number): LaidPage | undefined {
    while (this.#pages.length <= index && this.#next());
    return this.#pages[index];
  }

  finish(): this {
    while (this.#next());
    return this;
  }

  // Makes one more page, or takes over all that are left. False when the last is there.
  #next(): boolean {
    const last = this.#pages.at(-1), start = last ? last.next : firstPage(this.context.source.sections);
    if (!start) return false;
    if (!this.#takeOver(start)) this.#pages.push(ended(layPage(this.context, this.context.source.sections, start,
      this.#pages.length, this.#totals)));
    if (this.complete) this.#count();
    return true;
  }

  #takeOver(start: PageStart): boolean {
    const { pages, from, shift } = this.#earlier ?? NOTHING;
    if (!pages.length || start.at.block - shift < from) return false;
    const at = pages.findIndex((page) => page.start.at.block === start.at.block - shift
      && sameStart(shiftedStart(page.start, shift), start));
    if (at < 0) return false;
    for (const page of pages.slice(at)) {
      const index = this.#pages.length, taken = shiftedPage(page, shift, index);
      this.#pages.push(this.#quotesRight(taken) && this.#numberRight(taken) ? taken
        : layPage(this.context, this.context.source.sections, taken.start, index, this.#totals));
    }
    return true;
  }

  // Whether what the headers of a page repeat of the text still says the same.
  #quotesRight({ quoted, start, next }: LaidPage): boolean {
    return !quoted || quoted.every((quote) => quote.text === quoteOf(this.context, quote, start.at.block, next
      ?? { ...start, at: { block: Infinity } }));
  }

  // The number of a page may hold that of a chapter, which has changed.
  #numberRight({ number, section,
    start }: LaidPage): boolean { return number.text === this.context.source.pageNumber(start.number, section.props, start.at.block).text; }

  // Now that the number of pages is known, those that say it are made again if they said something else.
  #count(): void {
    const sections: number[] = this.context.source.sections.list.map(() => 0);
    for (const { section } of this.#pages) sections[section.index]!++;
    const totals = { pages: this.#pages.length, sections };
    if (equal(totals, this.#totals)) return;
    this.#totals = totals;
    for (const [i, page] of this.#pages.entries()) {
      if (!page.usesTotals) continue;
      const again = layPage(this.context, this.context.source.sections, page.start, i, totals);
      // A longer number can move text to the next page. That is rare enough to begin again from there.
      if (!equal(again.next, page.next)) { this.#pages.splice(i, Infinity, again); this.finish(); return; }
      this.#pages[i] = again;
    }
  }

  // The layout of another version of the document. Only what is not the same object as before is looked at.
  update(document: WordDocument): WordLayout {
    const { source: old, memory } = this.context;
    if (document === old.document) return this;
    const source = new Source(document, old.options, old), context = new Context(source, memory);
    const from = old.document.body.blocks, to = document.body.blocks;
    if (source.formatter !== old.formatter
      || !SHARED.every((part) => document[part] === old.document[part])) return new WordLayout(context, [],
      { ...NOTHING, totals: this.#totals });

    const numbered = !source.countsAs(old), same = (i: number, j: number): boolean => from[i] === to[j]
      && (!numbered || old.stamp(i) === source.stamp(j));
    const least = Math.min(from.length, to.length);
    let head = 0, tail = 0;
    while (head < least && same(head, head)) head++;
    while (tail < least - head && same(from.length - 1 - tail, to.length - 1 - tail)) tail++;
    const kept = this.#pages.findIndex((page) => page.reach > head || !page.next);
    return new WordLayout(context, this.#pages.slice(0, kept < 0 ? this.#pages.length : kept), {
      pages: this.#pages, from: from.length - tail, shift: to.length - from.length, totals: this.#totals,
    });
  }

  // The same document seen in another way.
  withOptions(options: Partial<SourceOptions>): WordLayout {
    return new WordLayout(new Context(new Source(this.document, { ...this.context.source.options, ...options }), options.fonts
      ? emptyMemory() : this.context.memory as Memory));
  }
}

const NOTHING: Earlier = { pages: [], from: 0, shift: 0, totals: undefined };
const SHARED = ['headers', 'section', 'settings', 'media', 'noteSeparators'] as const; // beside the styles, which the formatter goes by

// ---- pages of an earlier version ----

const shiftedCursor = (cursor: Cursor, by: number): Cursor => ({ ...cursor, block: cursor.block + by });
const shiftedPlace = (place: NotePlace, by: number): NotePlace => ({ ...place, block: place.block + by });

const shiftedStart = (start: PageStart, by: number): PageStart =>
  by ? { ...start, at: shiftedCursor(start.at, by),
    notes: start.notes.map((rest) => ({ ...rest, place: shiftedPlace(rest.place, by) })) } : start;

function shiftedPage(page: LaidPage, by: number, index: number): LaidPage {
  if (!by && page.index === index) return page;
  const bands = by ? page.bands.map((band): Band =>
    ({ ...band, columns: band.columns.map((column) => ({ ...column, from: shiftedCursor(column.from, by) })) })) : page.bands;
  return {
    ...page, index, bands, start: shiftedStart(page.start, by), reach: page.reach + by,
    ...(page.next && { next: shiftedStart(page.next, by) }),
    notes: by ? page.notes.map((note) => ({ ...note, place: shiftedPlace(note.place, by) })) : page.notes,
  };
}

const sameStart = (a: PageStart, b: PageStart): boolean => equal(a, b);

// A page that leaves as much to do as it found would be followed by the same page without end.
function ended({ next, ...page }: LaidPage): LaidPage {
  if (!next) return page;
  const stuck = !page.blank && sameStart({ ...page.start, number: 0, lineNumber: 0 }, { ...next, number: 0, lineNumber: 0 });
  return stuck ? { ...page, stuck } : { ...page, next };
}
