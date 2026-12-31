// The page that is worked on, on a desk without an end: it is moved about, not scrolled, and there may be shapes anywhere beside it. A
// page of Visio lies on the desk as paper, a board is all of it. It needs nothing of what it takes to change a drawing, so that is seen
// before the tools are there; `over` is what the editing puts on it.
import type { AccessLayer } from '../../core/access/layer.ts';
import type { WebFonts } from '../../core/fonts/web.ts';
import { sceneBounds } from '../../core/paint/bounds.ts';
import { translation, type Rect, type Scene } from '../../core/paint/scene.ts';
import { PIXELS_PER_POINT, showPage } from '../../core/paint/show.ts';
import { loadPainters, needsPainters, paintPage, sizeOf, type Caret, type VisioEnvironment } from '../../visio/layout/index.ts';
import type { VisioDocument, VisioPage } from '../../visio/model.ts';
import { Arrival } from '../kit/arrival.ts';
import { clamp, h, setAttribute, setStyle, svg } from '../kit/dom.ts';
import type { Fit, Fits } from '../kit/zoom.ts';

export interface Over {
  readonly shown: VisioDocument;           // while something is dragged, as it would be then
  readonly caret: Caret | undefined;
  marks(): Scene;                          // what is selected, and what shapes are taken by
  painted(): void;
}

export interface ViewOptions {
  readonly web: WebFonts;
  readonly environment: VisioEnvironment;
  readonly zoom?: number | undefined;      // absent: all of the page is seen
  readonly page?: number | undefined;      // that is seen first, from 1 on
  readonly top: () => number;              // pixels that the toolbars take, which lie over the desk
  readonly fitted: () => Fit | undefined;  // what of it is to be seen, whatever the size of the desk
  readonly resized: () => void;
  readonly strayed: () => void;            // somebody has moved it
}

type Point = readonly [x: number, y: number];
const NARROW = 600, MARGIN = 24;           // pixels
const QUIET = 300;                         // milliseconds until those who do not see it are told, too
const LEFT = 64;                           // pixels of all there is that are always seen, however far somebody goes
const CROWDED = 7;                         // pixels: lines of the grid that are nearer than that are left out

export class ChartView {
  readonly bench = h('div', { class: 'to-view to-bench', tabindex: '-1' });
  readonly paper = h('div', { class: 'to-paper', 'aria-hidden': 'true' });
  over: Over | undefined;
  environment: VisioEnvironment;
  readonly web: WebFonts;
  index: number;                           // of the page that is seen
  readonly #options: ViewOptions;
  readonly #lines = h('div', { class: 'to-grid', 'aria-hidden': 'true' });
  readonly #canvas = h('canvas', { 'aria-hidden': 'true' });
  readonly #above = h('canvas', { 'aria-hidden': 'true' });
  readonly #caretLine = svg('line', {});
  readonly #caret = svg('svg', { class: 'to-caret-line' }, this.#caretLine);
  readonly #said = h('div', { class: 'to-said' });
  readonly #watch: ResizeObserver;
  #document: VisioDocument;
  #zoom: number;
  #at: Point = [0, 0];                     // pixels from the corner of the desk to that of the page
  #room: Point = [0, 0];                   // the size of the desk that this is right for
  #isPlaced = false;                       // somebody has moved it, or it was put where it is to be
  #grid: number | undefined;               // points
  #scene: Scene = [];
  #painted: { readonly key: string; readonly scene: Scene; readonly fonts: unknown } | undefined;
  #marked: { readonly key: string; readonly marks: Scene } | undefined;
  #caretKey = '';
  #access: AccessLayer | undefined;
  #speaking: ReturnType<typeof setTimeout> | undefined;
  readonly #arrival = new Arrival(() => { this.#show(); return this.#picture; });
  #picture: Promise<void> | undefined;     // being painted
  #frame = 0;
  #isLoading = false;
  #isStopped = false;

