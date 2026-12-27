// What hangs from a button: a menu, a list, a palette. It is in the browser's top layer, so nothing cuts it off, and one shape with its
// button. Those opened from within another stay with it. A press anywhere else closes all of them, and still does what it does there.
import { clamp, h, newId, onPress, setAttribute, setStyle } from './dom.ts';

export interface FlyoutOptions {
  readonly anchor: HTMLElement | { readonly x: number; readonly y: number }; // or where the pointer is, for the menu of what is under it
  readonly content: Node;
  readonly label?: string;
  readonly role?: 'menu' | 'listbox' | 'dialog';
  readonly width?: number;
  readonly side?: boolean;                 // beside a row of a menu
  readonly byKeys?: boolean;               // opened with the keyboard: its first item has the focus
  readonly keepsFocus?: boolean;           // the focus stays in the field that it belongs to
  readonly closed?: () => void;
}
export interface Flyout {
  readonly element: HTMLElement;
  readonly anchor: FlyoutOptions['anchor'];
  close(refocus?: boolean): void;
  place(): void;
}

const GAP = 8;
const ITEMS = ':is(button, input, select, textarea, [tabindex="0"]):not([disabled], [hidden])';

export class Kit {
  readonly root: HTMLElement;
  readonly recent = new Map<string, readonly unknown[]>(); // colors, symbols: what somebody took last, for as long as this is open
  readonly #open: Flyout[] = [];
  readonly #focus: () => void;
  #ending: AbortController | undefined;
  #tip: HTMLElement | undefined;

  constructor(root: HTMLElement, focus: () => void) {
    this.root = root;
    this.#focus = focus;
  }

