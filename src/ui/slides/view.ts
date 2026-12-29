// The slide that is worked on, as large as there is room for or as somebody wants it, with what is beside it, the list of all slides
// and the place for the notes. It needs nothing of what it takes to change them, so they are seen before that is there; `over` is
// what the editing puts on the slide.
import type { AccessLayer } from '../../core/access/layer.ts';
import type { Path } from '../../core/document/op.ts';
import type { WebFonts } from '../../core/fonts/web.ts';
import { itemBounds } from '../../core/paint/bounds.ts';
import { rectPath, translation, type Item, type Rect, type Scene } from '../../core/paint/scene.ts';
import { PIXELS_PER_POINT, showPage } from '../../core/paint/show.ts';
import { sizeOfSheet, type SlideEnvironment } from '../../slides/layout/environment.ts';
import { paintSheet } from '../../slides/layout/paint.ts';
import { loadPainters, needsPainters } from '../../slides/layout/painters.ts';
import type { SlideCaret } from '../../slides/layout/positions.ts';
import { sheetAt } from '../../slides/resolve/index.ts';
import type { Presentation } from '../../slides/model.ts';
import { Arrival } from '../kit/arrival.ts';
import { h, setAttribute, setStyle, svg } from '../kit/dom.ts';
import type { Fits } from '../kit/zoom.ts';
import { SlideList, type Marks } from './list.ts';

export interface Over {
  readonly shown: Presentation;            // while something is dragged, as it would be then
  readonly caret: SlideCaret | undefined;
  readonly isReadOnly: boolean;
  marks(): Scene;                          // what is selected, and what drawings are taken by
  painted(): void;
}

export interface ViewOptions {
  readonly web: WebFonts;
  readonly environment: SlideEnvironment;
  readonly zoom?: number | undefined;      // absent: all of the slide is seen
  readonly page?: number | undefined;      // the slide that is seen first, from 1 on
  readonly resized: () => void;
}

const NARROW = 600, QUIET = 300;           // pixels; milliseconds until those who do not see it are told, too
const FAINT = 0.4;                         // how much is seen of what is beside the slide, for in the show it is not

