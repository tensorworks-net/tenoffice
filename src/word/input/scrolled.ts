// The pages of a document in a window that is scrolled, however many there are. Those in sight are made at once, the others in the
// pauses. Whoever goes far ahead before these are there does not wait for them: until they have come as far, there are pages that
// begin a little before that place (`startingAt`). When one takes the other's place, what is seen stays where it is.
//
//   const pages = new ScrolledPages(document, { fonts, changed: () => draw(pages.shown) });
//   pages.scroll(view.scrollTop, view.clientHeight);         whenever that is another
//   pages.update(input.shown.document, input.isOwn ? textAt(input.shown.selection).focus : undefined);
//   pages.stop();
//
// In CSS pixels from the top of all pages, but for places on a page.
import type { TextPosition } from '../../core/document/op.ts';
import { stackPages, type PagePoint, type PageStack, type StackOptions } from '../../core/paint/stack.ts';
import { blockStarts, isParagraph, locate } from '../../core/text/text.ts';
import { layoutDocument, type WordLayout, type WordLayoutOptions } from '../layout/layout.ts';
import { caret as caretOf } from '../layout/positions.ts';
import type { LaidPage } from '../layout/types.ts';
import type { WordDocument } from '../model.ts';

type Place = Parameters<WordLayout['pageOf']>[0];

// What is seen, for somebody else who is to see the same: the first block that begins in sight, and how many points of the page it is
// below the window's upper edge.
export interface ScrolledPlace { readonly block: number; readonly row?: number; readonly y: number }

export interface ScrolledOptions extends WordLayoutOptions, StackOptions {
  readonly changed?: () => void;           // `shown` is another
}

export interface ShownPages {
  readonly layout: WordLayout;             // for input and painting. It may begin far ahead, and the numbers of pages are its own
  readonly seen: readonly LaidPage[];
  readonly width: number;
  readonly height: number;                 // for the scroll bar. Estimated while laying out, capped at the browser's limit
  readonly scrolled: number;               // how far the window is to be scrolled, if it is not already
  at(x: number, y: number): PagePoint | undefined; // as those of a PageStack
  place(point: PagePoint): readonly [x: number, y: number];
}

const FEW = 5;                             // so many pages can be waited for
const BEFORE = 2;                          // so many are made before a place far ahead, for whoever goes back a little from there
const SLICE = 8, PAUSE = 100;              // milliseconds: of work at a time, and until a longer document is shown as one
const WAIT = 300;                          // milliseconds that somebody waits who asks for a page by its number

// Firefox gives an element about 18 million pixels high *zero* height. Keep a window around the visible pages at full
// scale, compressing only the space before and after it. The window follows the thumb, including at either end.
const TALLEST = 16_000_000, MARGIN = 32_768;
function compressed(height: number, room: number, scrolled: number) {
  const window = room + 2 * MARGIN;
  if (height <= TALLEST || window >= TALLEST) return undefined;
  const scale = (TALLEST - window) / (height - window);
  const first = Math.max(0, Math.min(scrolled - MARGIN, height - window)), top = first * scale;
  return {
    display: (y: number): number => y < first ? y * scale : y > first + window ? TALLEST - (height - y) * scale : y - first + top,
    original: (y: number): number => y < top ? y / scale : y > top + window ? height - (TALLEST - y) / scale : y - top + first,
    // Moving the scroll bar also moves the full-scale window.
    scroll: (y: number): number => y + Math.max(0, Math.min(y - MARGIN, TALLEST - window)) * (1 / scale - 1),
  };
}

export class ScrolledPages {
  #look: StackOptions;
  readonly #changed: () => void;
  #real: WordLayout;                       // from the first page on
  #far: WordLayout | undefined;            // what is shown instead, as long as that has not come as far
  #pages: readonly LaidPage[] = [];        // of the one that is shown, with those that it is expected to have
  #stack: PageStack = stackPages([]);
  #top = 0;                                // where the first of these is
  #scrolled = 0;
  #height = 0;
  #focus: TextPosition | undefined;
  #keepBottom = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #told = 0;
  #isHeld = false;
  #shown: ShownPages | undefined;

  constructor(document: WordDocument, { scale, gap, changed = () => {}, ...options }: ScrolledOptions) {
    this.#look = { ...(scale !== undefined && { scale }), ...(gap !== undefined && { gap }) };
    this.#changed = changed;
    this.#real = layoutDocument(document, options);
    this.#restack();
  }