  // Back to the document, where the keyboard belongs.
  focus(): void { this.#focus(); }
  get isOpen(): boolean { return this.#open.length > 0; }

  open({ anchor, content, label, role = 'dialog', width, side, byKeys, keepsFocus, closed }: FlyoutOptions): Flyout {
    const isElement = anchor instanceof HTMLElement, inside = isElement ? this.#open.findIndex(({ element }) => element.contains(anchor)) : -1;
    this.#closeFrom(inside + 1);
    this.untip();
    const element = h('div', { class: 'to-flyout', id: newId(), role, 'aria-label': label, tabindex: '-1', popover: 'manual', 'data-side': side, 'data-free': !isElement });
    if (width) setStyle(element, { width: `${width}px` });
    element.append(content);
    element.addEventListener('keydown', (event) => { keys(event, element, side ? () => { flyout.close(); if (isElement) anchor.focus(); } : undefined); });
    this.root.append(element);
    element.showPopover?.();
    const flyout: Flyout = {
      element, anchor,
      close: (refocus = false) => {
        const at = this.#open.indexOf(flyout);
        if (at < 0) return;
        this.#closeFrom(at);
        if (refocus) this.focus();
      },
      place: () => { place(element, anchor, side); },
    };
    if (isElement) {
      setAttribute(anchor, 'aria-expanded', 'true');
      setAttribute(anchor, 'aria-controls', element.id);
    }
    this.#closed.set(flyout, closed);
    this.#open.push(flyout);
    flyout.place();
    this.#listen();
    if (!keepsFocus) (byKeys ? element.querySelector<HTMLElement>(`[aria-checked=true], [aria-selected=true]`) ?? element.querySelector<HTMLElement>(ITEMS) ?? element : element.querySelector<HTMLElement>('[data-first]') ?? element).focus({ preventScroll: true });
    return flyout;
  }
  readonly #closed = new WeakMap<Flyout, (() => void) | undefined>();

  isOpenAt = (anchor: HTMLElement): boolean => this.#open.some((flyout) => flyout.anchor === anchor);
  closeAt(anchor: HTMLElement): void { this.#open.find((flyout) => flyout.anchor === anchor)?.close(); }
  // What was opened from something in there.
  closeIn(element: HTMLElement): void {
    const at = this.#open.findIndex(({ anchor }) => anchor instanceof HTMLElement && element.contains(anchor));
    if (at >= 0) this.#closeFrom(at);
  }
  closeAll(refocus = false): void {
    const wasOpen = this.isOpen;
    this.#closeFrom(0);
    if (refocus && wasOpen) this.focus();
  }

  #closeFrom(from: number): void {
    for (const flyout of this.#open.splice(from).reverse()) {
      if (flyout.anchor instanceof HTMLElement) {
        setAttribute(flyout.anchor, 'aria-expanded', flyout.anchor.hasAttribute('aria-haspopup') ? 'false' : undefined);
        setAttribute(flyout.anchor, 'aria-controls', undefined);
      }
      this.#closed.get(flyout)?.();
      flyout.element.remove();
    }
    if (!this.#open.length) {
      this.#ending?.abort();
      this.#ending = undefined;
    }
  }

  #listen(): void {
    if (this.#ending) return;
    const { signal } = (this.#ending = new AbortController()), window = this.root.ownerDocument.defaultView!;
    window.addEventListener('pointerdown', (event) => {
      const at = event.composedPath();
      if (!this.#open.some(({ element, anchor }) => at.includes(element) || at.includes(anchor as HTMLElement))) this.closeAll();
    }, { capture: true, signal });
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      const last = this.#open.at(-1)!, { anchor } = last, isInner = this.#open.length > 1 && anchor instanceof HTMLElement;
      last.close(!isInner);
      if (isInner) anchor.focus();
    }, { capture: true, signal });
    window.addEventListener('blur', () => { this.closeAll(); }, { signal });
    window.addEventListener('resize', () => { for (const flyout of this.#open) flyout.place(); }, { signal });
  }

  // What a button does, for one without words: with the pointer over it at once, for touching is pressing.
  tip(element: HTMLElement, text: () => { readonly label: string; readonly keys?: string | undefined } | undefined): void {
    element.addEventListener('pointerenter', ({ pointerType }) => { if (pointerType === 'mouse') this.#showTip(element, text()); });
    element.addEventListener('focus', () => { if (element.matches(':focus-visible')) this.#showTip(element, text()); });
    for (const name of ['pointerleave', 'pointerdown', 'blur']) element.addEventListener(name, () => { this.untip(); });
  }
  #showTip(element: HTMLElement, said: { readonly label: string; readonly keys?: string | undefined } | undefined): void {
    this.untip();
    if (!said || element.getAttribute('aria-expanded') === 'true') return;
    const tip = (this.#tip = h('div', { class: 'to-tip', popover: 'manual', 'aria-hidden': 'true' }, said.label, said.keys && h('kbd', {}, said.keys)));
    this.root.append(tip);
    tip.showPopover?.();
    const at = element.getBoundingClientRect(), { width, height } = tip.getBoundingClientRect(), { innerWidth, innerHeight } = window;
    const below = at.bottom + GAP + height < innerHeight;
    setStyle(tip, { left: `${clamp(at.left + at.width / 2 - width / 2, GAP, innerWidth - width - GAP)}px`, top: `${below ? at.bottom + GAP : at.top - height - GAP}px` });
  }
  untip(): void {
    this.#tip?.remove();
    this.#tip = undefined;
  }

  // Something to know that asks for nothing.
  say(text: string): void {
    this.#said?.remove();
    const said = (this.#said = h('div', { class: 'to-toast', role: 'status' }, text));
    this.root.append(said);
    setTimeout(() => { said.remove(); }, 4000);
  }
  #said: HTMLElement | undefined;

  stop(): void {
    this.closeAll();
    this.untip();
  }
}

// Under its button from the same edge on, or from the other one where there is more room, and above it where there is none below.
function place(element: HTMLElement, anchor: FlyoutOptions['anchor'], side = false): void {
  const { innerWidth, innerHeight } = window;
  setStyle(element, { 'max-height': undefined });
  const { width, height } = element.getBoundingClientRect();
  if (!(anchor instanceof HTMLElement)) {
    setStyle(element, { left: `${clamp(anchor.x, GAP, innerWidth - width - GAP)}px`, top: `${Math.max(GAP, Math.min(anchor.y, innerHeight - height - GAP))}px`, 'max-height': `${innerHeight - 2 * GAP}px` });
    return;
  }
  const at = anchor.getBoundingClientRect();
  if (side) {
    const isRight = at.right + width + GAP <= innerWidth || at.left - width < GAP;
    setStyle(element, {
      left: `${isRight ? Math.min(at.right, innerWidth - width - GAP) : at.left - width}px`, top: `${clamp(at.top - 6, GAP, Math.max(GAP, innerHeight - Math.min(height, innerHeight - 2 * GAP) - GAP))}px`, 'max-height': `${innerHeight - 2 * GAP}px`,
    });
    return;
  }
  const isUp = at.bottom + Math.min(height, 200) > innerHeight && at.top > innerHeight - at.bottom, fits = at.left + width + GAP <= innerWidth;
  const left = fits ? at.left : Math.max(GAP, Math.min(at.right - width, innerWidth - width - GAP));
  const room = (isUp ? at.top : innerHeight - at.bottom) - GAP;
  setStyle(element, { left: `${left}px`, top: `${isUp ? at.top - Math.min(height, room) : at.bottom}px`, 'max-height': `${room}px` });
  const reach = left < at.left - 1 ? (left + width > at.right + 1 ? 'both' : 'left') : 'right';
  setAttribute(element, 'data-reach', reach);
  setAttribute(element, 'data-up', isUp);
}

// Arrows go from one to the next, in a palette also up and down; letters to what begins with them.
function keys(event: KeyboardEvent, element: HTMLElement, back?: () => void): void {
  const { key, target } = event, isField = target instanceof HTMLElement && target.matches('input:not([type=checkbox], [type=color]), textarea, select');
  if (key === 'Tab') {
    const all = [...element.querySelectorAll<HTMLElement>(ITEMS)], at = all.indexOf(document.activeElement as HTMLElement), next = at + (event.shiftKey ? -1 : 1);
    all[(next + all.length) % all.length]?.focus(); // the focus stays within
    event.preventDefault();
  } else if (isField) {
    if (key !== 'ArrowDown' || !target.matches('input')) { event.stopPropagation(); return; }
    element.querySelector<HTMLElement>('.to-item:not([disabled])')?.focus();
    event.preventDefault();
  } else if (/^(Arrow|Home$|End$)/.test(key)) {
    const all = [...element.querySelectorAll<HTMLElement>(ITEMS)], from = document.activeElement as HTMLElement, at = all.indexOf(from);
    if (key === 'ArrowLeft' && back && !from.matches('.to-swatch, .to-tile')) back();
    else if (key === 'ArrowRight' && from.getAttribute('aria-haspopup')) from.click();
    else if (at < 0 || key === 'Home' || key === 'End') all[key === 'End' || key === 'ArrowUp' ? all.length - 1 : 0]?.focus();
    else nextOf(all, at, key)?.focus();
    event.preventDefault();
  } else if (key.length === 1 && key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const all = [...element.querySelectorAll<HTMLElement>(ITEMS)], at = all.indexOf(document.activeElement as HTMLElement);
    [...all.slice(at + 1), ...all.slice(0, at + 1)].find((item) => (item.textContent ?? '').trim().toLowerCase().startsWith(key.toLowerCase()))?.focus();
    event.preventDefault();
  }
  event.stopPropagation();
}

export function nextOf(all: readonly HTMLElement[], at: number, key: string): HTMLElement | undefined {
  const from = all[at]!.getBoundingClientRect(), isBack = key === 'ArrowUp' || key === 'ArrowLeft';
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const middle = from.left + from.width / 2;
    let best: HTMLElement | undefined, least = Infinity;
    for (const item of all) { // the nearest one in the next row
      const to = item.getBoundingClientRect(), down = isBack ? from.top - to.bottom : to.top - from.bottom;
      if (down < -2) continue;
      const far = down * 1000 + Math.max(0, to.left - middle, middle - to.right);
      if (far < least) [best, least] = [item, far];
    }
    return best ?? all.at(isBack ? -1 : 0);
  }
  return all[(at + (isBack ? -1 : 1) + all.length) % all.length];
}

// Opens it with a press, and with another closes it again.
export function opens(kit: Kit, anchor: HTMLElement, open: (byKeys: boolean) => void): void {
  setAttribute(anchor, 'aria-haspopup', 'true');
  setAttribute(anchor, 'aria-expanded', 'false');
  onPress(anchor, ({ type }) => {
    if (kit.isOpenAt(anchor)) kit.closeAll(true);
    else open(type === 'click');
  });
}
