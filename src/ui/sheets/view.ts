// A sheet in a window that is scrolled. The browser scrolls an element as large as the sheet, with its own bars and by touch, and what
// is seen of it is painted on a canvas that stays in sight. It needs nothing of what it takes to write in cells, so the sheet is seen
// before that is there; `over` is what the writing puts on it.
import type { AccessLayer } from '../../core/access/layer.ts';
import type { WebFonts } from '../../core/fonts/web.ts';
import { solid } from '../../core/paint/scene.ts';
import { PIXELS_PER_POINT, showPage } from '../../core/paint/show.ts';
import { loadPainters, needsPainters, type Painters } from '../../core/drawing/paint/load.ts';
import type { Calculation } from '../../sheets/formula/calculation.ts';
import type { CellRange } from '../../sheets/grid.ts';
import { placedDrawings } from '../../sheets/layout/drawings.ts';
import type { SheetEnvironment } from '../../sheets/layout/environment.ts';
import { cellRect, geometryOf } from '../../sheets/layout/geometry.ts';
import type { HeadingColors } from '../../sheets/layout/headings.ts';
import { paneAt, scrollTo, type Scroll, type SheetWindow, toSheet, visibleParts, windowOf } from '../../sheets/layout/panes.ts';
import { extentOf, scrollAt, scrolledTo, ScrollTrack, type SheetExtent } from '../../sheets/layout/scrolling.ts';
import { SheetTiles } from '../../sheets/layout/tiles.ts';
import { paintAhead, paintWindow, type WindowPaintOptions } from '../../sheets/layout/window.ts';
import type { Sheet, Workbook } from '../../sheets/model.ts';
import type { Place } from '../../sheets/refs.ts';
import { Arrival } from '../kit/arrival.ts';
import { h, setStyle } from '../kit/dom.ts';
import type { Fit, Fits } from '../kit/zoom.ts';

// What is over the sheet: what is selected, what drawings are taken by, the cell that is written in.
export interface SheetOver {
  look(): Pick<WindowPaintOptions, 'selection' | 'active' | 'editing' | 'over' | 'found' | 'hasHandle'>;
  goal(): Place | undefined;               // the cell that somebody has gone to since the last time, which is to be in sight
  painted(window: SheetWindow): void;
  focus(): void;
}

interface Seen { readonly document: Workbook; readonly index: number; readonly window: SheetWindow }

interface Scrolled { readonly track: ScrollTrack; x: number; y: number; extent?: SheetExtent | undefined }

const NEAR = 0.75;                         // points: a pixel
const LEAST = 0.1;                         // of what fits a window: smaller than that nothing is to be read
const FAR = 4;                             // times as much room as there is any use for
const QUIET = 300;                         // milliseconds until those who do not see it are told, too

type Rgb = readonly [red: number, green: number, blue: number];
const headings = (face: Rgb, active: Rgb, selected: Rgb, text: Rgb, activeText: Rgb, line: Rgb, accent: Rgb): HeadingColors => {
  const paint = ([red, green, blue]: Rgb) => solid([red, green, blue, 1]);
  return { face: paint(face), active: paint(active), selected: paint(selected), text: paint(text), activeText: paint(activeText), selectedText: paint([255, 255, 255]), line: paint(line), accent: paint(accent) };
};
export const MARK: Rgb = [44, 91, 214];
const LOOKS = {
  light: headings([238, 240, 243], [207, 212, 220], [31, 42, 61], [80, 88, 102], [20, 24, 33], [205, 210, 218], [31, 42, 61]),
  dark: headings([28, 32, 38], [50, 57, 68], [29, 58, 138], [148, 157, 171], [230, 233, 238], [58, 66, 78], [29, 58, 138]),
};

