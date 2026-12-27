// The show, over everything: what the engine says is seen at each moment, as large as the screen, with the keys, clicks and swipes that
// people know from such programs. `Speaker` is a second window for whoever speaks, with what comes next, the notes and the time.
import { paintScene } from '../../core/paint/canvas.ts';
import { imagesIn, loadImages, type Images } from '../../core/paint/images.ts';
import type { Scene } from '../../core/paint/scene.ts';
import { plainText } from '../../core/text/text.ts';
import type { SlideEnvironment } from '../../slides/layout/environment.ts';
import type { Presentation } from '../../slides/model.ts';
import { notesOf } from '../../slides/resolve/index.ts';
import * as show from '../../slides/show/index.ts';
import { h, icon, onPress, setStyle } from '../kit/dom.ts';
import * as icons from '../kit/icons/slide.ts';
import { openUrl } from '../text/links.ts';
import { openSpeaker, type Speaker } from './speaker.ts';
import type { SlidesUi } from './ui.ts';

export const now = (): number => (performance.timeOrigin + performance.now()) / 1000;
const breath = (): Promise<void> => new Promise((done) => { setTimeout(done); }); // for keys and clicks to get through
const AWAKE = 2500, SWIPE = 40;            // milliseconds that the buttons stay, and pixels

export function present(ui: SlidesUi, screen: HTMLElement, from?: string): Show { return new Show(ui, screen, from); }

export class Show {
  readonly deck: Presentation;
  readonly environment: SlideEnvironment;
  state: show.ShowState;
  readonly #ui: SlidesUi;
  readonly #screen: HTMLElement;
  readonly #canvas = h('canvas', {});
  readonly #hidden = h('canvas', {});
  readonly #ending = new AbortController();
  readonly #players: show.Players;
  readonly #full: HTMLElement;
  #speaker: Speaker | undefined;
  #images: Images = new Map();
  #frame = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #resting: ReturnType<typeof setTimeout> | undefined;
  #isFresh = true;                         // the state, of which nothing has been painted yet
  #prepared: show.ShowState | undefined;   // for which what comes next is, or is about to be
  #typed = '';                             // a number and Enter lead to that slide

