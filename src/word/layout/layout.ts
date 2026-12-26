// The layout of a document: its pages, made one at a time and no sooner than they are asked for, and kept from one
// version of the document to the next as far as an edit leaves them as they were.
//
//   const layout = layoutDocument(document, { fonts });
//   layout.pageAt(0);                      the first page, and no more work than that
//   layout.advance(10);                    some more, for about 10 ms; false when nothing is left to do
//   layout.finish();                       all of them
//   const next = layout.update(edited);    the edited document; pages before and after the edit are taken over
import type { Fonts } from '../../core/fonts/fonts.ts';
import { locate, type Block } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { TablesAhead } from './ahead.ts';
import { Context, emptyMemory, type Memory } from './context.ts';
import type { Markup } from './inlines.ts';
import { editedTable } from './edited-table.ts';
import { quoteOf } from './facts.ts';
import type { SourceOptions } from './formatter.ts';
import { firstPage, layPage } from './pages.ts';
import { Source } from './source.ts';
import { firstStretch, layStretch, type Pageless } from './stretch.ts';
import type { Band, Cursor, LaidPage, NotePlace, PageStart, Totals } from './types.ts';
import type { Painters } from '../../core/drawing/paint/load.ts';
import { equal } from '../../core/equal.ts';

// `{ fonts, ...await loadPainters(document) }` is enough for all to be shown.
export interface WordLayoutOptions extends Painters {
  readonly fonts: Fonts;
  readonly markup?: Markup;                // tracked changes: 'all' shows them, the default unless the document hides them
  readonly fieldCodes?: boolean;           // fields show what they are instead of what they say
  // One column as wide as a window instead of pages: `pages` are then stretches of it, to be put below each other.
  readonly pageless?: Pageless;
  // Where a word may be divided, for documents that want it. Absent: only where they say so themselves.
  readonly hyphenate?: (word: string, language?: string) => readonly number[];
}

export const layoutDocument = (document: WordDocument, options: WordLayoutOptions): WordLayout =>
  new WordLayout(new Context(new Source(document, { markup: document.settings.hidesChanges ? 'final' : 'all', fieldCodes: false, ...options }), emptyMemory()));

export class WordLayout {
  readonly context: Context;
  readonly #pages: LaidPage[];
  // Pages of an earlier version that may come back once the layout is past what has changed, in order and as they are to
  // be in this one, but for their index.
  readonly #ahead: LaidPage[];
  #totals: Totals | undefined;             // of the earlier version, until those of this one are known
  #counted = false;                        // they are,
  #checked = 0;                            // and so many pages are known to say them, if they say any
  #recounts = 0;
  readonly #tables: TablesAhead;
  readonly #former: readonly LaidPage[];   // of an earlier version none of which can be taken over

  constructor(context: Context, pages: LaidPage[] = [], ahead: LaidPage[] = [], totals?: Totals, former: readonly LaidPage[] = []) {
    this.context = context;
    this.#tables = new TablesAhead(context);
    this.#pages = pages;
    this.#ahead = ahead;
    this.#totals = totals;
    this.#former = former;
  }

