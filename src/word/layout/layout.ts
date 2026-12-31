// The layout of a document: its pages, made one at a time and no sooner than they are asked for, and kept from one
// version of the document to the next as far as an edit leaves them as they were.
//
//   const layout = layoutDocument(document, { fonts });
//   layout.pageAt(0);                      the first page, and no more work than that
//   layout.advance(10);                    some more, for about 10 ms; false when nothing is left to do
//   layout.finish();                       all of them
//   const next = layout.update(edited);    the edited document; pages before and after the edit are taken over
//   layout.startingAt(layout.placeOf(9000));  pages far ahead, about as they will be, without those before them
import type { PageEnvironment } from '../../core/paint/pages.ts';
import { locate, type Block } from '../../core/text/text.ts';
import type { Table, WordDocument } from '../model.ts';
import { TablesAhead } from './ahead.ts';
import { Context, emptyMemory, type Memory } from './context.ts';
import type { Markup } from './inlines.ts';
import { editedTable } from './edited-table.ts';
import { quoteOf } from './facts.ts';
import type { SourceOptions } from './formatter.ts';
import { allLines, linesOn, linesTo, placeAfter, type Place } from './guess.ts';
import { firstNumber, firstPage, layPage } from './pages.ts';
import { PageReferences } from './references.ts';
import type { Sections } from './sections.ts';
import { Source } from './source.ts';
import { firstStretch, layStretch, type Pageless } from './stretch.ts';
import type { Band, Cursor, LaidPage, NotePlace, PageStart, Totals } from './types.ts';
import { equal } from '../../core/equal.ts';

// `{ fonts, ...await loadPainters(document) }` is enough for all to be shown.
export interface WordLayoutOptions extends PageEnvironment {
  readonly markup?: Markup;                // tracked changes: 'all' shows them, the default unless the document hides them
  readonly fieldCodes?: boolean;           // fields show what they are instead of what they say
  // One column as wide as a window instead of pages: `pages` are then stretches of it, to be put below each other.
  readonly pageless?: Pageless;
}

export const layoutDocument = (document: WordDocument, options: WordLayoutOptions): WordLayout =>
  new WordLayout(new Context(new Source(document, { markup: document.settings.hidesChanges ? 'final' : 'all', fieldCodes: false, ...options }), emptyMemory()));

// What a layout begins with, but for the document.
interface Kept {
  readonly pages?: LaidPage[];
  readonly ahead?: LaidPage[];
  readonly totals?: Totals | undefined;
  readonly former?: readonly LaidPage[];
  readonly from?: Beginning | undefined;
}
// Where one begins that does not have the pages before that, how many it was guessed that those are, and the number on the next.
interface Beginning {
  readonly at: Place;
  readonly before: number;
  readonly number: number;
}

export class WordLayout {
  readonly context: Context;
  readonly #pages: LaidPage[];
  // Pages of an earlier version that may come back once the layout is past what has changed, in order and as they are to
  // be in this one, but for their index.
  #ahead: LaidPage[];
  #first = 0;                             // first page still ahead. Removing each from the front would shift the whole book
  #totals: Totals | undefined;             // of the earlier version, until those of this one are known
  #counted = false;                        // they are,
  #checked = 0;                            // and so many pages are known to say them, if they say any
  #recounts = 0;
  readonly #tables: TablesAhead;
  readonly #former: readonly LaidPage[];   // of an earlier version none of which can be taken over
  readonly #from: Beginning | undefined;