  constructor(ui: SlidesUi, screen: HTMLElement, from?: string) {
    this.#ui = ui;
    this.#screen = screen;
    this.deck = ui.document;
    this.environment = { ...ui.view.environment, prompts: false };
    this.#players = new show.Players({ onPicture: () => { this.#later(); } });
    this.state = show.startShow(this.deck, now(), from === undefined ? {} : { at: from });
    const button = (label: string, path: string, act: () => void): HTMLElement => {
      const one = h('button', { class: 'to-b', type: 'button', 'aria-label': label, title: label }, icon(path));
      onPress(one, (event) => { event.stopPropagation(); act(); });
      return one;
    };
    this.#full = button('Full screen', icons.full, () => { this.fill(); });
    const buttons = h('div', { class: 'to-remote' }, button('Previous', icons.previous, () => { this.act(show.back(this.deck, this.state, now())); }), button('Next', icons.next, () => { this.act(show.next(this.deck, this.state, now())); }),
      ...(ui.options.speaker === false ? [] : [button('Speaker view', icons.notes, () => { this.speak(); })]), this.#full, button('End the show', icons.exit, () => { this.stop(); }));
    screen.append(this.#canvas, buttons);
    const { signal } = this.#ending, sizes = new ResizeObserver(() => { this.#fit(); });
    sizes.observe(screen);
    signal.addEventListener('abort', () => { sizes.disconnect(); });
    screen.addEventListener('keydown', (event) => { if (this.press(event)) { event.preventDefault(); event.stopPropagation(); } }, { signal });
    screen.addEventListener('contextmenu', (event) => { event.preventDefault(); this.act(show.back(this.deck, this.state, now())); }, { signal });
    screen.addEventListener('wheel', (event) => { this.#wheel(event); }, { signal, passive: true });
    this.#touches(signal);
    // Escape takes the screen back before we hear of it. So does the window for the speaker, but then the show goes on.
    document.addEventListener('fullscreenchange', () => {
      this.#full.hidden = document.fullscreenElement !== null || !screen.requestFullscreen;
      if (!document.fullscreenElement && !this.#speaker) this.stop();
    }, { signal });
    this.#full.hidden = document.fullscreenElement !== null || !screen.requestFullscreen;
    this.#fit();
    screen.focus();
    this.go(this.state);
  }

  // ---- the state ----

  act(state: show.ShowState): void { if (state !== this.state) this.go(state); }

  go(state: show.ShowState): void {
    const { slide } = this.state, isFirst = this.#prepared === undefined && this.#isFresh;
    if (state.slide === undefined && !isFirst) { this.stop(); return; }
    this.#isFresh = state.slide !== slide || state.clicks.length !== this.state.clicks.length || isFirst;
    this.state = state;
    if (state.slide !== slide || isFirst) void this.load(show.paintShow(this.deck, state, state.began + 1e6, this.environment)).then(() => { this.#later(); });
    this.#players.follow(this.deck, show.playing(this.deck, state, now()));
    this.#speaker?.changed();
    this.#later();
  }

  #later(): void {
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#timer);
    this.#frame = requestAnimationFrame(() => { this.#paint(); });
  }

  // ---- painting ----

  #fit(): void {
    const { clientWidth, clientHeight } = this.#screen, { width, height } = this.deck, scale = Math.min(clientWidth / width, clientHeight / height), ratio = Math.min(devicePixelRatio, 3);
    for (const canvas of [this.#canvas, this.#hidden]) {
      canvas.width = Math.max(1, Math.round(width * scale * ratio));
      canvas.height = Math.max(1, Math.round(height * scale * ratio));
      setStyle(canvas, { width: `${width * scale}px`, height: `${height * scale}px` });
    }
    this.#later();
  }

  async load(scene: Scene): Promise<void> {
    this.#images = new Map([...this.#images, ...await loadImages(this.deck.media, imagesIn(scene), { fonts: this.environment.fonts })]);
  }

  #paint(): void {
    const { deck } = this, at = now(), state = show.tick(deck, this.state, at);
    if (this.#ending.signal.aborted) return;
    if (state !== this.state) { this.go(state); return; }
    const rest = this.#players.isMoving ? 0 : show.restsFor(deck, state, at);
    this.draw(this.#canvas, show.paintShow(deck, state, at, this.environment), !rest || state.pointer !== undefined);
    // What has just begun does not lose the time that its first picture took.
    if (this.#isFresh && state.paused === undefined) this.state = show.resume(show.pause(state, at), now());
    this.#isFresh = false;
    if (!rest) this.#later();
    else if (rest < Infinity) this.#timer = setTimeout(() => { this.#later(); }, Math.min(rest * 1000, 2 ** 31 - 1));
    else this.#players.follow(deck, show.playing(deck, this.state, now()));
    if (this.#prepared !== this.state && show.isSettled(deck, this.state, at)) void this.#prepare(this.#prepared = this.state);
  }

  // What comes with the next click is painted where nobody sees it, piece by piece, for as long as nothing happens.
  async #prepare(state: show.ShowState): Promise<void> {
    await breath();
    for (const scene of show.rehearse(this.deck, state, this.environment)) {
      await this.load(scene);
      await breath();
      if (state !== this.state) return;
      this.draw(this.#hidden, scene, true);
    }
  }

  draw(canvas: HTMLCanvasElement, scene: Scene, moving = false): void {
    const context = canvas.getContext('2d')!, zoom = canvas.width / this.deck.width;
    context.reset();
    context.setTransform(zoom, 0, 0, zoom, 0, 0);
    paintScene(context, scene, { fonts: this.environment.fonts, images: this.#players.with(this.#images), moving });
  }

  // ---- keys, clicks and fingers ----

  press({ key, ctrlKey, metaKey, altKey }: KeyboardEvent): boolean {
    const { deck, state } = this, typed = this.#typed, onward = (): show.ShowState => show.next(deck, state, now()), backward = (): show.ShowState => show.back(deck, state, now());
    if (ctrlKey || metaKey || altKey) return false;
    this.#typed = /^\d$/.test(key) ? typed + key : '';
    if (key === 'Escape') { this.stop(); return true; }
    if (key === 'Enter' && typed) {
      const slide = deck.slides[Number(typed) - 1];
      if (slide) this.act(show.goTo(deck, state, { slide: slide.id }, now()));
      return true;
    }
    switch (key.length === 1 ? key.toLowerCase() : key) {
      case 'ArrowRight': case 'ArrowDown': case 'PageDown': case ' ': case 'Enter': case 'n': this.act(onward()); return true;
      case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'Backspace': case 'p': this.act(backward()); return true;
      case 'Home': this.act(show.goTo(deck, state, 'first', now())); return true;
      case 'End': this.act(show.goTo(deck, state, 'last', now())); return true;
      case 'b': case '.': this.act(show.blank(state, 'black', now())); return true;
      case 'w': case ',': this.act(show.blank(state, 'white', now())); return true;
      case 'f': this.fill(); return true;
      case 's': this.act(state.paused === undefined ? show.pause(state, now()) : show.resume(state, now())); return true;
      default: return /^\d$/.test(key);
    }
  }

  #place({ clientX, clientY }: MouseEvent): readonly [number, number] {
    const { left, top, width } = this.#canvas.getBoundingClientRect(), scale = this.deck.width / width;
    return [(clientX - left) * scale, (clientY - top) * scale];
  }

  click(event: MouseEvent): void {
    const spot = show.pointAt(this.deck, this.state, ...this.#place(event), now(), this.environment);
    openUrl(spot?.link?.url, this.#ui.options);
    this.act(show.click(this.deck, this.state, spot, now()));
  }

  #touches(signal: AbortSignal): void {
    const screen = this.#screen;
    let down: PointerEvent | undefined;
    screen.addEventListener('pointerdown', (event) => { down = event.button ? undefined : event; }, { signal });
    screen.addEventListener('pointerup', (event) => {
      const start = down, across = start ? event.clientX - start.clientX : 0;
      down = undefined;
      if (!start) return;
      if (start.pointerType === 'touch' && Math.abs(across) > SWIPE && Math.abs(across) > Math.abs(event.clientY - start.clientY)) this.act(across < 0 ? show.next(this.deck, this.state, now()) : show.back(this.deck, this.state, now()));
      else if (Math.hypot(across, event.clientY - start.clientY) < 12) this.click(event);
    }, { signal });
    screen.addEventListener('pointermove', (event) => {
      this.#wake();
      if (event.pointerType === 'touch') return;
      const [x, y] = this.#place(event), spot = show.pointAt(this.deck, this.state, x, y, now(), this.environment);
      setStyle(this.#canvas, { cursor: spot?.link ? 'pointer' : event.ctrlKey ? 'none' : undefined });
      // With Ctrl held down the mouse is a pointer that everybody sees.
      if (event.ctrlKey || this.state.pointer) this.act(show.point(this.state, event.ctrlKey ? { x, y } : undefined));
      if (spot?.over) this.act(show.follow(this.deck, this.state, spot.over, now()));
    }, { signal });
    this.#wake();
  }
  #wake(): void {
    clearTimeout(this.#resting);
    this.#screen.dataset['awake'] = '';
    this.#resting = setTimeout(() => { delete this.#screen.dataset['awake']; }, AWAKE);
  }

  #wheeled = 0;
  #wheel({ deltaY, timeStamp, ctrlKey }: WheelEvent): void {
    if (ctrlKey || Math.abs(deltaY) < 8 || timeStamp - this.#wheeled < 220) return;
    this.#wheeled = timeStamp;
    this.act(deltaY > 0 ? show.next(this.deck, this.state, now()) : show.back(this.deck, this.state, now()));
  }

  fill(): void { if (!document.fullscreenElement) void this.#screen.requestFullscreen?.().catch(() => {}); }

  // ---- for whoever speaks ----

  speak(): void { this.#speaker ??= openSpeaker(this, () => { this.#speaker = undefined; }); }
  get notes(): string { const slide = show.currentSlide(this.deck, this.state), text = slide && notesOf(slide); return text ? plainText(text) : ''; }

  stop(): void {
    if (this.#ending.signal.aborted) return;
    const at = this.state.slide ?? this.state.viewed.at(-1), index = this.deck.slides.findIndex(({ id }) => id === at);
    this.#ending.abort();
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#timer);
    clearTimeout(this.#resting);
    this.#players.stop();
    this.#speaker?.close();
    if (document.fullscreenElement === this.#screen) void document.exitFullscreen().catch(() => {});
    this.#screen.remove();
    if (index >= 0) this.#ui.go(index);
    this.#ui.focus();
  }
}
