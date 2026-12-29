// The pages of a document in a window that is scrolled. It needs nothing of what it takes to write in them, so they are seen before
// that is there; `over` is what the writing puts on them.
import type { AccessLayer } from '../../core/access/layer.ts';
import type { WebFonts } from '../../core/fonts/web.ts';
import type { Page, Scene } from '../../core/paint/scene.ts';
import { PIXELS_PER_POINT, showPage } from '../../core/paint/show.ts';
import type { PagePoint } from '../../core/paint/stack.ts';
import type { TextPosition } from '../../core/document/op.ts';
import { loadPainters, needsPainters } from '../../core/drawing/paint/load.ts';
import { ScrolledPages, type ShownPages } from '../../word/input/scrolled.ts';
import type { WordLayoutOptions } from '../../word/layout/layout.ts';
import { paintPage } from '../../word/layout/paint.ts';
import type { PlacedRects } from '../../word/layout/positions.ts';
import type { LaidPage } from '../../word/layout/types.ts';
import type { WordDocument } from '../../word/model.ts';
import { Arrival } from '../kit/arrival.ts';
import { h, setStyle } from '../kit/dom.ts';
import type { Fits } from '../kit/zoom.ts';

// What is over the pages: what is selected, what drawings are taken by, the caret.
export interface Over {
  marks(page: number): Scene;
  rects(shown: ShownPages): readonly (PlacedRects & { readonly found?: true })[];
  painted(shown: ShownPages): void;        // after the pages are where they belong
}

interface Seen {
  readonly element: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  page?: LaidPage;
  layout?: unknown;
  scale?: number;
  hasMarks?: boolean;
  rects: HTMLElement[];
  access?: AccessLayer;
}

const NARROW = 600, MARGIN = 14, GAP = 16; // pixels. Around a page there is as much as `stackPages` leaves
const QUIET = 300;                         // milliseconds until those who do not see it are told, too

