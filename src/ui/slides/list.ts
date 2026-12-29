// The slides beside the one that is worked on, each as a small picture with its number, under the names of their sections. Only
// those that are seen are painted, a few in each frame, and the one that somebody writes on a little later, so typing never waits for it.
import type { Item } from '../../core/paint/scene.ts';
import { showPage } from '../../core/paint/show.ts';
import type { SlideEnvironment } from '../../slides/layout/environment.ts';
import { isEmptyPlaceholder, paintSlide } from '../../slides/layout/paint.ts';
import { slideName } from '../../slides/resolve/fields.ts';
import type { Presentation, Slide } from '../../slides/model.ts';
import { h, icon, onPress, setAttribute, setStyle } from '../kit/dom.ts';
import { down } from '../kit/icons/base.ts';

export interface Marks {
  readonly current: number;
  readonly chosen: readonly number[];
  readonly goal?: number | undefined;      // before which slide those that are dragged would go
}

interface Row {
  readonly element: HTMLElement;
  readonly number: HTMLElement;
  readonly room: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  slide: Slide;
  isSeen: boolean;
  painted?: { readonly slide: Slide; readonly standing: unknown; readonly at: number; readonly environment: SlideEnvironment; readonly width: number };
}

const SMALL = 92, SLOW = 8, SOON = 160; // pixels, of one in a row across; milliseconds of a frame for this, and until the slide that is changed is painted again

export class SlideList {
  readonly all = h('div', {});
  readonly element = h('div', { class: 'to-slides' }, this.all);
  onSection: ((index: number, event: MouseEvent) => void) | undefined; // the other button on the name of a section
  readonly #rows = new Map<string, Row>();
  readonly #of = new WeakMap<Element, Row>();
  readonly #watch: IntersectionObserver;
  readonly #sizes: ResizeObserver;
  #wide = 0;                               // pixels that there are for a picture, which a scroll bar beside them takes some of
  readonly #closed = new Set<string>();    // sections of which only the name is shown
  readonly #drop = h('div', { class: 'to-drop' });
  #order: readonly Row[] = [];             // those that are not in a closed section
  #listed: { readonly slides: unknown; readonly sections: unknown } | undefined;
  #document: Presentation;
  #environment: SlideEnvironment;
  #marks: Marks = { current: 0, chosen: [0] };
  #standing: { readonly of: readonly unknown[] } = { of: [] };
  #isNarrow = false;
  #frame = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #isHeld = true;