export class SheetsView {
  readonly element = h('div', { class: 'to-sheet' });
  readonly bar = h('div', { class: 'to-formula' });
  readonly room = h('div', { class: 'to-room' });
  readonly below = h('div', { class: 'to-below' });
  readonly scroller = h('div', { class: 'to-view', tabindex: '-1' });
  readonly all = h('div', { style: { position: 'relative' } });
  readonly seen = h('div', { class: 'to-seen' });
  readonly canvas = h('canvas', { 'aria-hidden': 'true' });
  over: SheetOver | undefined;
  environment: SheetEnvironment;
  zoom: number;
  readonly web: WebFonts;
  readonly #arrival = new Arrival(() => {
    this.#show();
    return this.#picture;
  });
  #picture: Promise<void> | undefined;     // being painted
  readonly #tiles = new SheetTiles();
  readonly #places = new Map<string, Scrolled>(); // how far each sheet has been scrolled
  readonly #watch: ResizeObserver;
  readonly #themes: MutationObserver;
  #document: Workbook;
  #index: number;
  #shown: Seen | undefined;
  #size = { width: 0, height: 0 };
  #frame = 0;
  #idle = 0;
  #speaking: ReturnType<typeof setTimeout> | undefined;
  #access: AccessLayer | undefined;
  #isLoading = false;
  #isMoved = false;                        // the sheet is to be elsewhere than where the element is scrolled to
  #isHeld = false;                         // somebody has a scroll bar in hand

  constructor(document: Workbook, { web, painters, zoom, index }: { readonly web: WebFonts; readonly painters: Painters; readonly zoom: number; readonly index: number }) {
    this.#document = document;
    this.#index = index;
    this.web = web;
    this.zoom = zoom;
    this.environment = { fonts: web.fonts, ...painters };
    this.seen.append(this.canvas);
    this.all.append(this.seen);
    this.scroller.append(this.all);
    this.room.append(this.scroller);
    this.element.append(this.bar, this.room, this.below);
    this.scroller.addEventListener('scroll', () => { this.#scroll(); }, { passive: true });
    this.scroller.addEventListener('scrollend', () => { this.#settle(); });
    // All of the scrolled element is covered but for its bars. Who lets go of one elsewhere comes back without a button. (That the scrolling is
    // over says nothing: it may have been another, before.)
    this.scroller.addEventListener('pointerdown', ({ target }) => { this.#isHeld = target === this.scroller; });
    for (const type of ['pointerup', 'pointermove', 'pointerenter'] as const) this.element.addEventListener(type, ({ buttons }) => { if (!buttons) this.#release(); }, { passive: true });
    this.#watch = new ResizeObserver(() => { this.#measure(); this.#show(); });
    this.#themes = new MutationObserver(() => { this.later(); });
  }

  // Once it is in the page.
  start(): void {
    this.#watch.observe(this.scroller);
    this.#themes.observe(this.element.closest('.to-office')!, { attributeFilter: ['data-theme'] });
    this.#measure();
    this.#show();
  }

  // Until all has come that it is to be seen with.
  get ready(): Promise<void> { return this.#arrival.promise; }
  // What waits for the next frame is painted at once.
  now(): void { if (this.#frame) this.#show(); }

  get index(): number { return this.#index; }
  get sheet(): Sheet { return this.#document.sheets[this.#index]!; }
  get scale(): number { return PIXELS_PER_POINT; } // for a point of the window. The zoom is the window's own
  get isRtl(): boolean { return this.sheet.view?.rtl ?? false; }

  // What of the sheet is seen. Whoever asks before the next picture is told of what is to be on it.
  get window(): SheetWindow {
    const shown = this.#shown;
    return shown?.document === this.#document && shown.index === this.#index ? shown.window : this.#look(this.#scrolled());
  }

  update(document: Workbook, index: number): void {
    if (index !== this.#index) this.#isMoved = true;
    [this.#document, this.#index] = [document, index];
    this.later();
  }

  // Everything is drawn again: something has been calculated, or fonts have come.
  refresh(): void {
    this.#tiles.refresh();
    this.#shown = undefined;
    this.later();
  }

  // Where cells have their results from, and which of them are to be calculated first.
  calculates(cells: Calculation): void {
    this.environment = { ...this.environment, cells };
    cells.sight = () => this.window.panes.map(({ cells: area }) => ({ sheet: this.#index, ...area }));
    this.refresh();
  }

  // How large all columns with something in them could be for them to be seen, and all rows as well. Not larger than on paper: there are always more.
  get fits(): Fits {
    const { sheet, window: { geometry, headings, outline, zoom } } = this, { used } = sheet.grid;
    if (sheet.type === 'chartsheet') return { page: 1, width: 1 };
    const frames = placedDrawings(sheet, geometry).map(({ frame }) => frame), { columns, rows } = geometry;
    const right = Math.max(used ? columns.end(used.right) : 0, ...frames.map(({ x, width }) => x + width)), bottom = Math.max(used ? rows.end(used.bottom) : 0, ...frames.map(({ y, height }) => y + height));
    const width = Math.min(1, this.#size.width / PIXELS_PER_POINT / ((headings.width + outline.width) / zoom + right)), height = this.#size.height / PIXELS_PER_POINT / ((headings.height + outline.height) / zoom + bottom);
    return { page: Math.max(LEAST, Math.min(width, height)), width: Math.max(LEAST, width) };
  }
  get size(): { readonly width: number; readonly height: number } { return this.#size; }

  // What is under the pointer stays there. What is to `fit` is seen from its beginning.
  setZoom(zoom: number, at?: { readonly clientX: number; readonly clientY: number }, fit?: Fit): void {
    const { window, sheet } = this, { left, top } = this.seen.getBoundingClientRect(), main = window.panes.at(-1)!;
    const point = at ? [(at.clientX - left) / PIXELS_PER_POINT, (at.clientY - top) / PIXELS_PER_POINT] as const : undefined, pane = point ? paneAt(window, ...point) : undefined;
    this.zoom = zoom;
    if (point && pane === main) {
      const [x, y] = toSheet(main, window.zoom, ...point), { rows, columns } = window.geometry, { frozenRows = 0, frozenColumns = 0 } = sheet.view ?? {};
      this.#goTo((x - columns.start(frozenColumns)) * zoom - (point[0] - main.rect.x), (y - rows.start(frozenRows)) * zoom - (point[1] - main.rect.y));
    } else {
      const { x, y } = scrolledTo(window.geometry, sheet, this.#scrolled(window.zoom), zoom);
      this.#goTo(fit ? 0 : x, fit === 'page' ? 0 : y);
    }
    this.#shown = undefined;
    this.#show();
  }

  // In points of the window, from its corner.
  pointAt({ clientX, clientY }: { readonly clientX: number; readonly clientY: number }): readonly [x: number, y: number] {
    const { left, top } = this.seen.getBoundingClientRect();
    return [(clientX - left) / PIXELS_PER_POINT, (clientY - top) / PIXELS_PER_POINT];
  }

  // Where cells are in the window, in pixels: nowhere, if they are out of sight.
  boxOf(range: CellRange): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | undefined {
    const rect = visibleParts(this.window, range)[0]?.rect;
    return rect && { x: rect.x * PIXELS_PER_POINT, y: rect.y * PIXELS_PER_POINT, width: rect.width * PIXELS_PER_POINT, height: rect.height * PIXELS_PER_POINT };
  }
  // Where a point of the window is in the element that is scrolled, which is where things are that the browser is to know of.
  inAll(x: number, y: number): readonly [x: number, y: number] {
    const { scrollLeft, scrollTop } = this.scroller, across = this.isRtl ? this.all.offsetWidth - this.#size.width + scrollLeft : scrollLeft;
    return [across + x, scrollTop + y];
  }
  // The same for a cell, wherever it is.
  placeOf({ row, column }: Place): { readonly x: number; readonly y: number; readonly height: number } {
    const box = this.boxOf({ top: row, bottom: row, left: column, right: column });
    if (box) {
      const [x, y] = this.inAll(box.x, box.y);
      return { x, y, height: box.height };
    }
    const { geometry, cells, zoom } = this.window, at = cellRect(geometry, row, column), k = zoom * PIXELS_PER_POINT;
    return { x: cells.x * PIXELS_PER_POINT + at.x * k, y: cells.y * PIXELS_PER_POINT + at.y * k, height: at.height * k };
  }

  // How far the sheet is scrolled, and to where somebody else has scrolled it.
  get scroll(): Scroll { return this.#scrolled(); }
  set scroll(scroll: Scroll) {
    const { x, y } = scrolledTo(this.window.geometry, this.sheet, scroll, this.zoom);
    this.#goTo(x, y);
    this.#shown = undefined;
    this.later();
  }

  // Once for a frame, however much has happened.
  later(): void { this.#frame ||= requestAnimationFrame(() => { this.#show(); }); }

  #measure(): void { this.#size = { width: this.scroller.clientWidth, height: this.scroller.clientHeight }; }

  get #place(): Scrolled {
    const { id } = this.sheet, place: Scrolled = this.#places.get(id) ?? { track: new ScrollTrack(), x: 0, y: 0 };
    this.#places.set(id, place);
    return place;
  }
  #scroll(): void {
    const place = this.#place, x = Math.abs(this.scroller.scrollLeft) / PIXELS_PER_POINT, y = place.track.at(this.scroller.scrollTop / PIXELS_PER_POINT);
    if (this.#isMoved || (Math.abs(x - place.x) < NEAR && Math.abs(y - place.y) < NEAR)) return; // it was put there, as exactly as the browser does that
    [place.x, place.y] = [x, y];
    this.#shown = undefined;
    this.later();
  }
  // There may be more to scroll through now.
  #release(): void {
    if (!this.#isHeld) return;
    this.#isHeld = false;
    this.later();
  }
  // An element that is shorter than its sheet goes on being scrolled from where the sheet is.
  #settle(): void {
    const top = this.#place.track.settled() * PIXELS_PER_POINT;
    if (Math.abs(top - this.scroller.scrollTop) >= 1) this.scroller.scrollTop = top;
  }
  #goTo(x: number, y: number): void {
    const place = this.#place;
    [place.x, place.y] = [Math.max(0, x), Math.max(0, y)];
    this.#isMoved = true;
  }
  #scrolled(zoom = this.zoom): Scroll {
    const { x, y } = this.#place, { sheet } = this;
    return scrollAt(geometryOf(this.#document, sheet, this.environment.fonts), sheet, x, y, zoom);
  }
  #look(scroll: Scroll): SheetWindow {
    const { width, height } = this.#size;
    return windowOf(this.#document, this.#index, scroll, { width: Math.max(1, width) / PIXELS_PER_POINT, height: Math.max(1, height) / PIXELS_PER_POINT, zoom: this.zoom }, this.environment);
  }

  #show(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    if (!this.#size.height) return;
    const document = this.#document, index = this.#index, { sheet, environment, over } = this, place = this.#place, goal = over?.goal();
    const scroll = this.#scrolled();
    let window = this.#look(scroll);
    if (goal) {
      const next = scrollTo(window, scroll, sheet, goal.row, goal.column);
      if (next.row !== scroll.row || next.column !== scroll.column || next.dx !== scroll.dx || next.dy !== scroll.dy) {
        const { x, y } = scrolledTo(window.geometry, sheet, next, this.zoom);
        this.#goTo(x, y);
        window = this.#look(next);
        const { rows, columns } = extentOf(sheet, window), { extent } = place;
        if (extent && (extent.rows > FAR * rows || extent.columns > FAR * columns)) place.extent = undefined; // back from the last of a million rows
      }
    }
    this.#shown = { document, index, window };
    const extent = place.extent = extentOf(sheet, window, place.extent, this.#isHeld), { scroller } = this, { width, height } = this.#size;
    setStyle(this.all, { width: `${Math.max(width, extent.width * PIXELS_PER_POINT)}px`, height: `${Math.max(height, place.track.length(extent.height) * PIXELS_PER_POINT)}px` });
    setStyle(this.seen, { width: `${width}px`, height: `${height}px` });
    scroller.dir = this.isRtl ? 'rtl' : 'ltr';
    if (this.#isMoved) {
      scroller.scrollLeft = place.x * PIXELS_PER_POINT * (this.isRtl ? -1 : 1);
      scroller.scrollTop = place.track.to(place.y) * PIXELS_PER_POINT;
      this.#isMoved = false;
    }

    const isChart = sheet.type === 'chartsheet';
    if (scroller.inert !== isChart) {      // it is only to be looked at
      scroller.inert = isChart;
      if (!isChart) over?.focus();
    }
    if (isChart) {
      void this.#showChart();
      over?.painted(window);
      this.#load();
      return;
    }
    const look = over?.look() ?? {}, theme = scroller.closest('.to-office')?.getAttribute('data-theme') === 'dark' ? LOOKS.dark : LOOKS.light;
    const options = { tiles: this.#tiles, color: MARK, headings: theme, ...look };
    const page = paintWindow(document, index, window, environment, options), isTime = this.#arrival.isTimeFor(this.web); // which it knows from that
    if (isTime) this.#picture = showPage(this.canvas, page, { fonts: environment.fonts, media: document.media });
    over?.painted(window);
    if (isTime) this.#ahead(() => paintAhead(document, index, window, environment, options, () => performance.now() < this.#until));
    this.#load();
    clearTimeout(this.#speaking);
    this.#speaking = setTimeout(() => { void this.#speak(); }, QUIET);
  }

  // A sheet that is one chart and has no cells.
  async #showChart(): Promise<void> {
    const document = this.#document, index = this.#index, { sheet, environment } = this, { width, height } = this.#size, { chartWindowOf, paintChartSheet } = await import('../../sheets/layout/chart-sheet.ts');
    if (document !== this.#document || index !== this.#index) return;
    const size = { width: width / PIXELS_PER_POINT, height: height / PIXELS_PER_POINT }, window = chartWindowOf(sheet, size, environment), { rect: { x, y }, zoom } = window;
    this.#picture = showPage(this.canvas, { ...size, scene: [{ type: 'group', transform: [zoom, 0, 0, zoom, x, y], items: paintChartSheet(document, index, window, environment) }] }, { fonts: environment.fonts, media: document.media });
  }

  // What comes into sight next is painted while nothing else is to be done, so that scrolling never has to wait for it.
  #until = 0;
  #ahead(paint: () => boolean): void {
    if (!('requestIdleCallback' in globalThis)) return;
    cancelIdleCallback(this.#idle);
    const go = (deadline: IdleDeadline): void => {
      this.#until = performance.now() + Math.min(8, deadline.timeRemaining());
      if (paint()) this.#idle = requestIdleCallback(go);
    };
    this.#idle = requestIdleCallback(go);
  }

  // Fonts come after what was drawn with them, and so does what paints a chart that was put in.
  #load(): void {
    if (this.#isLoading) return;
    this.#isLoading = true;
    void (async () => {
      const painters: Painters = needsPainters(this.#document, this.environment) ? await loadPainters(this.#document) : {};
      await this.web.load();
      this.#isLoading = false;
      const now: SheetEnvironment = { ...this.environment, ...painters, fonts: this.web.fonts };
      if (now.fonts === this.environment.fonts && !Object.keys(painters).length) { this.#arrival.end(this.#picture); return; }
      this.environment = now;
      this.refresh();
      if (!this.#arrival.isOver) this.now(); // nobody sees it yet, so there may be no frames
    })().catch(() => {
      this.#isLoading = false;
      this.#arrival.end();
    });
  }

  // Elements for those who hear the sheet or feel it, made in a quiet moment.
  async #speak(): Promise<void> {
    const [{ accessSheet }, { AccessLayer: Layer }] = await Promise.all([import('../../sheets/layout/access/index.ts'), import('../../core/access/layer.ts')]), { window, environment } = this;
    if (!this.element.isConnected) return;
    if (!this.#access) this.seen.append((this.#access = new Layer({ fonts: environment.fonts })).element);
    const { selection } = this.over?.look() ?? {};
    this.#access.show(accessSheet(this.#document, this.#index, window, environment, { ...(selection && { selection }) }), PIXELS_PER_POINT);
  }

  stop(): void {
    this.#watch.disconnect();
    this.#themes.disconnect();
    cancelAnimationFrame(this.#frame);
    if ('cancelIdleCallback' in globalThis) cancelIdleCallback(this.#idle);
    clearTimeout(this.#speaking);
    this.#arrival.stop();
    this.#access?.close();
  }
}
