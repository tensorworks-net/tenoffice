// The show, over everything: what the engine says is seen at each moment, as large as the screen, with the keys, clicks and swipes that
// people know from such programs. `Speaker` is a second window for whoever speaks, with what comes next, the notes and the time.
//
// With others who watch it on machines of their own (`told`), whoever speaks has all of that in the page, for the screen is theirs. An
// `audience` has nothing but the slides, and goes along with what it is told.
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
import { besideShow, openSpeaker, type Speaker } from './speaker.ts';
import type { SlidesUi } from './ui.ts';

export const now = (): number => (performance.timeOrigin + performance.now()) / 1000;
const breath = (): Promise<void> => new Promise((done) => { setTimeout(done); }); // for keys and clicks to get through
const AWAKE = 2500, SWIPE = 40;            // milliseconds that the buttons stay, and pixels

export interface PresentOptions {
  readonly from?: string | undefined;      // the slide to begin with
  readonly told?: ((show: show.ToldShow | undefined) => void) | undefined; // others watch it: what they are to see, and at last that it is over
  readonly audience?: show.ToldShow;       // it is somebody else's, who has told this
  readonly ended?: () => void;
}
export function present(ui: SlidesUi, screen: HTMLElement, options: PresentOptions = {}): Show { return new Show(ui, screen, options); }

export class Show {
  deck: Presentation;                      // as it is now, for it may be changed while it is shown
  environment: SlideEnvironment;
  state: show.ShowState;
  readonly #ui: SlidesUi;
  readonly #options: PresentOptions;
  readonly #screen: HTMLElement;
  readonly #stage: HTMLElement;            // the part of it that the slide has
  readonly #canvas = h('canvas', {});
  readonly #hidden = h('canvas', {});
  readonly #ending = new AbortController();
  readonly #players: show.Players;
  #speaker: Speaker | undefined;
  #images: Images = new Map();
  #frame = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #resting: ReturnType<typeof setTimeout> | undefined;
  #isBegun = false;
  #isFresh = true;                         // the state, of which nothing has been painted yet
  #prepared: show.ShowState | undefined;   // for which what comes next is, or is about to be
  #typed = '';                             // a number and Enter lead to that slide