  constructor(main: HTMLElement, document: VisioDocument, options: ViewOptions) {
    const { web, environment, zoom, page = 1 } = options;
    this.#options = options;
    this.#document = document;
    this.index = clamp(page - 1, 0, document.pages.length - 1);
    this.web = web;
    this.environment = environment;
    this.#zoom = zoom ?? 1;
    this.#caret.toggleAttribute('hidden', true);
    this.bench.append(this.paper, this.#lines, this.#canvas, h('div', { class: 'to-access-clip' }, this.#said), this.#above, this.#caret);
    main.classList.add('to-chart');
    main.prepend(this.bench);
    this.#watch = new ResizeObserver(() => { this.#resize(); });
    this.#watch.observe(this.bench);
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
  get isNarrow(): boolean { return this.bench.clientWidth < NARROW; }
  get page(): VisioPage | undefined { return this.#document.pages[this.index]; }
  get size(): { readonly width: number; readonly height: number } { return this.page ? sizeOf(this.#document, this.page) : { width: 1, height: 1 }; }
  get isBoard(): boolean { return this.page?.board !== undefined; }

  // Points between the lines that shapes are put on. Undefined: there are none.
  get grid(): number | undefined { return this.#grid; }
  set grid(grid: number | undefined) { this.#grid = grid; this.later(); }

  // ---- where things are ----

  // In points, from the corner of the page.
  readonly pointAt = ({ clientX, clientY }: { readonly clientX: number; readonly clientY: number }): [x: number, y: number] => {
    const { left, top } = this.bench.getBoundingClientRect(), { scale } = this, [x, y] = this.#at;
    return [(clientX - left - x) / scale, (clientY - top - y) / scale];
  };
  // And in pixels from that of the desk.
  placeOf([x, y]: Point): Point { return [this.#at[0] + x * this.scale, this.#at[1] + y * this.scale]; }
  // What is seen of it, below the toolbars.
  get seen(): Rect {
    const { scale, bench: { clientWidth, clientHeight } } = this, [x, y] = this.#at, top = this.#options.top();
    return { x: -x / scale, y: (top - y) / scale, width: clientWidth / scale, height: Math.max(1, clientHeight - top) / scale };
  }
  get middle(): Point { const { x, y, width, height } = this.seen; return [x + width / 2, y + height / 2]; }

  // What is to be seen when all is: the page, or what is drawn on a board.
  get #all(): Rect {
    const { width, height } = this.size;
    if (!this.isBoard) return { x: 0, y: 0, width, height };
    const drawn = this.page ? sceneBounds(this.#sceneOf(this.#document)) : { x: 0, y: 0, width: 0, height: 0 };
    return drawn.width > 0 && drawn.height > 0 ? drawn : { x: 0, y: 0, width: 0, height: 0 };
  }
  // What is drawn on it, wherever that is.
  get drawn(): Rect | undefined { const drawn = sceneBounds(this.#sceneOf(this.#document)); return drawn.width > 0 && drawn.height > 0 ? drawn : undefined; }
  // How large it could be for all of that, or all of its width. A board has no page to fill the window with, so what is on it does not get larger than it is.
  get fits(): Fits {
    const { width, height } = this.#all, { isBoard, bench: { clientWidth, clientHeight } } = this, down = clientHeight - this.#options.top() - (isBoard ? 2 : 1) * MARGIN - (isBoard ? 0 : 40), most = isBoard ? 1 : 10;
    const wide = (clientWidth - 2 * (this.isNarrow ? 12 : MARGIN)) / Math.max(1, width) / PIXELS_PER_POINT, high = Math.max(80, down) / Math.max(1, height) / PIXELS_PER_POINT;
    return { page: clamp(Math.min(wide, high), 0.05, most), width: clamp(wide, 0.05, most) };
  }

  // All of it in the middle; or as much as there is room for, from the top.
  #place(): void {
    const { x, y, width, height } = this.#all, { scale, bench: { clientWidth, clientHeight } } = this, top = this.#options.top(), wide = width * scale, high = height * scale, room = clientHeight - top;
    this.#at = [Math.round((clientWidth - wide) / 2 - x * scale), Math.round(top + Math.max(this.isBoard ? 0 : MARGIN / 2, (room - high) / 2 - (this.isBoard ? 0 : 14)) - y * scale)];
    this.#isPlaced = true;
  }
  // All of its width in the middle. Up and down it stays where it is, as long as there is something of it to be seen there.
  #across(): void {
    const [, y] = this.#at, { y: from, height } = this.#all;
    this.#place();
    const [x, top] = this.#at, last = this.bench.clientHeight - MARGIN / 2 - (from + height) * this.scale;
    if (last < top) this.#at = [x, clamp(y, last, top)];
  }
  // By what is in the middle, or under the pointer.
  #scaleAt([x, y]: Point, before: number): void {
    const [fromX, fromY] = this.#at, by = this.#zoom / before;
    this.#at = [x - (x - fromX) * by, y - (y - fromY) * by];
  }

  // ---- moving about ----

  // By so many pixels.
  pan(dx: number, dy: number): void {
    if (!dx && !dy) return;
    this.#at = this.#held([this.#at[0] + dx, this.#at[1] + dy]);
    this.#options.strayed();
    this.later();
  }
  // Nobody loses sight of what there is.
  #held([x, y]: Point): Point {
    const { scale, bench: { clientWidth, clientHeight } } = this, page = this.isBoard ? undefined : this.size, drawn = sceneBounds(this.#scene), isDrawn = drawn.width > 0 || drawn.height > 0;
    if (!page && !isDrawn) return [x, y];
    const left = Math.min(...(page ? [0] : []), ...(isDrawn ? [drawn.x] : [])), top = Math.min(...(page ? [0] : []), ...(isDrawn ? [drawn.y] : []));
    const right = Math.max(...(page ? [page.width] : []), ...(isDrawn ? [drawn.x + drawn.width] : [])), bottom = Math.max(...(page ? [page.height] : []), ...(isDrawn ? [drawn.y + drawn.height] : []));
    return [clamp(x, LEFT - right * scale, clientWidth - LEFT - left * scale), clamp(y, this.#options.top() + LEFT - bottom * scale, clientHeight - LEFT - top * scale)];
  }

  zoom(zoom: number, at?: { readonly clientX: number; readonly clientY: number }): void {
    const { bench } = this, { left, top } = bench.getBoundingClientRect(), before = this.#zoom, head = this.#options.top();
    const fitted = this.#options.fitted();
    this.#zoom = zoom;
    if (fitted === 'page') this.#place();
    else this.#scaleAt(at ? [at.clientX - left, at.clientY - top] : [bench.clientWidth / 2, (head + bench.clientHeight) / 2], before);
    if (fitted === 'width') this.#across();
    this.later();
  }

  // As little as it takes for a part of the page to be seen.
  reveal({ x, y, width, height }: Rect, room = MARGIN): void {
    const { scale, bench: { clientWidth, clientHeight } } = this, [left, top] = this.placeOf([x, y]), head = this.#options.top();
    const by = (from: number, to: number, least: number, most: number): number => (to - from > most - least || from < least ? least - from : to > most ? most - to : 0);
    this.pan(by(left, left + width * scale, room, clientWidth - room), by(top, top + height * scale, head + room, clientHeight - room));
  }
  // The zoom at which there is room for so much.
  zoomFor({ width, height }: { readonly width: number; readonly height: number }): number {
    const { clientWidth, clientHeight } = this.bench;
    return Math.min((clientWidth - 2 * MARGIN) / width, (clientHeight - this.#options.top() - 2 * MARGIN) / height) / PIXELS_PER_POINT;
  }
  // The whole of it, or something on it, in the middle.
  show(part?: Rect): void {
    if (!part) { this.#place(); this.later(); return; }
    const { scale, bench: { clientWidth, clientHeight } } = this, head = this.#options.top();
    this.#at = [clientWidth / 2 - (part.x + part.width / 2) * scale, (head + clientHeight) / 2 - (part.y + part.height / 2) * scale];
    this.later();
  }

  update(document: VisioDocument, index: number): void {
    const { width, height } = this.size, isOther = index !== this.index || document.pages[index]?.id !== this.page?.id;
    this.#document = document;
    this.index = index;
    const now = this.size;
    if (isOther) this.#isPlaced = false;
    if (isOther || (this.#options.fitted() && !this.isBoard && (now.width !== width || now.height !== height))) this.#resize();
    this.later();
  }

  // Once for a frame, however much has happened.
  later(): void { this.#frame ||= requestAnimationFrame(() => { this.#frame = 0; this.#show(); }); }

  // What is seen whole stays so when the toolbars take more room, or none: they lie over what is not.
  fitAgain(): void { if (this.#options.fitted() && this.#isPlaced) this.#resize(); }

  #resize(): void {
    const { clientWidth, clientHeight } = this.bench, [wide, high] = this.#room;
    if (!clientWidth || !clientHeight) return;
    const fitted = this.#options.fitted(), before = this.#zoom;
    if (fitted) this.#zoom = this.fits[fitted];
    if (fitted === 'page' || !this.#isPlaced) { this.#place(); this.#room = [clientWidth, clientHeight]; }
    else {                                 // what was in the middle stays there, by whole pixels: what is left is for the next time
      const across = Math.trunc((clientWidth - wide) / 2), down = Math.trunc((clientHeight - high) / 2);
      this.#at = [this.#at[0] + across, this.#at[1] + down];
      this.#room = [wide + 2 * across, high + 2 * down];
      if (fitted) { this.#scaleAt([clientWidth / 2, (this.#options.top() + clientHeight) / 2], before); this.#across(); }
    }
    this.#options.resized();
    this.#show();
  }

  // ---- what is seen ----

  #sceneOf(document: VisioDocument): Scene {
    const page = document.pages[this.index], scene = page ? paintPage(document, page, this.environment) : [];
    return isSame(this.#scene, scene) ? this.#scene : (this.#scene = scene);
  }

  #show(): void {
    if (this.#isStopped) return;
    const document = this.over?.shown ?? this.#document, page = document.pages[this.index], { scale, bench } = this, { clientWidth, clientHeight } = bench;
    if (!clientWidth || !clientHeight) return;
    const [x, y] = this.#at = [Math.round(this.#at[0]), Math.round(this.#at[1])], board = page?.board, { fonts } = this.environment, scene = this.#sceneOf(document), key = `${x} ${y} ${scale} ${clientWidth} ${clientHeight}`;
    setStyle(bench, { background: board && `#${board.color}` });
    this.paper.hidden = !page || board !== undefined;
    if (page && !board) {
      const { width, height } = sizeOf(document, page);
      setStyle(this.paper, { transform: `translate(${x}px, ${y}px)`, width: `${width * scale}px`, height: `${height * scale}px` });
    }
    this.#showGrid();
    if (this.#arrival.isTimeFor(this.web) && (this.#painted?.key !== key || this.#painted.fonts !== fonts || this.#painted.scene !== scene)) {
      this.#painted = { key, scene, fonts };
      this.#picture = showPage(this.#canvas, { width: clientWidth / scale, height: clientHeight / scale, scene: moved(scene, x / scale, y / scale) }, { media: document.media, fonts, scale, paper: '' });
    }
    this.#mark(document, key);
    this.#placeCaret();
    // Keep the existing accessibility tree aligned while a zoom is still
    // in progress. Only changes to its contents wait for a quiet moment.
    setStyle(this.#said, { transform: `translate(${x}px, ${y}px) scale(${scale})` });
    this.over?.painted();
    this.#load(document);
    clearTimeout(this.#speaking);
    this.#speaking = setTimeout(() => { void this.#speak(); }, QUIET);
  }

  // As pictures of the browser, which costs nothing while the page is moved.
  #showGrid(): void {
    const grid = this.#grid, { scale } = this, [x, y] = this.#at, { width, height } = this.size, isBoard = this.isBoard;
    this.#lines.hidden = grid === undefined || !this.page;
    if (grid === undefined) return;
    let step = grid * scale;
    while (step < CROWDED) step *= 5;
    setStyle(this.#lines, isBoard
      ? { '--step': `${step}px`, 'background-position': `${x}px ${y}px`, transform: undefined, width: '100%', height: '100%' }
      : { '--step': `${step}px`, 'background-position': undefined, transform: `translate(${x}px, ${y}px)`, width: `${width * scale}px`, height: `${height * scale}px` });
  }

  // What is over the page has a canvas of its own, so the page is not painted again when something is only selected.
  #mark({ media }: VisioDocument, key: string): void {
    const marks = this.over?.marks() ?? [], before = this.#marked, { scale, bench: { clientWidth, clientHeight } } = this, [x, y] = this.#at;
    if (before?.key === key && isSame(before.marks, marks)) return;
    this.#marked = { marks, key };
    this.#above.hidden = !marks.length;
    if (marks.length) void showPage(this.#above, { width: clientWidth / scale, height: clientHeight / scale, scene: moved(marks, x / scale, y / scale) }, { media, fonts: this.environment.fonts, scale, paper: '' });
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

  // Fonts come after what was laid out with them, and so does what paints outlines and fills that few drawings have.
  #load(document: VisioDocument): void {
    if (this.#isLoading) return;
    this.#isLoading = true;
    void (async () => {
      const painters = needsPainters(document, this.environment) ? await loadPainters(document) : {};
      await this.web.load();
      this.#isLoading = false;
      const now = { ...painters, fonts: this.web.fonts };
      if (this.#isStopped || Object.entries(now).every(([name, value]) => this.environment[name as keyof VisioEnvironment] === value)) { this.#arrival.end(this.#picture); return; }
      this.environment = { ...this.environment, ...now };
      if (this.#options.fitted() && this.isBoard) this.#resize(); // letters of other widths, shapes of another size
      else this.#show();
    })().catch(() => {
      this.#isLoading = false;
      this.#arrival.end();
    });
  }

  // Elements for those who hear the page or feel it, made in a quiet moment.
  async #speak(): Promise<void> {
    const [{ accessPage }, { AccessLayer: Layer }] = await Promise.all([import('../../visio/layout/access.ts'), import('../../core/access/layer.ts')]), { page } = this;
    if (this.#isStopped) return;
    if (!this.#access) this.#said.append((this.#access = new Layer({ fonts: this.environment.fonts })).element);
    this.#access.show(page && accessPage(this.#document, page, this.environment));
  }

  stop(): void {
    this.#isStopped = true;
    this.#watch.disconnect();
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#speaking);
    this.#arrival.stop();
    this.#access?.close();
  }
}

const isSame = (a: Scene, b: Scene): boolean => a === b || (a.length === b.length && a.every((item, i) => item === b[i]));
const moved = (items: Scene, x: number, y: number): Scene => (items.length ? [{ type: 'group', transform: translation(x, y), items }] : []);
