// How large a document is seen: 1 is as large as on paper. Somebody may want it as large as lets all of a page be seen, or all of its width,
// and then it stays so whatever the window does. Without a wish it is as `usual`, or, if that is not said, as wide as there is room for,
// but not larger than on paper.
import { clamp } from './dom.ts';
import { actualSize, fitPage, fitWidth, minus, plus, zoomIn } from './icons/base.ts';
import type { Control, Look } from './control.ts';

export interface Zoomed {
  readonly zoom: Zoom;
}

export type Fit = 'page' | 'width';
export type Fits = Readonly<Record<Fit, number>>;

// All that a button for it has to know, and the menu under that.
export interface ZoomState {
  readonly now: number;
  readonly least: number;                  // it does not get smaller
  readonly fits: Readonly<Record<Fit, boolean>>; // whether that is how large it is now, whoever wanted it
}

const LEAST = 0.1, MOST = 10, STEPS = [LEAST, 0.17, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 3, 4, 6, 8, MOST];
const isLike = (zoom: number, other: number): boolean => Math.abs(zoom - other) < 0.0005;

export class Zoom {
  #wish: number | Fit | undefined;
  #fits: Fits = { page: 1, width: 1 };
  #said = '';
  #isAway = false;
  readonly #changed: (zoom: number, at?: MouseEvent) => void;
  readonly #told: ((zoom: ZoomState) => void) | undefined;
  readonly #usual: Fit | undefined;

  constructor(wish: number | undefined, changed: (zoom: number, at?: MouseEvent) => void, told?: (zoom: ZoomState) => void, usual?: Fit) {
    this.#wish = wish;
    this.#changed = changed;
    this.#told = told;
    this.#usual = usual;
  }
  get now(): number {
    const { wish } = this;
    return typeof wish === 'number' ? wish : wish ? this.#fits[wish] : Math.min(1, this.#fits.width);
  }
  get wish(): number | Fit | undefined { return this.#wish ?? this.#usual; }
  get state(): ZoomState {
    const { now } = this, { page, width } = this.#fits;
    return { now, least: this.#least, fits: { page: !this.#isAway && isLike(now, page), width: !this.#isAway && isLike(now, width) } };
  }
  get #least(): number { return Math.min(LEAST, this.#fits.page); } // a large slide in a small window

  // How large it can be for that much of it to be seen. Whoever shows it says so as often as it may have changed.
  set fits({ page, width }: Fits) {
    const before = this.now;
    this.#fits = { page: Math.min(page, MOST), width: Math.min(width, MOST) };
    this.#tell(before);
  }

  set(wish: number | Fit, at?: MouseEvent): void {
    const before = this.now;
    const isBack = this.#isAway && typeof wish === 'string';
    this.#wish = typeof wish === 'number' ? clamp(wish, this.#least, MOST) : wish;
    this.#isAway &&= !isBack;
    this.#tell(before, at, isBack);
  }
  step(by: -1 | 1): void { this.set((by > 0 ? STEPS.find((step) => step > this.now + 0.005) : STEPS.findLast((step) => step < this.now - 0.005)) ?? this.now); }
  // It stays as large as it is, whatever the window does.
  hold(): void { this.#wish = this.now; }
  // It was moved from where it had been put to fit, as it can be on a desk without an end. So to fit it does something again, though it is as large as that.
  stray(): void {
    if (this.#isAway) return;
    this.#isAway = true;
    this.#tell(this.now);
  }

  #tell(before: number, at?: MouseEvent, isBack = false): void {
    if (this.now !== before || isBack) this.#changed(this.now, at);
    const { state } = this, said = JSON.stringify(state);
    if (said === this.#said) return;
    this.#said = said;
    this.#told?.(state);
  }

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

// One button that says how large it is, and has all there is to do about that under it. `home`: what Mod+0 goes back to,
// where these keys are not for something else, as in a workbook, whose columns they hide.
export function zoomControls(home?: 'zoom-actual' | 'zoom-page'): readonly Control<Zoomed>[] {
  const control = (id: string, label: string, icon: string, off: (state: ZoomState) => boolean, run: (zoom: Zoom) => void, more: { readonly keys?: string; readonly words?: string } = {}): Control<Zoomed> => ({
    id, label, icon, group: 'View', ...(id === home && { keys: 'Mod+0' }), ...more, look: ({ zoom }): Look => ({ off: off(zoom.state) }), run: ({ zoom }) => { run(zoom); },
  });
  return [
    { id: 'zoom', label: 'Zoom', icon: zoomIn, kind: 'menu', text: true, group: 'View', look: ({ zoom }) => ({ value: percent(zoom.now) }), entries: () => ['zoom-actual', 'zoom-width', 'zoom-page', '-', 'zoom-in', 'zoom-out'] },
    control('zoom-actual', 'Actual size', actualSize, ({ now }) => isLike(now, 1), (zoom) => { zoom.set(1); }, { words: 'zoom 100%' }),
    control('zoom-width', 'Fit width', fitWidth, ({ fits }) => fits.width, (zoom) => { zoom.set('width'); }, { words: 'zoom window' }),
    control('zoom-page', 'Fit page', fitPage, ({ fits }) => fits.page, (zoom) => { zoom.set('page'); }, { words: 'zoom window slide whole' }),
    control('zoom-in', 'Zoom in', plus, ({ now }) => now >= MOST, (zoom) => { zoom.step(1); }, { keys: 'Mod+=', words: 'larger' }),
    control('zoom-out', 'Zoom out', minus, ({ now, least }) => now <= least, (zoom) => { zoom.step(-1); }, { keys: 'Mod+-', words: 'smaller' }),
  ];
}