  constructor(context: Context, { pages = [], ahead = [], totals, former = [], from }: Kept = {}) {
    this.context = context;
    this.#from = from;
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
    return this.complete ? this.#pages : this.#pages.concat(this.#first < this.#ahead.length ? this.#ahead.slice(this.#first) : this.#former.slice(this.#pages.length));
  }
  // Most questions about the expected pages need only their number or one of them.
  get #length(): number {
    if (this.complete) return this.#pages.length;
    return this.#first < this.#ahead.length ? this.#pages.length + this.#ahead.length - this.#first : Math.max(this.#pages.length, this.#former.length);
  }
  #expectedAt(index: number): LaidPage | undefined {
    if (index < this.#pages.length || this.complete) return this.#pages[index];
    return this.#first < this.#ahead.length ? this.#ahead[index - this.#pages.length + this.#first] : this.#former[index];
  }

  // ---- what is not laid out yet ----

  // How many pages there will be, with those before the first one here. A guess until all are there.
  get count(): number { return this.before + (this.#goesOnFrom ? Math.ceil(this.#guessed(allLines(this.document.body)) - ROUNDED) : this.#length); }
  // How many pages are before the first one here: none, but in what `startingAt` makes.
  get before(): number { return this.#from?.before ?? 0; }
  // Whether the pages that there are go as far as that.
  reaches(place: Place): boolean {
    const next = this.#pages.at(-1)?.next?.at;
    return this.complete || (next !== undefined && isBefore(place, next));
  }
  // The page that something is on, and where a page begins: guesses as long as it is not there, as good as that of `count`.
  pageOf(place: Place): number {
    let after = pageAfter(this.#pages, 0, place);
    if (after === this.#pages.length && !this.complete) {
      // At the join the pages left from before an edit can overlap those just laid out.
      if (this.#first < this.#ahead.length) after += pageAfter(this.#ahead, this.#first, place) - this.#first;
      else while (after < this.#former.length && !isBefore(place, this.#former[after]!.start.at)) after++;
    }
    if (after < this.#length || !this.#goesOnFrom || this.reaches(place)) return this.before + Math.max(0, after - 1);
    return Math.min(this.before + Math.floor(this.#guessed(linesTo(this.document.body, place)) + ROUNDED), this.count - 1);
  }
  placeOf(page: number): Place {
    const { body } = this.document, { block, row } = this.#expectedAt(page - this.before)?.start.at ?? {};
    if (block !== undefined) return { block: Math.min(block, body.blocks.length - 1), ...(row && { row }) };
    return placeAfter(body, this.#linesThere + Math.max(0, page - this.before - this.#length) * this.#perPage);
  }

  // Another layout of the same document, for whoever goes to a place far ahead and cannot wait for the pages before it. It begins
  // there, as if a page did, and has guesses for the numbers of its pages, whose `index` counts from its own first one. All that
  // takes a layout takes this one too. Once the real pages reach as far they are better, and soon made: the lines are known.
  startingAt(at: Place): WordLayout {
    const { list, starts } = this.context.source.sections, before = this.pageOf(at);
    let first = sectionAt(this.context.source.sections, at.block);
    while (first > 0 && list[first]!.props.pageNumbers?.start === undefined) first--;
    const number = firstNumber(list[first]!.props) + before - this.pageOf({ block: starts[first]! });
    return new WordLayout(this.context, { totals: this.#totals, from: { at, before, number } });
  }

  // Where the pages that are known end, those of an earlier version included; undefined if that is the end of the document.
  get #goesOnFrom(): Place | undefined {
    const last = this.#expectedAt(this.#length - 1);
    return last ? last.next?.at : this.#from?.at ?? { block: 0 };
  }
  // How many lines of the document they have, and how many go on one. The first pages are often emptier than the others, so a
  // full one is counted with them.
  get #linesThere(): number { return linesTo(this.document.body, this.#goesOnFrom ?? { block: this.document.body.blocks.length }); }
  get #perPage(): number {
    const begun = this.#from ? linesTo(this.document.body, this.#from.at) : 0;
    return Math.max(1, (this.#linesThere - begun + linesOn(this.context.source.sections.list[0]!.props)) / (this.#length + 1));
  }
  // So many pages from the first one here to that line, with a part of the last.
  #guessed(lines: number): number { return this.#length + Math.max(0, lines - this.#linesThere) / this.#perPage; }

  // ---- making pages ----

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
    if (this.#first && this.#first === this.#ahead.length) {
      this.#ahead = [];
      this.#first = 0;
    }
    return true;
  }

  // Where the next page begins.
  #start(): PageStart {
    const { pageless, source } = this.context, last = this.#pages.at(-1);
    if (last) return last.next!;
    if (!this.#from) return pageless ? firstStretch : firstPage(source.sections);
    const { at, number } = this.#from, section = sectionAt(source.sections, at.block), begins = !at.row && source.sections.starts[section] === at.block;
    return pageless ? { ...firstStretch, at } : { section, at, number, lineNumber: 0, notes: [], ...(begins && { fresh: true, hard: true }) };
  }

  // Some of the work for the next page that can be done in pieces. False when there is none.
  #prepare(): boolean {
    return !this.complete && this.#tables.step(this.context.source.sections, this.#start());
  }

  #lay(start: PageStart, index: number): LaidPage {
    const { context } = this, { sections } = context.source;
    if (context.pageless) {
      const known = new Set<number>();
      for (let i = this.#first; i < this.#ahead.length; i++) {
        const { at } = this.#ahead[i]!.start;
        if (at.block > start.at.block && !at.row && !at.offset) known.add(at.block);
      }
      return layStretch(context, sections.list[0]!, start, index, known);
    }
    return ended(layPage(context, sections, start, index, this.#totals));
  }

  #takeOver(start: PageStart): LaidPage | undefined {
    const ahead = this.#ahead, { block, row = 0 } = start.at;
    while (this.#first < ahead.length) {
      const { at } = ahead[this.#first]!.start;
      if (at.block > block || (at.block === block && (at.row ?? 0) >= row)) break;
      this.#first++;
    }
    for (let i = this.#first; i < ahead.length && ahead[i]!.start.at.block === block; i++) {
      if (!equal(ahead[i]!.start, start)) continue;
      const page = ahead[i]!, index = this.#pages.length;
      this.#first = i + 1;
      return !this.#saysTheSame(page) ? undefined : page.index === index ? page : { ...page, index };
    }
    return undefined;
  }

  // Whether what the headers of a page repeat of the text is still right, and the number of the chapter in its own.
  #saysTheSame({ number, facts, section, quoted = [], start, next = { ...start, at: { block: Infinity } } }: LaidPage): boolean {
    return number.text === this.context.source.pageNumber(start.number, section.props, start.at.block, next.at).text
      && (facts.chapterStart === undefined || facts.chapterStart === this.context.source.pageNumber(start.number, section.props, start.at.block).text)
      && quoted.every((quote) => quote.text === quoteOf(this.context, quote, start.at.block, next));
  }

  // Now that the number of pages is known, makes the next page anew that says another. True if there was one.
  #correct(): boolean {
    if (this.#from) return false;          // it is not known here
    if (!this.#counted) {
      const sections: number[] = this.context.source.sections.list.map(() => 0);
      let referenced = false;
      for (const { section, facts } of this.#pages) {
        sections[section.index]!++;
        referenced ||= facts.usesReferences === true;
      }
      // Keep the same counts across edits so each NUMPAGES footer need not compare every section again.
      const totals = { pages: this.#pages.length, sections, ...(referenced && { references: new PageReferences(this, sections) }) };
      if (!equal(this.#totals, totals)) this.#totals = totals;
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
        this.#ahead = this.#pages.splice(this.#checked + 1);
        this.#first = 0;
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
      return new WordLayout(context, { totals: this.#totals, former: this.expected, from: movedTo(this.#from, document, 0, from.length, 0) });

    const numbered = !source.countsAs(old), same = (i: number, j: number): boolean => from[i] === to[j]
      && (!numbered || old.stamp(i) === source.stamp(j));
    const least = Math.min(from.length, to.length);
    let head = 0, tail = 0;
    while (head < least && same(head, head)) head++;
    while (tail < least - head && same(from.length - 1 - tail, to.length - 1 - tail)) tail++;

    const rest = from.length - tail, shift = to.length - from.length;
    const remaining = this.#ahead.slice(this.#first);
    const shows = ({ start, next }: LaidPage): boolean => start.at.block <= head && next?.at.block === head;
    const isShown = this.#pages.some(shows) || remaining.some(shows);
    const table = isShown && !shift && rest === head + 1 ? editedTable(this.context, context, head) : undefined;
    const unchanged = (page: LaidPage): boolean => (page.reach <= head && page.next !== undefined) || table?.endsBefore(page) === true;
    const kept = this.#pages.findIndex((page) => !unchanged(page)), pages = kept < 0 ? [...this.#pages] : this.#pages.slice(0, kept);
    // Several people write at several places: between them there are pages with nothing new on them, which may have moved.
    const places = placesOf(from, to, head, rest, rest + shift);
    const shiftOf = ({ start: { at: { block } }, reach, next }: LaidPage): number | undefined => {
      if (block >= rest) return shift;
      const by = (places?.get(from[block]!) ?? NaN) - block;
      if (Number.isNaN(by) || (!next && reach + by !== to.length)) return undefined;
      for (let i = block; i < reach; i++) if (!same(i, i + by)) return undefined;
      return by;
    };
    const ahead: LaidPage[] = [];
    for (const page of this.#pages.slice(pages.length).concat(remaining)) {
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
    const began = movedTo(this.#from, document, head, rest, shift);
    if (began?.at !== this.#from?.at) return new WordLayout(context, { ahead: pages.concat(ahead).map(again), totals: this.#totals, from: began });
    return new WordLayout(context, { pages: pages.map(again), ahead: ahead.map(again), totals: this.#totals, from: began });
  }

  // The same document seen in another way.
  withOptions(options: Partial<SourceOptions>): WordLayout {
    return new WordLayout(new Context(new Source(this.document, { ...this.context.source.options, ...options }), options.fonts
      ? emptyMemory() : this.context.memory as Memory), { former: this.expected, from: this.#from });
  }
}

const MOST_RECOUNTS = 3;
const ROUNDED = 1e-6;                      // so much of a page is none
const isBefore = (one: Place, other: Cursor): boolean =>
  one.block < other.block || (one.block === other.block && (other.row ? (one.row ?? 0) < other.row : other.offset !== undefined && !one.row));

// Pages are ordered by block. Several may begin within one paragraph, table or set of notes.
function pageAfter(pages: readonly LaidPage[], from: number, place: Place): number {
  let low = from, high = pages.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (pages[middle]!.start.at.block < place.block) low = middle + 1;
    else high = middle;
  }
  while (low < pages.length && !isBefore(place, pages[low]!.start.at)) low++;
  return low;
}

const SHARED = ['headers', 'section', 'settings', 'media', 'noteSeparators'] as const; // beside the styles, which the formatter goes by

// The section that a block is in.
const sectionAt = ({ list, starts }: Sections, block: number): number => Math.max(0, Math.min(starts.findLastIndex((start) => start <= block), list.length - 1));

// ---- pages of an earlier version ----

// Where a layout begins in another version, in which the blocks from `head` to `rest` are others and those after them are moved.
function movedTo(from: Beginning | undefined, { body: { blocks } }: WordDocument, head: number, rest: number, shift: number): Beginning | undefined {
  if (!from || from.at.block < head) return from;
  const block = Math.max(0, Math.min(from.at.block + (from.at.block >= rest ? shift : 0), blocks.length - 1)), { row = 0 } = from.at;
  if (block === from.at.block && !row) return from;
  const table = blocks[block] as Block | Table;
  return { ...from, at: { block, ...(row && table.type === 'table' && 'rows' in table && row < table.rows.length && { row }) } };
}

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