export class WordView {
  readonly scroller = h('div', { class: 'to-view', tabindex: '-1' });
  readonly all = h('div', { style: { position: 'relative', margin: '0 auto', cursor: 'text' } });
  readonly pages: ScrolledPages;
  over: Over | undefined;
  #scale: number;
  #used: WordLayoutOptions;
  readonly web: WebFonts;
  readonly #seen = new Map<number, Seen>();
  readonly #spare: Seen[] = [];
  readonly #watch: ResizeObserver;
  readonly #resized: () => void;
  readonly #arrival = new Arrival(() => {
    this.#show();
    return this.#pictures;
  });
  #pictures: Promise<unknown> | undefined; // being painted
  #frame = 0;
  #speaking: ReturnType<typeof setTimeout> | undefined;
  #loading = false;
  #isHeld = true;
  #page: number | undefined;               // that is to be seen first
  #isPageless = true;
  #document: WordDocument;

  constructor(document: WordDocument, { web, options, scale, page, resized }: { web: WebFonts; options: WordLayoutOptions; scale: number; page?: number | undefined; resized: () => void }) {
    this.#document = document;
    this.web = web;
    this.#used = options;
    this.#scale = scale;
    this.#page = page;
    this.#resized = resized;
    this.scroller.append(this.all);
    this.pages = new ScrolledPages(document, { ...options, scale: scale * PIXELS_PER_POINT, changed: () => { this.later(); } });
    this.pages.isHeld = true;
    this.scroller.addEventListener('scroll', () => { this.#scroll(); }, { passive: true });
    this.#watch = new ResizeObserver(() => { this.#resize(); });
    this.#watch.observe(this.scroller);
  }

  // Once it is in the page.
  start(): void {
    this.#resize();
    if (this.#page) this.goToPage(this.#page);
  }
  // Until all has come that it is to be seen with.
  get ready(): Promise<void> { return this.#arrival.promise; }
  // What waits for the next frame is painted at once.
  now(): void {
    if (!this.#frame) return;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#show();
  }

  get scale(): number { return this.#scale * PIXELS_PER_POINT; }
  get options(): WordLayoutOptions { return this.#used; }
  get isNarrow(): boolean { return this.#used.pageless !== undefined; }
  // How large a page could be for all of its width to be seen, and all of it.
  get fits(): Fits {
    if (this.isNarrow) return { page: 1, width: 1 };
    const { width: across = 595, height: down = 842 } = this.pages.shown.layout.pages[0] ?? {}, { clientWidth, clientHeight } = this.scroller;
    const [width, height] = [[clientWidth, across], [clientHeight, down]].map(([room, size]) => Math.max(0.1, (room! - 2 * GAP) / (size! * PIXELS_PER_POINT))) as [number, number];
    return { page: Math.min(width, height), width };
  }
  // Whether a phone gets lines as long as it is wide, or pages after all.
  set isPageless(is: boolean) {
    this.#isPageless = is;
    this.#resize();
  }
  get isPageless(): boolean { return this.#isPageless; }

  update(document: WordDocument, caret?: TextPosition): void {
    this.#document = document;
    this.pages.update(document, caret);
    this.later();
  }

  zoom(scale: number, at?: { readonly clientX: number; readonly clientY: number }): void {
    const { left, top } = this.scroller.getBoundingClientRect(), y = at ? at.clientY - top : 0, x = at ? at.clientX - left : this.scroller.clientWidth / 2;
    const held = at && this.pointAt(at), across = (this.scroller.scrollLeft + x) / Math.max(1, this.all.offsetWidth);
    this.#scale = scale;
    this.pages.withOptions({ scale: this.scale, ...this.#pageless() });
    this.#show();
    if (held) this.scroller.scrollTop = this.pages.shown.place(held)[1] - y; // what is under the pointer stays there
    this.scroller.scrollLeft = across * this.all.offsetWidth - x;
  }

  set(options: Partial<WordLayoutOptions>): void {
    this.#used = { ...this.#used, ...options };
    this.pages.withOptions(options);
  }

  pointAt({ clientX, clientY }: { readonly clientX: number; readonly clientY: number }): PagePoint | undefined {
    const { left, top } = this.all.getBoundingClientRect();
    return this.pages.shown.at(clientX - left, clientY - top);
  }

  // Scrolls so far that a place is seen, a little below the top.
  goTo(point: PagePoint): void { this.scroller.scrollTop = this.pages.shown.place(point)[1] - this.scroller.clientHeight / 4; }

  // To the top of a page, from 1 on.
  goToPage(page: number): void {
    this.pages.goToPage(page - 1);
    this.#show();
  }

  // To where the next page begins, or this one or the one before it. In one column that is as much as is seen.
  turnPage(by: -1 | 1): void {
    const { shown } = this.pages, { seen, scrolled, layout: { before } } = shown, from = shown.place({ page: 0, x: 0, y: 0 })[1];
    if (this.isNarrow || !seen.length) { this.scroller.scrollTop += by * this.scroller.clientHeight; return; }
    const topOf = (index: number): number => shown.place({ page: index, x: 0, y: 0 })[1] - (before ? 0 : from);
    const next = by > 0 ? seen.find(({ index }) => topOf(index) > scrolled + 1)?.index ?? seen.at(-1)!.index + 1
      : seen.findLast(({ index }) => topOf(index) < scrolled - 1)?.index ?? seen[0]!.index - 1;
    if (before + next >= 0) this.goToPage(before + next + 1);
  }

  // Once for a frame, however much has happened.
  later(): void { this.#frame ||= requestAnimationFrame(() => { this.#frame = 0; this.#show(); }); }

  #pageless(): Partial<WordLayoutOptions> {
    const { clientWidth: width } = this.scroller, isNarrow = this.#isPageless && width > 0 && width < NARROW, before = this.#used.pageless;
    const pageless = isNarrow ? { width: width / this.scale, margin: MARGIN } : undefined;
    if (before?.width === pageless?.width) return {};
    this.#used = { ...this.#used, ...(pageless && { pageless }) };
    if (!pageless) delete (this.#used as { pageless?: unknown }).pageless;
    return { pageless } as Partial<WordLayoutOptions>;
  }

  #resize(): void {
    const { clientHeight: height } = this.scroller;
    if (!height) return;
    const pageless = this.#pageless();
    if ('pageless' in pageless) this.pages.withOptions(pageless);
    this.pages.scroll(this.scroller.scrollTop, height);
    this.#resized();
    this.#show();
  }
  #scroll(): void { this.pages.scroll(this.scroller.scrollTop, this.scroller.clientHeight); }

  #show(): void {
    const { shown } = this.pages, { layout, seen, width, height, scrolled } = shown, { scale } = this;
    setStyle(this.all, { width: `${width}px`, height: `${height}px`, 'padding-block': undefined });
    if (Math.abs(this.scroller.scrollTop - scrolled) >= 1) this.scroller.scrollTop = scrolled; // other pages than before, and what is seen stays where it is
    const there = new Set(seen.map(({ index }) => index)), rects = this.over?.rects(shown) ?? [];
    for (const [index, one] of this.#seen) {
      if (there.has(index)) continue;
      this.#seen.delete(index);
      one.element.remove();
      this.#spare.push(one);
    }
    const pictures: Promise<void>[] = [], isTime = this.#arrival.isTimeFor(this.web);
    for (const page of seen) {
      let one = this.#seen.get(page.index);
      if (!one) {
        this.#seen.set(page.index, (one = this.#spare.pop() ?? newPage()));
        this.all.append(one.element);
      }
      const [left, top] = shown.place({ page: page.index, x: 0, y: 0 });
      setStyle(one.element, { left: `${left}px`, top: `${top}px`, width: `${page.width * scale}px`, height: `${page.height * scale}px`, 'box-shadow': this.isNarrow ? 'none' : undefined });
      const marks = this.over?.marks(page.index) ?? [];
      if (isTime && (one.page !== page || one.layout !== layout || one.scale !== scale || marks.length || one.hasMarks)) {
        const painted: Page = paintPage(layout.context, page);
        pictures.push(showPage(one.canvas, marks.length ? { ...painted, scene: [...painted.scene, ...marks] } : painted, { media: layout.document.media, fonts: layout.context.fonts, scale }));
        Object.assign(one, { page, layout, scale, hasMarks: marks.length > 0 });
      }
      this.#mark(one, rects.filter((rect) => rect.page === page.index));
    }
    if (pictures.length && !this.#arrival.isOver) this.#pictures = Promise.all(pictures);
    if (isTime) this.#release();
    this.over?.painted(shown);
    this.#load();
    clearTimeout(this.#speaking);
    this.#speaking = setTimeout(() => { void this.#speak(); }, QUIET);
  }

  // The pages that are not seen are laid out after those that are.
  #release(): void {
    if (!this.#isHeld) return;
    this.#isHeld = false;
    this.pages.isHeld = false;
  }

  // What is selected is over the paper, not on it, so nothing has to be painted again when that changes.
  #mark(one: Seen, rects: readonly (PlacedRects & { readonly found?: true })[]): void {
    for (const element of one.rects) element.remove();
    one.rects = rects.map(({ matrix, rects: some, found }) => h('div', { class: found ? 'to-marks to-found' : 'to-marks', style: { transform: `scale(${this.scale}) matrix(${matrix.join()})` } },
      ...some.map(({ x, y, width, height }) => h('i', { style: { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` } }))));
    one.element.append(...one.rects);
  }

  // Fonts come after what was laid out with them, and so does what paints a chart that was put in.
  #load(): void {
    if (this.#loading) return;
    this.#loading = true;
    void (async () => {
      const painters = needsPainters(this.#document, this.#used) ? await loadPainters(this.#document) : {};
      await this.web.load();
      this.#loading = false;
      const options = { ...painters, fonts: this.web.fonts, hyphenate: this.web.hyphenate };
      if (Object.entries(options).some(([name, value]) => this.#used[name as keyof WordLayoutOptions] !== value)) {
        this.set(options);
        if (this.#arrival.isOver) return;
        if (this.#page) this.pages.goToPage(this.#page - 1); // with these fonts it begins elsewhere
        this.now();                        // nobody sees it yet, so there may be no frames
      } else this.#arrival.end(this.#pictures);
    })().catch(() => {
      this.#loading = false;
      this.#arrival.end();
    });
  }

  // Elements for those who hear the document or feel it: made in a quiet moment, for nobody hears a page while it is scrolled.
  async #speak(): Promise<void> {
    const [{ accessPage }, { AccessLayer: Layer }] = await Promise.all([import('../../word/layout/access/index.ts'), import('../../core/access/layer.ts')]), { layout } = this.pages.shown;
    for (const [index, one] of this.#seen) {
      if (!one.access) one.element.append((one.access = new Layer({ fonts: layout.context.fonts })).element);
      one.access.show(accessPage(layout, index), this.scale);
    }
  }

  stop(): void {
    this.#watch.disconnect();
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#speaking);
    this.#arrival.stop();
    this.pages.stop();
    for (const { access } of [...this.#seen.values(), ...this.#spare]) access?.close();
  }
}

function newPage(): Seen {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  return { canvas, element: h('div', { class: 'to-page' }, canvas), rects: [] };
}
