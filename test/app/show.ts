// A slide show as an application would have it, with nothing but the package's public modules: the slide in one canvas, and
// for the speaker the present and the next one, the notes and a clock. Keys and clicks do what they do in PowerPoint.
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { imagesIn, loadImages, paintScene, type Images, type Scene } from '@tensorworks-net/tenoffice/core/paint';
import { plainText, read, type Presentation } from '@tensorworks-net/tenoffice/slides';
import { loadPainters } from '@tensorworks-net/tenoffice/slides/layout';
import * as show from '@tensorworks-net/tenoffice/slides/show';

const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!), now = (): number => performance.now() / 1000;
const element = <K extends keyof HTMLElementTagNameMap>(name: K, id: string): HTMLElementTagNameMap[K] => document.querySelector<HTMLElementTagNameMap[K]>(`#${id}`) ?? document.body.appendChild(Object.assign(document.createElement(name), { id }));

export class SlideShow {
  readonly #deck: Presentation;
  readonly #environment;
  readonly #players: show.Players;
  readonly #screen = element('canvas', 'slide');
  #images: Images = new Map();
  #frame = 0;
  #timer = 0;
  state: show.ShowState;
  onChange: (state: show.ShowState) => void = () => {};
  readonly frames: number[] = [];          // for the measurements: how long painting each took