  get document(): WordDocument { return this.context.document; }
  // Those made so far. One that says how many there are is replaced by another when that is known.
  get pages(): readonly LaidPage[] { return this.#pages; }
  // Whether all are there.
  get complete(): boolean { return this.#pages.length > 0 && !this.#pages.at(-1)!.next; }
  // With those that an earlier version had after them, for a scroll bar that does not jump while someone writes: most come back
  // as they were, and if all have to be made anew there will be about as many.
  get expected(): readonly LaidPage[] {
    return this.complete ? this.#pages : [...this.#pages, ...this.#ahead.length ? this.#ahead : this.#former.slice(this.#pages.length)];
  }

  // A page, once all before it are there; undefined if there are not so many.
  pageAt(index: number): LaidPage | undefined {
    while (this.#pages.length <= index && !this.complete) this.#step();
    return this.#pages[index];
  }

  // Goes on for about so many milliseconds, which an application does in its pauses. False when there is nothing left to do.
  advance(milliseconds: number): boolean {
    const end = performance.now() + milliseconds;
    while (this.#prepare() || this.#step()) if (performance.now() >= end) return true;
    return false;
  }

  finish(): this {
    while (this.#step());
    return this;
  }

  // The same in the pauses, telling each time that there is more to see. What comes back stops it.
  finishLater(told: () => void, milliseconds = 8): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const goOn = (): void => {
      timer = this.advance(milliseconds) ? setTimeout(goOn) : undefined;
      told();
    };
    timer = setTimeout(goOn);
    return () => { clearTimeout(timer); };
  }

  // Makes one more page, or takes it over, or corrects one that says how many there are. False when nothing is left.
  #step(): boolean {
    if (this.complete) return this.#correct();
    const start = this.#start();
    this.#pages.push(this.#takeOver(start) ?? this.#lay(start, this.#pages.length));
    return true;
  }

  // Where the next page begins.
  #start(): PageStart {
    const { pageless, source } = this.context, last = this.#pages.at(-1);
    return last ? last.next! : pageless ? firstStretch : firstPage(source.sections);
  }

  // Some of the work for the next page that can be done in pieces. False when there is none.
  #prepare(): boolean {
    return !this.complete && this.#tables.step(this.context.source.sections, this.#start());
  }

  #lay(start: PageStart, index: number): LaidPage {
    const { context } = this, { sections } = context.source;
    if (context.pageless) {
      const known = this.#ahead.map((page) => page.start.at).filter((at) => at.block > start.at.block && !at.row && !at.offset)
        .map(({ block }) => block);
      return layStretch(context, sections.list[0]!, start, index, new Set(known));
    }
    return ended(layPage(context, sections, start, index, this.#totals));
  }

  #takeOver(start: PageStart): LaidPage | undefined {
    const ahead = this.#ahead, { block, row = 0 } = start.at;
    const passed = ahead.findIndex(({ start: { at } }) => at.block > block || (at.block === block && (at.row ?? 0) >= row));
    ahead.splice(0, passed < 0 ? ahead.length : passed);
    for (let i = 0; i < ahead.length && ahead[i]!.start.at.block === start.at.block; i++) {
      if (!equal(ahead[i]!.start, start)) continue;
      const page = ahead[i]!, index = this.#pages.length;
      ahead.splice(0, i + 1);
      return !this.#saysTheSame(page) ? undefined : page.index === index ? page : { ...page, index };
    }
    return undefined;
  }

  // Whether what the headers of a page repeat of the text is still right, and the number of the chapter in its own.
  #saysTheSame({ number, section, quoted = [], start, next = { ...start, at: { block: Infinity } } }: LaidPage): boolean {
    return number.text === this.context.source.pageNumber(start.number, section.props, start.at.block).text
      && quoted.every((quote) => quote.text === quoteOf(this.context, quote, start.at.block, next));
  }