export class SlidesView {
  readonly scroller = h('div', { class: 'to-view to-stage', tabindex: '-1' });
  readonly bench = h('div', { class: 'to-bench' });
  readonly page = h('div', { class: 'to-page' });
  readonly below = h('div', { class: 'to-below' });
  readonly desk = h('div', { class: 'to-desk' }, this.scroller, this.below);
  readonly list: SlideList;
  over: Over | undefined;
  isFit: boolean;
  readonly index: number;                  // of the slide that is seen first
  environment: SlideEnvironment;
  readonly #main: HTMLElement;
  readonly #canvas = h('canvas', { 'aria-hidden': 'true' });
  readonly #above = h('canvas', { 'aria-hidden': 'true' });
  readonly #caretLine = svg('line', {});
  readonly #caret = svg('svg', { class: 'to-caret-line' }, this.#caretLine);
  readonly web: WebFonts;
  readonly #resized: () => void;
  readonly #watch: ResizeObserver;
  #document: Presentation;
  #sheet: Path | undefined;
  #zoom: number;
  #at = { left: 0, top: 0, width: 0, height: 0 }; // of the slide on the bench
  #painted: { readonly scene: Scene; readonly scale: number; readonly fonts: unknown } | undefined;
  #marked: { readonly marks: Scene; readonly beside: Scene; readonly key: string } | undefined;
  #caretKey = '';
  #access: AccessLayer | undefined;
  #speaking: ReturnType<typeof setTimeout> | undefined;
  readonly #arrival = new Arrival(() => {
    this.#show();
    return this.#picture;
  });
  #picture: Promise<void> | undefined;     // being painted
  #frame = 0;
  #isLoading = false;
  #isStopped = false;

  constructor(main: HTMLElement, document: Presentation, { web, environment, zoom, page = 1, resized }: ViewOptions) {
    this.#main = main;
    this.#document = document;
    this.index = Math.max(0, Math.min(document.slides.length, page) - 1);
    this.#sheet = document.slides.length ? ['slides', this.index] : undefined;
    this.web = web;
    this.environment = environment;
    this.isFit = zoom === undefined;
    this.#zoom = zoom ?? 1;
    this.#resized = resized;
    this.list = new SlideList(document, environment);
    this.#caret.toggleAttribute('hidden', true);
    this.page.append(this.#canvas);
    this.bench.append(this.page, this.#above, this.#caret);
    this.scroller.append(this.bench);
    main.classList.add('to-deck');
    main.prepend(this.list.element, this.desk);
    this.#watch = new ResizeObserver(() => { this.#resize(); });
    this.#watch.observe(this.scroller);
    this.#watch.observe(main);
  }

  // Once it is in the page.
  start(): void { this.#resize(); }
  // Until all has come that it is to be seen with.
  get ready(): Promise<void> { return this.#arrival.promise; }
  // What waits for the next frame is painted at once.
  now(): void {
    if (!this.#frame) return;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#show();
  }

  get scale(): number { return this.#zoom * PIXELS_PER_POINT; }
  get isNarrow(): boolean { return this.list.isAcross; }
  // Whether empty placeholders say what they are for, which only somebody has to know who may fill them.
  set prompts(prompts: boolean) { this.environment = this.list.environment = { ...this.environment, prompts }; }
  get #size(): { readonly width: number; readonly height: number } {
    const sheet = this.#sheet && sheetAt(this.#document, this.#sheet);
    return sheet ? sizeOfSheet(sheet) : this.#document;
  }
  get #margin(): number { return this.isNarrow ? 12 : 26; } // there is room for what drawings are turned by above it
  // How large it could be for all of it to be seen, for which no bar is needed to scroll with, whether there is one now or not; and all of its width.
  // Then it may need one, for which there has to be room beside it, also if it would need none as small as that: or else it would come and go without end.
  get fits(): Fits {
    const { width, height } = this.#size, { clientWidth, offsetWidth, offsetHeight } = this.scroller, room = 2 * this.#margin, scale = (across: number, down = Infinity): number => Math.max(0.05, Math.min((across - room) / width, (down - room) / height) / PIXELS_PER_POINT);
    this.#bar = Math.max(this.#bar, offsetWidth - clientWidth);
    const wide = scale(offsetWidth), isHigher = height * wide * PIXELS_PER_POINT + room > offsetHeight;
    return { page: scale(offsetWidth, offsetHeight), width: isHigher ? scale(offsetWidth - this.#bar) : wide };
  }
  #bar = 0;                                // how wide it is where it takes room

  update(document: Presentation, sheet: Path | undefined, marks: Marks): void {
    const { width, height } = this.#size;
    this.#document = document;
    this.#sheet = sheet;
    const now = this.#size;
    this.list.show(document, marks);
    if (this.isFit && (now.width !== width || now.height !== height)) this.#resize();
    this.later();
  }

  zoom(zoom: number, at?: { readonly clientX: number; readonly clientY: number }): void {
    const { scroller } = this, { left, top } = scroller.getBoundingClientRect(), held = at ?? { clientX: left + scroller.clientWidth / 2, clientY: top + scroller.clientHeight / 2 }, [x, y] = this.pointAt(held);
    this.#zoom = zoom;
    this.#show();
    const now = this.page.getBoundingClientRect(); // what is under the pointer stays there
    scroller.scrollBy(now.left + x * this.scale - held.clientX, now.top + y * this.scale - held.clientY);
  }

  // In points, from the corner of the slide, also beside it.
  readonly pointAt = ({ clientX, clientY }: { readonly clientX: number; readonly clientY: number }): [x: number, y: number] => {
    const { left, top } = this.page.getBoundingClientRect(), { scale } = this;
    return [(clientX - left) / scale, (clientY - top) / scale];
  };
  // And in pixels from the corner of the bench.
  placeOf([x, y]: readonly [number, number]): readonly [x: number, y: number] { return [this.#at.left + x * this.scale, this.#at.top + y * this.scale]; }

  // Once for a frame, however much has happened.
  later(): void { this.#frame ||= requestAnimationFrame(() => { this.#frame = 0; this.#show(); }); }

  #resize(): void {
    const { clientWidth } = this.#main;
    if (!clientWidth || !this.scroller.clientHeight) return;
    const isNarrow = clientWidth < NARROW;
    if (isNarrow !== this.isNarrow) {
      setAttribute(this.#main, 'data-narrow', isNarrow ? '' : undefined);
      this.list.isNarrow = isNarrow;
    }
    if (this.isFit) this.#zoom = this.fits.page;
    this.#resized();
    this.#show();
  }

  #show(): void {
    if (this.#isStopped) return;
    const document = this.over?.shown ?? this.#document, sheet = this.#sheet && sheetAt(document, this.#sheet), { scale, scroller } = this;
    this.page.hidden = !sheet;
    if (sheet) {
      const { width, height } = sizeOfSheet(sheet), wide = width * scale, high = height * scale, room = 2 * this.#margin;
      const across = this.isFit ? scroller.offsetWidth : Math.max(scroller.clientWidth, Math.ceil(wide + room)), down = this.isFit ? scroller.offsetHeight : Math.max(scroller.clientHeight, Math.ceil(high + room));
      this.#at = { left: Math.round((across - wide) / 2), top: Math.round((down - high) / 2), width: across, height: down };
      const { left, top } = this.#at, isLarger = !this.isFit && (across > scroller.clientWidth || down > scroller.clientHeight);
      setStyle(this.bench, { width: isLarger ? `${across}px` : undefined, height: isLarger ? `${down}px` : undefined });
      setStyle(this.page, { left: `${left}px`, top: `${top}px`, width: `${wide}px`, height: `${high}px` });
      const { fonts } = this.environment, scene = paintSheet(sheet, this.environment), before = this.#painted, isTime = this.#arrival.isTimeFor(this.web);
      if (isTime) this.list.isHeld = false;
      if (isTime && (before?.scale !== scale || before.fonts !== fonts || !isSame(before.scene, scene))) {
        this.#painted = { scene, scale, fonts };
        this.#picture = showPage(this.#canvas, { width, height, scene }, { media: document.media, fonts, scale });
      }
      this.#mark(document, scene, { x: 0, y: 0, width, height });
    } else {
      this.list.isHeld = false;
      setStyle(this.bench, { width: undefined, height: undefined });
      this.#above.hidden = true;
      this.#marked = undefined;
    }
    this.#placeCaret();
    this.over?.painted();
    this.#load(document);
    clearTimeout(this.#speaking);
    this.#speaking = setTimeout(() => { void this.#speak(); }, QUIET);
  }

  // What is over the slide has a canvas of its own, so the slide is not painted again when something is only selected. Whatever reaches
  // beyond the slide is seen there as well, faintly, by those who may move it: whoever only reads sees what the show would show.
  #mark({ media }: Presentation, scene: Scene, slide: Rect): void {
    const marks = this.over?.marks() ?? [], beside = this.over && !this.over.isReadOnly ? scene.filter((item) => reachesBeyond(itemBounds(item), slide)) : [], { scale } = this, { left, top, width, height } = this.#at;
    const key = `${scale} ${left} ${top} ${width} ${height}`, before = this.#marked;
    if (before?.key === key && isSame(before.marks, marks) && isSame(before.beside, beside)) return;
    this.#marked = { marks, beside, key };
    this.#above.hidden = !marks.length && !beside.length;
    if (this.#above.hidden) return;
    const transform = translation(left / scale, top / scale), all = { x: -left / scale, y: -top / scale, width: width / scale, height: height / scale };
    const items: Item[] = [
      ...(beside.length ? [{ type: 'group', transform, clip: [...rectPath(all), ...rectPath(slide)], clipRule: 'evenodd', opacity: FAINT, items: beside } as const] : []),
      ...(marks.length ? [{ type: 'group', transform, items: marks } as const] : []),
    ];
    void showPage(this.#above, { width: width / scale, height: height / scale, scene: items }, { media, fonts: this.environment.fonts, scale, paper: '' });
  }

  #placeCaret(): void {
    const caret = this.over?.caret;
    this.#caret.toggleAttribute('hidden', !caret);
    if (!caret) { this.#caretKey = ''; return; }
    const [[x1, y1], [x2, y2]] = [this.placeOf(caret.from), this.placeOf(caret.to)], key = `${x1} ${y1} ${x2} ${y2}`;
    if (key === this.#caretKey) return;
    this.#caretKey = key;
    for (const [name, value] of Object.entries({ x1, y1, x2, y2 })) setAttribute(this.#caretLine, name, `${value}`);
    this.#caret.toggleAttribute('data-turn');  // so that it is seen while one types
  }

  // Fonts come after what was laid out with them, and so does what paints a chart that was put in.
  #load(document: Presentation): void {
    if (this.#isLoading) return;
    this.#isLoading = true;
    void (async () => {
      const painters = needsPainters(document, this.environment) ? await loadPainters(document) : {};
      await this.web.load();
      this.#isLoading = false;
      const now = { ...painters, fonts: this.web.fonts };
      if (this.#isStopped || Object.entries(now).every(([name, value]) => this.environment[name as keyof SlideEnvironment] === value)) { this.#arrival.end(this.#picture); return; }
      this.environment = this.list.environment = { ...this.environment, ...now };
      this.#show();
    })().catch(() => {
      this.#isLoading = false;
      this.#arrival.end();
    });
  }

  // Elements for those who hear the slide or feel it, made in a quiet moment.
  async #speak(): Promise<void> {
    const [{ accessSlide }, { AccessLayer: Layer }] = await Promise.all([import('../../slides/layout/access/index.ts'), import('../../core/access/layer.ts')]), slide = this.#sheet?.[0] === 'slides' ? this.#document.slides[this.#sheet[1] as number] : undefined;
    if (this.#isStopped) return;
    if (!this.#access) this.page.append((this.#access = new Layer({ fonts: this.environment.fonts })).element);
    this.#access.show(slide && accessSlide(this.#document, slide, this.environment), this.scale);
  }

  stop(): void {
    this.#isStopped = true;
    this.#watch.disconnect();
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#speaking);
    this.#arrival.stop();
    this.list.stop();
    this.#access?.close();
  }
}

const isSame = (a: Scene, b: Scene): boolean => a === b || (a.length === b.length && a.every((item, i) => item === b[i]));
const reachesBeyond = ({ x, y, width, height }: Rect, slide: Rect): boolean => width >= 0 && (x < -0.5 || y < -0.5 || x + width > slide.width + 0.5 || y + height > slide.height + 0.5);