  constructor(deck: Presentation, environment: { fonts: typeof fonts }, options: show.ShowOptions = {}) {
    this.#deck = deck;
    this.#environment = environment;
    this.#players = new show.Players();
    this.state = show.startShow(deck, now(), options);
    Object.assign(this.#screen, { width: 1920, height: Math.round(1920 * deck.height / deck.width) });
    this.#screen.onclick = (event) => this.click(...this.#place(event));
    this.#screen.onpointermove = (event) => {
      const spot = this.pointAt(...this.#place(event));
      this.#screen.style.cursor = spot ? 'pointer' : 'default';
      this.#screen.title = spot?.link?.tooltip ?? '';
      if (spot?.over) this.go(show.follow(deck, this.state, spot.over, now()));
    };
    document.onkeydown = ({ key }) => this.press(key);
  }

  static async open(file: Uint8Array): Promise<SlideShow> {
    const deck = await read(file), opened = new SlideShow(deck, { fonts, ...await loadPainters(deck) });
    await opened.#load();
    opened.go(show.startShow(deck, now()));
    return opened;
  }

  // The pictures of this slide and the next one are there before they are needed.
  async #load(): Promise<void> {
    const { slides } = this.#deck, at = slides.findIndex(({ id }) => id === this.state.slide);
    const scenes = [this.state, ...slides.slice(Math.max(0, at - 1), at + 2).map(({ id }) => show.startShow(this.#deck, 0, { at: id }))].flatMap((state) => [...show.paintShow(this.#deck, state, 1e6, this.#environment)]);
    this.#images = await loadImages(this.#deck.media, imagesIn(scenes), { fonts });
  }

  go(state: show.ShowState): void {
    const moved = state.slide !== this.state.slide;
    this.state = state;
    if (moved) void this.#load().then(() => this.#next());
    this.#players.follow(this.#deck, show.playing(this.#deck, state, now()));
    this.onChange(state);
    this.#next();
  }

  #next(): void {
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#timer);
    this.#frame = requestAnimationFrame(() => this.paint());
  }

  paint(): void {
    const start = performance.now(), after = show.tick(this.#deck, this.state, now());
    if (after !== this.state) return this.go(after);
    const rest = this.#players.isMoving ? 0 : show.restsFor(this.#deck, this.state, now());
    this.draw(this.#screen, show.paintShow(this.#deck, this.state, now(), this.#environment), !rest);
    this.frames.push(performance.now() - start);
    if (!rest) this.#next();
    else if (rest < Infinity) this.#timer = window.setTimeout(() => this.#next(), rest * 1000);
    else this.#players.follow(this.#deck, show.playing(this.#deck, this.state, now()));
  }

  draw(canvas: HTMLCanvasElement, scene: Scene, moving = false): void {
    const context = canvas.getContext('2d')!, zoom = canvas.width / this.#deck.width;
    context.reset();
    context.setTransform(zoom, 0, 0, zoom, 0, 0);
    paintScene(context, scene, { fonts, images: this.#players.with(this.#images), moving });
  }

  #place({ offsetX, offsetY }: MouseEvent): [number, number] {
    const zoom = this.#deck.width / this.#screen.clientWidth;
    return [offsetX * zoom, offsetY * zoom];
  }
  pointAt(x: number, y: number): show.ShowSpot | undefined { return show.pointAt(this.#deck, this.state, x, y, now(), this.#environment); }
  click(x: number, y: number): void {
    const spot = this.pointAt(x, y);
    if (spot?.link?.url) window.open(spot.link.url, '_blank', 'noopener');
    this.go(show.click(this.#deck, this.state, spot, now()));
  }

  #typed = '';                             // a number and Enter lead to that slide
  press(key: string): void {
    const deck = this.#deck, { state } = this, typed = this.#typed;
    this.#typed = /^\d$/.test(key) ? typed + key : '';
    if (key === 'Enter' && typed) { const slide = deck.slides[Number(typed) - 1]; return slide && this.go(show.goTo(deck, state, { slide: slide.id }, now())); }
    const keys: Record<string, () => show.ShowState> = {
      ArrowRight: () => show.next(deck, state, now()), ArrowLeft: () => show.back(deck, state, now()), Home: () => show.goTo(deck, state, 'first', now()), End: () => show.goTo(deck, state, 'last', now()),
      b: () => show.blank(state, 'black', now()), w: () => show.blank(state, 'white', now()), s: () => (state.paused === undefined ? show.pause(state, now()) : show.resume(state, now())),
    };
    Object.assign(keys, { ' ': keys['ArrowRight'], Enter: keys['ArrowRight'], PageDown: keys['ArrowRight'], PageUp: keys['ArrowLeft'], Backspace: keys['ArrowLeft'], '.': keys['b'], ',': keys['w'] });
    const act = keys[key];
    if (act) this.go(act());
  }

  get number(): number { return this.#deck.slides.findIndex(({ id }) => id === this.state.slide) + 1; } // from 1, 0 at the end. For the tests

  get heard(): string {                    // the same
    return show.playing(this.#deck, this.state, now()).map(({ kind, media, at, isPaused }) => `${kind} ${media} at ${at.toFixed(1)} ${isPaused ? 'stands' : 'goes on'}`).join(', ');
  }

  // What was to be seen so many seconds after the last click, for the tests.
  pictureAt(seconds: number): string {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: Math.round(640 * this.#deck.height / this.#deck.width) }), { state } = this;
    this.draw(canvas, show.paintShow(this.#deck, state, (state.clicks.at(-1)?.at ?? state.began) + seconds, this.#environment));
    return canvas.toDataURL('image/jpeg', 0.8);
  }

  // ---- for whoever speaks ----

  present(): void {
    const present = element('canvas', 'present'), next = element('canvas', 'next'), notes = element('pre', 'notes'), clock = element('output', 'clock'), deck = this.#deck;
    for (const canvas of [present, next]) Object.assign(canvas, { width: 640, height: Math.round(640 * deck.height / deck.width) });
    this.onChange = (state) => {
      const slide = show.currentSlide(deck, state), said = slide && show.notesOf(slide);
      this.draw(present, show.paintShow(deck, state, now() + 1e4, this.#environment));
      this.draw(next, show.paintNext(deck, state, this.#environment) ?? []);
      notes.textContent = said ? plainText(said) : '';
    };
    setInterval(() => {
      const seconds = Math.floor(now() - this.state.started);
      clock.value = `${this.number} of ${deck.slides.length}, ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }, 250);
    this.onChange(this.state);
  }
}

Object.assign(globalThis, { SlideShow });