  constructor(ui: SlidesUi, screen: HTMLElement, options: PresentOptions) {
    const { from, told, audience } = options, { signal } = this.#ending;
    this.#ui = ui;
    this.#options = options;
    this.#screen = screen;
    this.deck = ui.document;
    this.#seenIn = ui.view.environment;
    this.environment = { ...this.#seenIn, prompts: false };
    this.#players = new show.Players({ onPicture: () => { this.#later(); } });
    this.state = audience ? { began: 0, clicks: [], started: 0, seed: 0, viewed: [] } : show.startShow(this.deck, now(), from === undefined ? {} : { at: from });
    if (told) {
      this.#speaker = besideShow(this, screen);
      this.#stage = this.#speaker.stage!;
    } else this.#stage = screen;
    const stage = this.#stage, sizes = new ResizeObserver(() => { this.#fit(); }), look = (): void => { this.#look(); };
    stage.prepend(this.#canvas);
    sizes.observe(stage);
    ui.painting.add(look);
    signal.addEventListener('abort', () => { sizes.disconnect(); ui.painting.delete(look); });
    this.#fit();
    if (audience) {
      if (ui.shell.root.contains(document.activeElement)) this.focus();
      this.follow(audience);
      return;
    }
    const button = (label: string, path: string, act: () => void): HTMLElement => {
      const one = h('button', { class: 'to-b', type: 'button', 'aria-label': label, title: label }, icon(path));
      onPress(one, (event) => { event.stopPropagation(); act(); });
      return one;
    };
    const full = button('Full screen', icons.full, () => { this.fill(); });
    if (!told) screen.append(h('div', { class: 'to-remote' }, button('Previous', icons.previous, () => { this.act(show.back(this.deck, this.state, now())); }), button('Next', icons.next, () => { this.act(show.next(this.deck, this.state, now())); }),
      ...(ui.options.speaker === false ? [] : [button('Speaker view', icons.notes, () => { this.speak(); })]), full, button('End the show', icons.exit, () => { this.stop(); })));
    screen.addEventListener('keydown', (event) => { if (this.press(event)) { event.preventDefault(); event.stopPropagation(); } }, { signal });
    stage.addEventListener('contextmenu', (event) => { event.preventDefault(); this.act(show.back(this.deck, this.state, now())); }, { signal });
    stage.addEventListener('wheel', (event) => { this.#wheel(event); }, { signal, passive: true });
    this.#touches(signal);
    // Escape takes the screen back before we hear of it. So does the window for the speaker, but then the show goes on.
    const offer = (): void => { full.hidden = document.fullscreenElement !== null || !screen.requestFullscreen; };
    if (!told) document.addEventListener('fullscreenchange', () => {
      offer();
      if (!document.fullscreenElement && !this.#speaker) this.stop();
    }, { signal });
    offer();
    this.focus();
    this.go(this.state);
  }

  focus(): void { this.#screen.focus(); }

  // ---- the state ----

  act(state: show.ShowState): void { if (state !== this.state) this.go(state); }

  go(state: show.ShowState): void {
    const { slide } = this.state, isFirst = !this.#isBegun;
    if (state.slide === undefined && !isFirst && !this.isAudience) { this.stop(); return; }
    this.#isBegun = true;
    this.#isFresh = state.slide !== slide || state.clicks.length !== this.state.clicks.length || isFirst;
    this.state = state;
    if (state.slide !== slide || isFirst) void this.load(show.paintShow(this.deck, state, state.began + 1e6, this.environment)).then(() => { this.#later(); });
    this.#players.follow(this.deck, show.playing(this.deck, state, now()));
    this.#speaker?.changed();
    this.#options.told?.(this.told);
    this.#later();
  }

  // ---- others, on machines of their own ----

  get isAudience(): boolean { return this.#options.audience !== undefined; }
  get told(): show.ToldShow { return { state: this.state, now: now() }; } // for somebody who has just come it has to be told anew

  // What somebody else does. It may be on a slide that is still on its way here.
  follow(told: show.ToldShow): void {
    const by = this.#ahead = Math.min(this.#ahead, now() - told.now), state = show.shifted(told.state, by); // the least is the nearest: it takes some time to come
    this.#wanted = state.slide !== undefined && !this.deck.slides.some(({ id }) => id === state.slide) ? told : undefined;
    if (!this.#wanted) this.go(state);
  }
  #ahead = Infinity;
  #wanted: show.ToldShow | undefined;

  // The slides as they are now: somebody may write on them while they are shown.
  #look(): void {
    const { deck: before, state: { slide } } = this, { document: deck, view: { environment } } = this.#ui, wanted = this.#wanted;
    if (deck === before && environment === this.#seenIn) return;
    const at = before.slides.findIndex(({ id }) => id === slide), isGone = at >= 0 && !deck.slides.some(({ id }) => id === slide);
    this.deck = deck;
    this.#seenIn = environment;
    this.environment = { ...environment, prompts: false };
    this.#prepared = undefined;
    if (deck.width !== before.width || deck.height !== before.height) this.#fit();
    if (isGone && !this.isAudience) {
      const next = deck.slides[Math.min(at, deck.slides.length - 1)];
      if (next) this.go(show.goTo(deck, this.state, { slide: next.id }, now()));
      else this.stop();
      return;
    }
    void this.load(show.paintShow(deck, this.state, this.state.began + 1e6, this.environment)).then(() => { this.#later(); });
    this.#speaker?.changed();
    this.#later();
    if (wanted) this.follow(wanted);
  }
  #seenIn: SlideEnvironment;

  #later(): void {
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#timer);
    this.#frame = requestAnimationFrame(() => { this.#paint(); });
  }

  // ---- painting ----

  #fit(): void {
    const { clientWidth, clientHeight } = this.#stage, { width, height } = this.deck, scale = Math.min(clientWidth / width, clientHeight / height), ratio = Math.min(devicePixelRatio, 3);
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
    const { deck } = this, at = now(), state = this.isAudience ? this.state : show.tick(deck, this.state, at); // what goes on by itself they are told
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
    const stage = this.#stage;
    let down: PointerEvent | undefined;
    stage.addEventListener('pointerdown', (event) => { down = event.button ? undefined : event; }, { signal });
    stage.addEventListener('pointerup', (event) => {
      const start = down, across = start ? event.clientX - start.clientX : 0;
      down = undefined;
      if (!start) return;
      if (start.pointerType === 'touch' && Math.abs(across) > SWIPE && Math.abs(across) > Math.abs(event.clientY - start.clientY)) this.act(across < 0 ? show.next(this.deck, this.state, now()) : show.back(this.deck, this.state, now()));
      else if (Math.hypot(across, event.clientY - start.clientY) < 12) this.click(event);
    }, { signal });
    stage.addEventListener('pointermove', (event) => {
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
    const isTyped = this.#screen.contains(document.activeElement);
    this.#screen.remove();
    this.#options.ended?.();
    if (index >= 0) this.#ui.go(index);
    if (!this.isAudience || isTyped) this.#ui.focus();
    this.#options.told?.(undefined);
  }
}