  get shown(): ShownPages {
    if (this.#shown) return this.#shown;
    const stack = this.#stack, top = this.#top, layout = this.#layout, height = this.#extent;
    const scrolled = Math.max(0, Math.min(this.#scrolled, height - this.#height)), axis = compressed(height, this.#height, scrolled);
    return this.#shown = {
      layout, height: axis ? TALLEST : height, width: stack.width, seen: this.#seen(), scrolled: axis ? axis.display(scrolled) : scrolled,
      at: (x, y) => stack.at(x, (axis ? axis.original(y) : y) - top),
      place(point) {
        const [x, y] = stack.place(point);
        return [x, axis ? axis.display(y + top) : y + top];
      },
    };
  }

  // Where the window has been scrolled to, and how high it is.
  scroll(scrolled: number, height: number): void {
    const at = compressed(this.#extent, height, this.#scrolled)?.scroll(scrolled) ?? scrolled;
    if (Math.abs(at - this.#scrolled) < 1e-6 && height === this.#height) return;
    const isEnd = this.#pages.length > 0 && scrolled > 0 && scrolled + height >= this.shown.height - 1;
    this.#scrolled = at;
    this.#height = height;
    if (at + height <= this.#stack.height) this.#keepBottom = false;
    if (scrolled === 0 && this.#far) {
      this.#far = undefined;
      this.#restack();
    } else if (isEnd && !this.#layout.complete) this.#goToEnd();
    this.#makeSeen();
    this.#work();
    this.#tell();
  }

  // Another version of the document, or the same after the caret has moved. `caret`: where the one who did that is now, which is made
  // in any case, and gone to if it is far away. Without it, what is seen stays where it is, whatever others have put in before it.
  update(document: WordDocument, caret?: TextPosition): void {
    const old = this.#layout.document;
    if (document === old && !caret) return;
    this.#focus = caret;
    const kept = this.#kept(), block = kept && old.body.blocks[kept.place.block];
    this.#real = this.#real.update(document);
    this.#far = this.#far?.update(document);
    const { body } = document, own = caret && (caret.path[0] === 'body' ? { block: locate(body, (caret.path[1] ?? caret.offset) as number).index } : undefined);
    if (own && this.#layoutWith(own) !== this.#layout) this.#goTo(own, this.#height / 3);
    else if (caret || !kept) {
      if (own) this.#make(own);
      this.#restack();
    } else {
      const index = body.blocks.indexOf(block!);
      this.#goTo(index < 0 ? { ...kept.place, block: Math.min(kept.place.block, body.blocks.length - 1) } : { ...kept.place, block: index }, kept.y);
    }
    // A caret far away is outside the full-scale window. Bring it there before the browser scrolls the input into view.
    if (own && caret && this.#extent > TALLEST && (this.#layout.complete || caret.path.length === 1 && this.#layout.reaches(own))) {
      const at = caretOf(this.#layout, caret);
      if (at) {
        const y = this.#top + this.#stack.place(at)[1];
        if (Math.abs(y - this.#scrolled) > MARGIN) this.#scrolled = Math.max(0, Math.min(y - this.#height / 3, this.#extent - this.#height));
      }
    }
    this.#makeSeen();
    this.#work();
    this.#tell();
  }

  // The same document seen in another way, larger or smaller, or with fonts that have been loaded.
  withOptions({ scale, gap, ...options }: Partial<WordLayoutOptions> & StackOptions): void {
    const kept = this.#kept();
    this.#look = { ...this.#look, ...(scale !== undefined && { scale }), ...(gap !== undefined && { gap }) };
    if (Object.keys(options).length) {
      this.#real = this.#real.withOptions(options);
      this.#far = undefined;
    }
    if (kept) this.#goTo(kept.place, kept.y);
    else this.#restack();
    this.#makeSeen();
    this.#work();
    this.#tell();
  }

  // To the top of a page, from 0 on. One that cannot be waited for is about where it will be. In one column there are no pages: it is
  // where the page on paper begins.
  goToPage(page: number): void {
    const real = this.#real, paper = real.context.pageless ? real.withOptions({ pageless: undefined }) : real, end = performance.now() + WAIT;
    while (!paper.complete && paper.pages.length <= page && performance.now() < end) paper.pageAt(paper.pages.length);
    const index = Math.max(0, paper.complete ? Math.min(page, paper.pages.length - 1) : page);
    if (paper === real && index < real.pages.length) {
      this.#far = undefined;
      this.#restack();
      this.#scrolled = this.#stack.places[index]!.y - this.#stack.places[0]!.y;
    } else this.#goTo(paper.placeOf(index), 0);
    this.#makeSeen();
    this.#work();
    this.#tell();
  }

  get place(): ScrolledPlace | undefined {
    const kept = this.#kept();
    return kept && { block: kept.place.block, ...(kept.place.row && { row: kept.place.row }), y: kept.y / (this.#look.scale ?? 1) };
  }
  goTo({ block, row, y }: ScrolledPlace): void {
    const last = this.#layout.document.body.blocks.length - 1;
    this.#goTo({ block: Math.min(block, last), ...(row && block <= last && { row }) }, y * (this.#look.scale ?? 1));
    this.#makeSeen();
    this.#work();
    this.#tell();
  }

  // Whether pages out of sight can wait: what is there is going to be laid out again in a moment.
  set isHeld(isHeld: boolean) {
    this.#isHeld = isHeld;
    if (!isHeld) this.#work();
  }

  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  // ---- what is shown ----

  get #layout(): WordLayout { return this.#far ?? this.#real; }
  // How many pages come after those that are there, and about how high each is.
  get #missing(): number { return Math.max(0, this.#layout.count - this.#layout.before - this.#pages.length); }
  get #each(): number { return this.#stack.height / Math.max(1, this.#pages.length); }
  get #extent(): number {
    const height = this.#top + this.#stack.height + this.#missing * this.#each;
    // The final page may have less space below the caret than the provisional one. Leave that space until scrolled away.
    return this.#keepBottom && this.#scrolled < height ? Math.max(height, this.#scrolled + this.#height) : height;
  }

  #tell(): void {
    this.#shown = undefined;
    this.#told = performance.now();
    this.#changed();
  }

  #restack(): void {
    this.#pages = this.#layout.expected;
    this.#stack = stackPages(this.#pages, { ...this.#look, ...(this.#real.context.pageless && { gap: 0 }) });
    if (!this.#far) this.#top = 0;
  }

  #seen(): LaidPage[] {
    const from = this.#scrolled - this.#top;
    return this.#stack.seen(from, from + this.#height).map((i) => this.#pages[i]!);
  }

  // The number that the page at some height has in the layout: below zero for one before its first.
  #pageAt(y: number): number {
    const { height } = this.#stack;
    if (y < 0) return this.#far ? Math.floor(y / this.#each) : 0;
    return y < height ? this.#stack.at(0, y)?.page ?? 0 : this.#pages.length + Math.min(this.#missing - 1, Math.floor((y - height) / this.#each));
  }

  #makeSeen(): void {
    if (!this.#height) return;
    if (!this.#pages.length) {             // nobody knows yet how high one is
      this.#layout.pageAt(0);
      this.#restack();
    }
    // With each page that is made, others may be in sight.
    for (let turns = 0; turns < FEW * 2; turns++) {
      const layout = this.#layout, from = this.#scrolled - this.#top, first = this.#pageAt(from), last = this.#pageAt(from + this.#height), there = layout.pages.length;
      if (first < 0 || (!layout.complete && first >= there + FEW)) this.#goTo(this.#real.placeOf(Math.max(0, layout.before + first)), 0);
      else if (first === 0 && layout.before > 0 && turns === 0) {
        const kept = this.#kept();
        if (kept) this.#goTo(kept.place, kept.y);
      } else if (!layout.complete && last >= there) {
        layout.pageAt(last);
        this.#restack();
      } else return;
    }
  }

  // ---- which pages ----

  // Those that have a place, or will soon.
  #layoutWith(place: Place): WordLayout {
    const real = this.#real, far = this.#far;
    if (isNear(real, place)) return real;
    if (far && far.pageOf(place) > far.before && isNear(far, place)) return far;
    const page = real.pageOf(place) - BEFORE;
    return page > 0 ? real.startingAt(real.placeOf(page)) : real;
  }

  #make(place: Place): void { while (!this.#layout.reaches(place)) this.#layout.pageAt(this.#layout.pages.length); }

  // Has a place so far below the window's upper edge.
  #goTo(place: Place, y: number): void {
    const layout = this.#layoutWith(place);
    this.#keepBottom = false;
    this.#far = layout === this.#real ? undefined : layout;
    this.#make(place);
    this.#restack();
    const at = this.#heightOf(place) - y;
    if (this.#far) {
      this.#top = layout.before * this.#each;
      // It is a guess where these pages are, so the window is left alone if that is about right.
      const off = this.#top + at - this.#scrolled;
      if (Math.abs(off) < FEW * this.#each) this.#top = Math.max(0, this.#top - off);
    }
    this.#scrolled = Math.max(0, this.#top + at);
  }

  // The end of the scroll bar is that of the document, wherever that is thought to be.
  #goToEnd(): void {
    this.#goTo(this.#real.placeOf(this.#real.count - 1), 0);
    const layout = this.#layout;
    for (let more = 0; more < FEW * 2 && !layout.complete; more++) layout.pageAt(layout.pages.length);
    this.#restack();
    if (layout.complete) this.#scrolled = Math.max(0, this.#top + this.#stack.height - this.#height);
  }

  // How far down in the stack a place is.
  #heightOf(place: Place): number {
    const layout = this.#layout, page = layout.pageOf(place) - layout.before, near = this.#pages.slice(Math.max(0, page - 1), page + 2);
    const at = place.row ? undefined : this.#caretAt(place.block, near);
    return at ?? this.#stack.places[page]?.y ?? 0;
  }

  #caretAt(block: number, pages: readonly LaidPage[]): number | undefined {
    const { body } = this.#layout.document, at = isParagraph(body.blocks[block]) ? caretOf(this.#layout, { path: ['body'], offset: blockStarts(body)[block]! }, 1, undefined, pages) : undefined;
    return at && this.#stack.place(at)[1];
  }

  // What is to stay where it is: the first paragraph that begins in sight, or else the page that is.
  #kept(): { readonly place: Place; readonly y: number } | undefined {
    const seen = this.#seen(), [first] = seen, from = this.#scrolled - this.#top;
    let above: { readonly place: Place; readonly y: number } | undefined;
    for (const page of seen) {
      const end = page.next?.at.block ?? this.#layout.document.body.blocks.length;
      for (let block = page.start.at.block; block < end; block++) {
        const at = this.#caretAt(block, [page]);
        if (at === undefined) continue;
        if (at >= from && at < from + this.#height) return { place: { block }, y: at - from };
        if (at < from) above = { place: { block }, y: at - from };
      }
    }
    return above ?? (first && { place: { block: first.start.at.block, ...(first.start.at.row && { row: first.start.at.row }) }, y: this.#stack.places[first.index]!.y - from });
  }

  // ---- in the pauses ----

  #work(): void { if (!this.#isHeld) this.#timer ??= setTimeout(() => { this.#goOn(); }); }

  #goOn(): void {
    const isMore = this.#real.advance(SLICE), [first] = this.#far ? this.#seen() : [];
    let line: number | undefined;
    this.#timer = undefined;
    if (isMore) this.#work();
    if (this.#far) {
      const kept = first && this.#real.reaches(first.start.at) ? this.#kept() : undefined;
      if (!kept) return;
      const focus = this.#focus && caretOf(this.#far, this.#focus, 1, undefined, this.#far.pages);
      if (focus) line = this.shown.place(focus)[1] - this.shown.scrolled;
      this.#goTo(kept.place, kept.y);
    } else if (isMore && performance.now() - this.#told < PAUSE) return;
    this.#restack();
    this.#makeSeen();
    // A page break can now separate the first visible paragraph from the line someone is typing on.
    if (this.#focus && line !== undefined && line >= 0 && line < this.#height && !this.#far) {
      const focus = caretOf(this.#real, this.#focus, 1, undefined, this.#real.pages);
      if (focus) {
        this.#scrolled = Math.max(0, this.#stack.place(focus)[1] - line);
        this.#keepBottom = this.#real.complete && this.#scrolled + this.#height > this.#stack.height;
        this.#makeSeen();
      }
    }
    this.#tell();
  }
}

const isNear = (layout: WordLayout, place: Place): boolean => layout.reaches(place) || layout.pageOf(place) - layout.before - layout.pages.length < FEW;
