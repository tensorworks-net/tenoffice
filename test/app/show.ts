// A slide show as an application would have it, with nothing but the package's public modules. The window for the audience
// and the one for the speaker, who sees the next picture, the notes and the time as well, are the same: each paints the
// show's state, and tells it to the others when it has changed it. Keys and clicks do what they do in PowerPoint.
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { imagesIn, loadImages, paintScene, type Images, type Scene } from '@tensorworks-net/tenoffice/core/paint';
import { plainText, read, type Presentation } from '@tensorworks-net/tenoffice/slides';
import { loadPainters, type SlideEnvironment } from '@tensorworks-net/tenoffice/slides/layout';
import * as show from '@tensorworks-net/tenoffice/slides/show';

const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!);
const now = (): number => (performance.timeOrigin + performance.now()) / 1000; // the same in all windows
const element = <K extends keyof HTMLElementTagNameMap>(name: K, id: string): HTMLElementTagNameMap[K] => document.querySelector<HTMLElementTagNameMap[K]>(`#${id}`) ?? document.body.appendChild(Object.assign(document.createElement(name), { id }));
const breath = (): Promise<void> => new Promise((done) => { setTimeout(done); }); // for keys and clicks to get through

export class SlideShow {
  readonly #deck: Presentation;
  readonly #environment: SlideEnvironment;
  readonly #others: BroadcastChannel;
  readonly #players: show.Players;
  readonly #screen = element('canvas', 'slide');
  readonly #hidden = document.createElement('canvas');
  #images: Images = new Map();
  #frame = 0;
  #timer = 0;
  #isFresh = true;                         // the state, of which nothing has been painted yet
  #prepared: show.ShowState | undefined;   // for which what comes next is, or is about to be
  state: show.ShowState;
  readonly painted: { readonly at: number; readonly took: number; readonly isMoving: boolean }[] = []; // for the measurements

  private constructor(deck: Presentation, environment: SlideEnvironment, isSpeaker: boolean) {
    this.#deck = deck;
    this.#environment = environment;
    this.#players = new show.Players({ isMuted: isSpeaker, onPicture: () => this.#next() });
    this.state = show.startShow(deck, now());
    for (const canvas of [this.#screen, this.#hidden]) Object.assign(canvas, { width: 1920, height: Math.round(1920 * deck.height / deck.width) });
    this.#screen.onclick = (event) => this.click(...this.#place(event));
    this.#screen.onpointermove = (event) => this.#over(event);
    this.#screen.onpointerleave = () => { if (this.state.pointer) this.act(show.point(this.state)); };
    document.onkeydown = ({ key }) => this.press(key);
    this.#others = new BroadcastChannel('show');
    this.#others.onmessage = ({ data }: MessageEvent<show.ShowState | null>) => (data ? this.go(data) : this.#others.postMessage(this.state)); // null: somebody has come and wants to know
  }

  static async open(file: Uint8Array, { isSpeaker = false } = {}): Promise<SlideShow> {
    const deck = await read(file), opened = new SlideShow(deck, { fonts, ...await loadPainters(deck) }, isSpeaker);
    if (isSpeaker) opened.#speak();
    opened.go(show.startShow(deck, now()));
    opened.#others.postMessage(null);
    return opened;
  }

  // ---- the state ----

  // What somebody does here, the others are told. What comes by itself they find out themselves.
  act(state: show.ShowState): void {
    if (state === this.state) return;
    this.#others.postMessage(state);
    this.go(state);
  }

  go(state: show.ShowState): void {
    const { slide } = this.state;
    this.#isFresh = state.slide !== slide || state.clicks.length !== this.state.clicks.length;
    this.state = state;
    if (state.slide !== slide || !this.painted.length) void this.#load(show.paintShow(this.#deck, state, state.began + 1e6, this.#environment)).then(() => this.#next());
    this.#players.follow(this.#deck, show.playing(this.#deck, state, now()));
    this.#next();
  }

  #next(): void {
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#timer);
    this.#frame = requestAnimationFrame(() => this.paint());
  }

  // ---- painting ----

  async #load(scene: Scene): Promise<void> {
    this.#images = new Map([...this.#images, ...await loadImages(this.#deck.media, imagesIn(scene), { fonts })]);
  }