  constructor(document: Presentation, environment: SlideEnvironment) {
    this.#document = document;
    this.#environment = environment;
    this.#watch = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) { const row = this.#of.get(target); if (row) row.isSeen = isIntersecting; }
      this.#later();
    }, { root: this.element, rootMargin: '240px' });
    this.#sizes = new ResizeObserver(() => {
      this.#wide = this.#order[0]?.room.clientWidth ?? 0;
      this.#later();
    });
    this.#sizes.observe(this.all);
    this.#list();
  }

  set environment(environment: SlideEnvironment) {
    this.#environment = environment;
    this.#later();
  }
  // Painted after the slide that is worked on has been, and that not before its fonts are there.
  set isHeld(isHeld: boolean) {
    if (this.#isHeld === isHeld) return;
    this.#isHeld = isHeld;
    this.#later();
  }
  set isNarrow(is: boolean) {
    if (this.#isNarrow === is) return;
    this.#isNarrow = is;
    for (const row of this.#rows.values()) this.#size(row);
    this.#later();
  }
  get isAcross(): boolean { return this.#isNarrow; }

  show(document: Presentation, marks: Marks): void {
    const before = this.#document, hasMoved = marks.current !== this.#marks.current;
    this.#document = document;
    if (document.width !== before.width || document.height !== before.height) for (const row of this.#rows.values()) this.#size(row);
    this.#list();
    this.#mark(marks);
    if (hasMoved) this.reveal(marks.current);
    if (document === before) return;
    if (document.slides.length !== before.slides.length || hasMoved) this.#later();
    else this.#timer ??= setTimeout(() => { this.#timer = undefined; this.#later(); }, SOON);
  }

  reveal(index: number): void { this.#rows.get(this.#document.slides[index]?.id ?? '')?.element.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }

  // The slide under the pointer, or nearest to it, and whether in its second half. Undefined: on the name of a section, or beyond the last.
  at({ clientX, clientY, target, type }: MouseEvent): { readonly index: number; readonly isBehind: boolean } | undefined {
    if (type.endsWith('down') && !(target as Element | null)?.closest?.('.to-thumb')) return undefined;
    const isAcross = this.#isNarrow, at = isAcross ? clientX : clientY, rows = this.#order;
    let low = 0, high = rows.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1, { bottom, right } = rows[middle]!.element.getBoundingClientRect();
      if (at > (isAcross ? right : bottom)) low = middle + 1;
      else high = middle;
    }
    const row = rows[low], box = row?.element.getBoundingClientRect();
    return row && box && { index: this.#document.slides.indexOf(row.slide), isBehind: isAcross ? at > box.left + box.width / 2 : at > box.top + box.height / 2 };
  }

  // Where the field for keys is to be, so that focusing it scrolls to nowhere else.
  placeOf(index: number): readonly [x: number, y: number, height: number] {
    const { offsetLeft = 0, offsetTop = 0, offsetHeight = 0 } = this.#rows.get(this.#document.slides[index]?.id ?? '')?.element ?? {};
    return [offsetLeft + 4, offsetTop, offsetHeight];
  }

  // ---- the rows ----

  #list(): void {
    const { slides, sections } = this.#document;
    if (this.#listed?.slides === slides && this.#listed.sections === sections) return;
    this.#listed = { slides, sections };
    const wanted: Element[] = [], order: Row[] = [], first = new Map<string, number>(), counts = sections?.map((section) => section.slides.length) ?? [];
    let isClosed = false;
    for (const [i, section] of sections?.entries() ?? []) if (section.slides[0] !== undefined) first.set(section.slides[0], i);
    const there = new Set<string>();
    for (const [i, slide] of slides.entries()) {
      const section = first.get(slide.id);
      if (section !== undefined) {
        wanted.push(this.#heading(section, sections![section]!.name, counts[section]!));
        isClosed = this.#closed.has(sections![section]!.id);
      }
      const row = this.#rows.get(slide.id) ?? this.#made(slide);
      there.add(slide.id);
      row.slide = slide;
      if (row.number.textContent !== `${i + 1}`) row.number.textContent = `${i + 1}`;
      setAttribute(row.element, 'data-hidden', slide.hidden ? '' : undefined);
      setAttribute(row.element, 'aria-label', slideName(slide, i));
      if (isClosed) continue;
      wanted.push(row.element);
      order.push(row);
    }
    for (const [id, { element }] of this.#rows) {
      if (there.has(id)) continue;
      this.#watch.unobserve(element);
      this.#rows.delete(id);
    }
    for (const [i, section] of sections?.entries() ?? []) if (!section.slides.length) wanted.push(this.#heading(i, section.name, 0));
    this.#order = order;
    // What stands where it stood stays, so that nothing is scrolled or loses the pointer.
    const now = [...this.all.children].filter((element) => element.matches('.to-thumb, .to-section'));
    if (now.length === wanted.length && now.every((element, i) => element === wanted[i])) return;
    const kept = new Set(wanted);
    for (const element of now) if (!kept.has(element)) element.remove();
    let before = this.all.querySelector(':scope > :not(.to-thumb, .to-section)');
    for (const element of wanted.toReversed()) {
      if (element.parentElement !== this.all || element.nextElementSibling !== before) this.all.insertBefore(element, before);
      before = element;
    }
  }

  #made(slide: Slide): Row {
    const canvas = h('canvas', { 'aria-hidden': 'true' }), number = h('span', { class: 'to-slide-number' });
    const room = h('div', {}, canvas, number), element = h('div', { class: 'to-thumb', role: 'option' }, room);
    const row: Row = { element, number, room, canvas, slide, isSeen: false };
    this.#rows.set(slide.id, row);
    this.#of.set(element, row);
    this.#size(row);
    this.#watch.observe(element);
    return row;
  }

  // One below the other they are as wide as there is room for, and across as high.
  get #width(): number { return this.#isNarrow ? Math.min(SMALL, (54 * this.#document.width) / this.#document.height) : this.#wide ||= this.#order[0]?.room.clientWidth ?? 0; }
  #size({ room }: Row): void {
    const { width, height } = this.#document;
    // Its width, not only its `flex-basis`: Safari does not count that for the row around it, and they would cover each other.
    setStyle(room, { ...(this.#isNarrow ? { flex: 'none', width: `${this.#width}px` } : { flex: undefined, width: undefined }), 'aspect-ratio': `${width} / ${height}` });
  }

  readonly #headings = new Map<string, HTMLElement>();
  #heading(index: number, name: string, count: number): HTMLElement {
    const { id } = this.#document.sections![index]!, key = `${id} ${index} ${name} ${count}`, there = this.#headings.get(key);
    if (there) return there;
    const element = h('button', { class: 'to-section', type: 'button', 'aria-expanded': String(!this.#closed.has(id)) }, icon(down, 14), h('span', {}, name), h('small', {}, `${count}`));
    onPress(element, () => { this.fold(id, !this.#closed.has(id)); });
    element.addEventListener('contextmenu', (event) => { event.preventDefault(); event.stopPropagation(); this.onSection?.(index, event); });
    this.#headings.set(key, element);
    return element;
  }
  fold(id: string, isClosed: boolean): void {
    if (isClosed) this.#closed.add(id);
    else this.#closed.delete(id);
    for (const [key, element] of this.#headings) if (key.startsWith(`${id} `)) setAttribute(element, 'aria-expanded', String(!isClosed));
    this.#listed = undefined;
    this.#list();
    this.#mark(this.#marks);
  }

  #mark(marks: Marks): void {
    this.#marks = marks;
    const { slides } = this.#document, chosen = new Set(marks.chosen.map((index) => slides[index]?.id)), { goal } = marks;
    for (const [id, { element }] of this.#rows) setAttribute(element, 'aria-selected', chosen.has(id) ? 'true' : undefined);
    const last = goal !== undefined && goal >= slides.length, row = goal === undefined ? undefined : this.#rows.get(slides[last ? goal - 1 : goal]?.id ?? '')?.element;
    if (!row) { this.#drop.remove(); return; }
    if (!this.#drop.isConnected) this.all.append(this.#drop);
    const at = this.#isNarrow ? row.offsetLeft + (last ? row.offsetWidth : 0) : row.offsetTop + (last ? row.offsetHeight : 0);
    setStyle(this.#drop, this.#isNarrow ? { left: `${at}px`, top: undefined } : { top: `${at}px`, left: undefined });
  }

  // ---- painting ----

  #later(): void { if (!this.#isHeld) this.#frame ||= requestAnimationFrame(() => { this.#frame = 0; this.#paint(); }); }

  #paint(): void {
    const { layouts, masters, themes, tableStyles, defaultText, width, height } = this.#document, of = [layouts, masters, themes, tableStyles, defaultText, width, height];
    if (of.some((part, i) => part !== this.#standing.of[i])) this.#standing = { of };
    const start = performance.now(), environment = this.#environment, wide = this.#width;
    if (!wide) return;                     // it is not in the page yet
    for (const [at, row] of this.#order.entries()) {
      const { painted, slide, isSeen } = row;
      if (!isSeen || (painted?.slide === slide && painted.standing === this.#standing && painted.at === at && painted.environment === environment && painted.width === wide)) continue;
      if (performance.now() - start > SLOW) { this.#later(); return; }
      row.painted = { slide, standing: this.#standing, at, environment, width: wide };
      void showPage(row.canvas, { width, height, scene: pictureOf(this.#document, slide, environment) }, { media: this.#document.media, fonts: environment.fonts, scale: wide / width });
    }
  }

  stop(): void {
    this.#watch.disconnect();
    this.#sizes.disconnect();
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#timer);
  }
}

// As it is shown to others: without what empty placeholders say.
function pictureOf(document: Presentation, slide: Slide, environment: SlideEnvironment): readonly Item[] {
  const scene = paintSlide(document, slide, environment), empty = new Set(slide.shapes.filter(isEmptyPlaceholder).map(({ id }) => id));
  if (!empty.size) return scene;
  return scene.filter(({ source }) => { const from = source as { readonly of?: string; readonly shape?: string } | undefined; return from?.of !== 'slide' || !empty.has(from.shape ?? ''); });
}
