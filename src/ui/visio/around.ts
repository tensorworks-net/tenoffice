// Moving about on the desk: with the hand, the space bar or the middle button, the wheel, and one finger or two. A finger that takes
// something along is the business of the input, which is asked first; all others move the page, and it goes on a little when it is let go of.
import { clamp } from '../kit/dom.ts';
import type { ChartView } from './view.ts';

export interface AroundOptions {
  readonly isHand: () => boolean;          // the button moves the page, whatever is under it
  readonly isWriting: () => boolean;       // the space bar is a space then
  readonly clicked: (event: MouseEvent) => void; // with the hand, without moving it
  readonly changed: () => void;            // another cursor is to be seen
}

const STILL = 4;                           // pixels: what was meant as a click
const SLOWING = 0.94, LEAST = 0.03;        // of its speed in 16 ms, and pixels for a millisecond below which it stands

export class Around {
  isSpace = false;
  isMoving = false;
  readonly #view: ChartView;
  readonly #options: AroundOptions;
  #glide = 0;

  constructor(view: ChartView, options: AroundOptions) { this.#view = view; this.#options = options; }

  // `room` is around the desk: what is pressed is seen here before anything on the desk is told of it.
  listen(room: HTMLElement, signal: AbortSignal): void {
    const { bench } = this.#view, capture = { capture: true, signal } as const, isOn = (event: Event): boolean => bench.contains(event.target as Node);
    room.addEventListener('mousedown', (event) => {
      this.halt();
      if (!isOn(event) || !(event.button === 1 || (event.button === 0 && (this.isSpace || this.#options.isHand())))) return;
      event.preventDefault();
      event.stopPropagation();
      this.#drag(event);
    }, capture);
    room.addEventListener('wheel', (event) => {
      if (!isOn(event) || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      this.halt();
      const by = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bench.clientHeight : 1, { deltaX, deltaY, shiftKey } = event;
      this.#view.pan(-(shiftKey && !deltaX ? deltaY : deltaX) * by, -(shiftKey && !deltaX ? 0 : deltaY) * by);
    }, { passive: false, signal });
    const page = room.ownerDocument;
    page.addEventListener('keydown', (event) => {
      if (event.key !== ' ' || event.ctrlKey || event.metaKey || event.altKey || this.#options.isWriting() || !isHere(room, page) || isField(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!this.isSpace) { this.isSpace = true; this.#options.changed(); }
    }, capture);
    const release = (): void => { if (this.isSpace) { this.isSpace = false; this.#options.changed(); } };
    page.addEventListener('keyup', (event) => { if (event.key === ' ') release(); }, capture);
    page.defaultView!.addEventListener('blur', release, { signal });
    this.#touched(bench, signal);
  }

  #drag(down: MouseEvent): void {
    const page = this.#view.bench.ownerDocument, ending = new AbortController(), { signal } = ending;
    let { clientX: x, clientY: y } = down, isFar = false;
    this.isMoving = true;
    this.#options.changed();
    page.addEventListener('mousemove', (event) => {
      if (!isFar && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < STILL) return;
      isFar = true;
      this.#view.pan(event.clientX - x, event.clientY - y);
      ({ clientX: x, clientY: y } = event);
    }, { signal });
    page.addEventListener('mouseup', (event) => {
      if (event.button !== down.button) return;
      ending.abort();
      this.isMoving = false;
      this.#options.changed();
      if (!isFar && !event.button) this.#options.clicked(event);
    }, { signal });
  }

  // The input says with `preventDefault` that a finger is its own, and is on the desk itself: so this hears of it further out, where all
  // comes later.
  #touched(bench: HTMLElement, signal: AbortSignal): void {
    let last: { readonly x: number; readonly y: number; readonly time: number } | undefined, speed = [0, 0] as readonly [number, number], isHere = false;
    const page = bench.ownerDocument;
    bench.addEventListener('touchstart', () => { this.halt(); last = undefined; speed = [0, 0]; isHere = true; }, { passive: true, signal });
    page.addEventListener('touchmove', (event) => {
      const [finger, other] = event.touches;
      if (!isHere) return;
      if (!finger || other || event.defaultPrevented) { last = undefined; return; }
      const now = { x: finger.clientX, y: finger.clientY, time: event.timeStamp };
      if (last) {
        const dx = now.x - last.x, dy = now.y - last.y, took = Math.max(1, now.time - last.time);
        this.#view.pan(dx, dy);
        speed = [0.6 * speed[0] + (0.4 * dx) / took, 0.6 * speed[1] + (0.4 * dy) / took];
      }
      last = now;
    }, { passive: true, signal });
    const end = (event: TouchEvent): void => {
      if (last && event.timeStamp - last.time < 60) this.#go(speed);
      last = undefined;
      isHere = event.touches.length > 0;
    };
    page.addEventListener('touchend', end, { passive: true, signal });
    page.addEventListener('touchcancel', () => { last = undefined; isHere = false; }, { passive: true, signal });
    signal.addEventListener('abort', () => { this.halt(); });
  }

  #go([x, y]: readonly [number, number]): void {
    let before = performance.now(), dx = clamp(x, -4, 4), dy = clamp(y, -4, 4);
    const next = (now: number): void => {
      const took = Math.min(40, now - before), slower = SLOWING ** (took / 16);
      before = now;
      this.#view.pan(dx * took, dy * took);
      [dx, dy] = [dx * slower, dy * slower];
      this.#glide = Math.hypot(dx, dy) > LEAST ? requestAnimationFrame(next) : 0;
    };
    if (Math.hypot(dx, dy) > 5 * LEAST) this.#glide = requestAnimationFrame(next);
  }
  halt(): void { cancelAnimationFrame(this.#glide); this.#glide = 0; }
}

const isField = (target: EventTarget | null): boolean => target instanceof HTMLElement && target.closest('dialog, .to-flyout, .to-side, .to-float, .to-top, .to-foot') !== null;
const isHere = (room: HTMLElement, page: Document): boolean => { const at = page.activeElement; return at === null || at === page.body || room.contains(at); };