  paint(): void {
    const deck = this.#deck, start = performance.now(), at = now(), state = show.tick(deck, this.state, at);
    if (state !== this.state) return this.go(state);
    const rest = this.#players.isMoving ? 0 : show.restsFor(deck, state, at);
    this.draw(this.#screen, show.paintShow(deck, state, at, this.#environment), !rest || state.pointer !== undefined);
    this.painted.push({ at: performance.now(), took: performance.now() - start, isMoving: !rest });
    // What has just begun does not lose the time that its first picture took.
    if (this.#isFresh && state.paused === undefined) this.state = show.resume(show.pause(state, at), now());
    this.#isFresh = false;
    if (!rest) this.#next();
    else if (rest < Infinity) this.#timer = window.setTimeout(() => this.#next(), rest * 1000);
    else this.#players.follow(deck, show.playing(deck, this.state, now()));
    if (this.#prepared !== this.state && show.isSettled(deck, this.state, at)) void this.#prepare(this.#prepared = this.state);
  }

  // What comes with the next click is painted where nobody sees it, piece by piece, for as long as nothing happens.
  async #prepare(state: show.ShowState): Promise<void> {
    await breath();
    this.onRest(state);
    for (const scene of show.rehearse(this.#deck, state, this.#environment)) {
      await this.#load(scene);
      await breath();
      if (state !== this.state) return;
      this.draw(this.#hidden, scene, true);
    }
  }

  draw(canvas: HTMLCanvasElement, scene: Scene, moving = false): void {
    const context = canvas.getContext('2d')!, zoom = canvas.width / this.#deck.width;
    context.reset();
    context.setTransform(zoom, 0, 0, zoom, 0, 0);
    paintScene(context, scene, { fonts, images: this.#players.with(this.#images), moving });
  }

  // ---- keys and clicks ----

  #place({ offsetX, offsetY }: MouseEvent): [number, number] {
    const zoom = this.#deck.width / this.#screen.clientWidth;
    return [offsetX * zoom, offsetY * zoom];
  }
  pointAt(x: number, y: number): show.ShowSpot | undefined { return show.pointAt(this.#deck, this.state, x, y, now(), this.#environment); }
  click(x: number, y: number): void {
    const spot = this.pointAt(x, y);
    if (spot?.link?.url) window.open(spot.link.url, '_blank', 'noopener');
    this.act(show.click(this.#deck, this.state, spot, now()));
  }
  // With Ctrl held down the mouse is a pointer that everybody sees.
  #over(event: PointerEvent): void {
    const [x, y] = this.#place(event), spot = this.pointAt(x, y);
    Object.assign(this.#screen.style, { cursor: spot ? 'pointer' : 'default' });
    this.#screen.title = spot?.link?.tooltip ?? '';
    if (event.ctrlKey || this.state.pointer) this.act(show.point(this.state, event.ctrlKey ? { x, y } : undefined));
    if (spot?.over) this.act(show.follow(this.#deck, this.state, spot.over, now()));
  }

  #typed = '';                             // a number and Enter lead to that slide
  press(key: string): void {
    const deck = this.#deck, { state } = this, typed = this.#typed;
    this.#typed = /^\d$/.test(key) ? typed + key : '';
    if (key === 'Enter' && typed) { const slide = deck.slides[Number(typed) - 1]; return slide && this.act(show.goTo(deck, state, { slide: slide.id }, now())); }
    const keys: Record<string, () => show.ShowState> = {
      ArrowRight: () => show.next(deck, state, now()), ArrowLeft: () => show.back(deck, state, now()), Home: () => show.goTo(deck, state, 'first', now()), End: () => show.goTo(deck, state, 'last', now()),
      b: () => show.blank(state, 'black', now()), w: () => show.blank(state, 'white', now()), s: () => (state.paused === undefined ? show.pause(state, now()) : show.resume(state, now())),
    };
    Object.assign(keys, { ' ': keys['ArrowRight'], Enter: keys['ArrowRight'], PageDown: keys['ArrowRight'], PageUp: keys['ArrowLeft'], Backspace: keys['ArrowLeft'], '.': keys['b'], ',': keys['w'] });
    const act = keys[key];
    if (act) this.act(act());
  }

  // ---- for whoever speaks ----

  onRest: (state: show.ShowState) => void = () => {};
  #speak(): void {
    const next = element('canvas', 'next'), notes = element('pre', 'notes'), clock = element('output', 'clock'), deck = this.#deck;
    Object.assign(next, { width: 640, height: Math.round(640 * deck.height / deck.width) });
    this.onRest = (state) => {
      const scene = show.paintNext(deck, state, this.#environment) ?? [];
      void this.#load(scene).then(() => { if (state === this.state) this.draw(next, scene); });
    };
    setInterval(() => {
      const { slide, slides, step, steps, seconds } = show.progressOf(deck, this.state, now()), said = show.currentSlide(deck, this.state), text = said && show.notesOf(said);
      clock.value = `${slide} of ${slides}${steps ? `, step ${step} of ${steps}` : ''}, ${Math.floor(seconds / 60)}:${String(Math.floor(seconds) % 60).padStart(2, '0')}`;
      notes.textContent = text ? plainText(text) : '';
    }, 100);
  }

  // ---- for the tests ----

  get number(): number { return show.progressOf(this.#deck, this.state, now()).slide; }
  get heard(): string {
    return show.playing(this.#deck, this.state, now()).map(({ kind, media, at, isPaused }) => `${kind} ${media} at ${at.toFixed(1)} ${isPaused ? 'stands' : 'goes on'}`).join(', ');
  }
  // What was to be seen so many seconds after the last click.
  pictureAt(seconds: number): string {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: Math.round(640 * this.#deck.height / this.#deck.width) }), { state } = this;
    this.draw(canvas, show.paintShow(this.#deck, state, (state.clicks.at(-1)?.at ?? state.began) + seconds, this.#environment));
    return canvas.toDataURL('image/jpeg', 0.8);
  }
}

Object.assign(globalThis, { SlideShow });