  // Now that the number of pages is known, makes the next page anew that says another. True if there was one.
  #correct(): boolean {
    if (!this.#counted) {
      const sections: number[] = this.context.source.sections.list.map(() => 0);
      for (const { section } of this.#pages) sections[section.index]!++;
      this.#totals = { pages: this.#pages.length, sections };
      this.#counted = true;
      this.#checked = 0;
    }
    for (; this.#checked < this.#pages.length; this.#checked++) {
      const page = this.#pages[this.#checked]!;
      if (!page.totals || equal(page.totals, this.#totals)) continue;
      const again = this.#lay(page.start, this.#checked);
      this.#pages[this.#checked] = again;
      // A longer number can move text to the next page. That is rare enough to go on from there, though not forever.
      if (!equal(again.next, page.next) && this.#recounts++ < MOST_RECOUNTS) {
        this.#ahead.splice(0, Infinity, ...this.#pages.splice(this.#checked + 1));
        this.#counted = false;
      }
      return true;
    }
    return false;
  }

  // The layout of another version of the document. Only what is not the same object as before is looked at.
  update(document: WordDocument): WordLayout {
    const { source: old, memory } = this.context;
    if (document === old.document) return this;
    const source = new Source(document, old.options, old), context = new Context(source, memory);
    const from = old.document.body.blocks, to = document.body.blocks;
    if (source.formatter !== old.formatter || !SHARED.every((part) => document[part] === old.document[part]))
      return new WordLayout(context, [], [], this.#totals, this.expected);

    const numbered = !source.countsAs(old), same = (i: number, j: number): boolean => from[i] === to[j]
      && (!numbered || old.stamp(i) === source.stamp(j));
    const least = Math.min(from.length, to.length);
    let head = 0, tail = 0;
    while (head < least && same(head, head)) head++;
    while (tail < least - head && same(from.length - 1 - tail, to.length - 1 - tail)) tail++;

    const rest = from.length - tail, shift = to.length - from.length;
    const isShown = [...this.#pages, ...this.#ahead].some(({ start, next }) => start.at.block <= head && next?.at.block === head);
    const table = isShown && !shift && rest === head + 1 ? editedTable(this.context, context, head) : undefined;
    const unchanged = (page: LaidPage): boolean => (page.reach <= head && page.next !== undefined) || table?.endsBefore(page) === true;
    const kept = this.#pages.findIndex((page) => !unchanged(page)), pages = kept < 0 ? [...this.#pages] : this.#pages.slice(0, kept);
    // Several people write at several places: between them there are pages with nothing new on them, which may have moved.
    const movedTo = placesOf(from, to, head, rest, rest + shift);
    const shiftOf = ({ start: { at: { block } }, reach, next }: LaidPage): number | undefined => {
      if (block >= rest) return shift;
      const by = (movedTo?.get(from[block]!) ?? NaN) - block;
      if (Number.isNaN(by) || (!next && reach + by !== to.length)) return undefined;
      for (let i = block; i < reach; i++) if (!same(i, i + by)) return undefined;
      return by;
    };
    const ahead: LaidPage[] = [];
    for (const page of [...this.#pages.slice(pages.length), ...this.#ahead]) {
      if (showsEndnotes(page) && !source.hasNotesOf(old)) continue;
      if (unchanged(page) || table?.beginsAfter(page)) { ahead.push(page); continue; }
      const by = shiftOf(page);
      if (by !== undefined && page.start.at.block + by >= (ahead.at(-1)?.start.at.block ?? 0)) ahead.push(shiftedPage(page, by));
    }
    // A linked box may show something else without an edit on its page. That page has to be drawn again: it is another one.
    const boxes = source.linkedAnew(old).filter(({ path }) => path[0] === 'body')
      .map(({ path }) => locate(document.body, path[1] as number).index);
    const again = (page: LaidPage): LaidPage =>
      (boxes.some((block) => block >= page.start.at.block && block <= (page.next?.at.block ?? Infinity)) ? { ...page } : table?.kept(page) ?? page);
    return new WordLayout(context, pages.map(again), ahead.map(again), this.#totals);
  }

  // The same document seen in another way.
  withOptions(options: Partial<SourceOptions>): WordLayout {
    return new WordLayout(new Context(new Source(this.document, { ...this.context.source.options, ...options }), options.fonts
      ? emptyMemory() : this.context.memory as Memory), [], [], undefined, this.expected);
  }
}

const MOST_RECOUNTS = 3;
const SHARED = ['headers', 'section', 'settings', 'media', 'noteSeparators'] as const; // beside the styles, which the formatter goes by

// ---- pages of an earlier version ----

// Where the blocks between two others are now, if it is more than one that is another.
function placesOf(from: readonly Block[], to: readonly Block[], head: number, end: number, newEnd: number): ReadonlyMap<Block, number> | undefined {
  if (end - head < 2 || newEnd - head < 2) return undefined;
  const places = new Map<Block, number>(), old = new Set(from.slice(head, end));
  for (let i = head; i < newEnd; i++) if (old.has(to[i]!)) places.set(to[i]!, i);
  return places;
}

// Notes that do not stand below their references: any of them may be another than before.
const showsEndnotes = ({ start, facts, notes }: LaidPage): boolean => start.endnotes !== undefined
  || notes.some(({ note }) => note.type === 'endnote' || facts.endless);

const shiftedCursor = (cursor: Cursor, by: number): Cursor => ({ ...cursor, block: cursor.block + by });
const shiftedPlace = (place: NotePlace, by: number): NotePlace => ({ ...place, block: place.block + by });

const shiftedStart = (start: PageStart, by: number): PageStart => ({ ...start, at: shiftedCursor(start.at, by),
  notes: start.notes.map((rest) => ({ ...rest, place: shiftedPlace(rest.place, by) })),
  ...(start.tables && { tables: start.tables.map((rest) => shiftedCursor(rest, by)) }) });

const shiftedPage = (page: LaidPage, by: number): LaidPage => (!by ? page : {
  ...page, start: shiftedStart(page.start, by), reach: page.reach + by,
  bands: page.bands.map((band): Band => ({ ...band,
    columns: band.columns.map((column) => ({ ...column, from: shiftedCursor(column.from, by) })) })),
  notes: page.notes.map((note) => ({ ...note, place: shiftedPlace(note.place, by) })),
  ...(page.next && { next: shiftedStart(page.next, by) }),
});

// A page that leaves as much to do as it found would be followed by the same page without end.
function ended({ next, ...page }: LaidPage): LaidPage {
  if (!next) return page;
  const stuck = !page.blank && equal({ ...page.start, number: 0, lineNumber: 0 }, { ...next, number: 0, lineNumber: 0 });
  return stuck ? { ...page, stuck } : { ...page, next };
}
