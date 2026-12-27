// How large a document is seen: 1 is as large as on paper. Without a wish it is as large as there is room for, but not larger than that,
// or than `most`: a slide is to fill the window, however large that is.
import { clamp } from './dom.ts';
import { minus, plus } from './icons/base.ts';
import type { Control } from './control.ts';

export interface Zoomed {
  readonly zoom: Zoom;
}

const STEPS = [0.25, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 3, 4];

export class Zoom {
  #wish: number | undefined;
  #fit = 1;
  readonly #changed: (zoom: number, at?: MouseEvent) => void;
  readonly #told: ((zoom: number) => void) | undefined;
  readonly #most: number;

  constructor(wish: number | undefined, changed: (zoom: number, at?: MouseEvent) => void, told?: (zoom: number) => void, most = 1) {
    this.#wish = wish;
    this.#changed = changed;
    this.#told = told;
    this.#most = most;
  }
  get now(): number { return this.#wish ?? Math.min(this.#most, this.#fit); }
  get isFit(): boolean { return this.#wish === undefined; }

  // How large it can be for all of its width, or of it, to be seen.
  set fit(fit: number) {
    const before = this.now;
    this.#fit = clamp(fit, 0.1, 10);
    if (this.now !== before) this.#changed(this.now);
  }
  get fit(): number { return this.#fit; }

  set(zoom: number | undefined, at?: MouseEvent): void {
    const before = this.now;
    this.#wish = zoom === undefined ? undefined : clamp(zoom, 0.1, 10);
    if (this.now === before) return;
    this.#changed(this.now, at);
    this.#told?.(this.now);
  }
  step(by: -1 | 1): void { this.set((by > 0 ? STEPS.find((step) => step > this.now + 0.005) : STEPS.findLast((step) => step < this.now - 0.005)) ?? this.now); }

  // With the wheel and Ctrl, which is also what two fingers on a touchpad do.
  listen(element: HTMLElement, signal: AbortSignal): void {
    element.addEventListener('wheel', (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const { deltaY, deltaMode } = event;
      this.set(this.now * Math.exp(-clamp(deltaMode ? deltaY * 16 : deltaY, -60, 60) / 240), event);
    }, { passive: false, signal });
  }
}

export const percent = (zoom: number): string => `${Math.round(zoom * 100)}%`;

export const ZOOM_CONTROLS: readonly Control<Zoomed>[] = [
  { id: 'zoom-out', label: 'Smaller', icon: minus, group: 'View', keys: 'Mod+-', words: 'zoom out', run: ({ zoom }) => { zoom.step(-1); } },
  { id: 'zoom-in', label: 'Larger', icon: plus, group: 'View', keys: 'Mod+=', words: 'zoom in', run: ({ zoom }) => { zoom.step(1); } },
  { id: 'zoom', label: 'Zoom', text: true, group: 'View', keys: 'Mod+0', words: '100% actual size', look: ({ zoom }) => ({ value: percent(zoom.now) }), run: ({ zoom }) => { zoom.set(zoom.now === 1 ? undefined : 1); } },
];
