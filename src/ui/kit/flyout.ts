// What hangs from a button: a menu, a list, a palette. It is in the browser's top layer, so nothing cuts it off, and one shape with its
// button. Those opened from within another stay with it. A press anywhere else closes all of them, and still does what it does there.
import { clamp, h, newId, onPress, setAttribute, setStyle } from './dom.ts';
import { beside, type Corner, GAP, hung, type Way, wayOf } from './joined.ts';

export interface FlyoutOptions {
  readonly anchor: HTMLElement | { readonly x: number; readonly y: number }; // or where the pointer is, for the menu of what is under it
  readonly content: Node;
  readonly label?: string;
  readonly role?: 'menu' | 'listbox' | 'dialog';
  readonly width?: number;
  readonly side?: boolean;                 // beside a row of a menu
  readonly isOver?: boolean;               // only because the pointer is over it: not where it would cover that row, and take the press meant for it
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

const ITEMS = ':is(button, input, select, textarea, [tabindex="0"]):not([disabled], [hidden])';

export class Kit {
  // A host that drives the editor can wait for commands and menus loaded on demand.
  // A file picker has to be answered before its work can finish.
  onTask?: (task: Promise<unknown>, picks: boolean) => void;
  onNotice?: (text: string, severity: 'info' | 'error') => void;
  track(task: unknown, picks = false): void {
    if (task instanceof Promise) this.onTask?.(task, picks);
  }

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

  open({ anchor, content, label, role = 'dialog', width, side, isOver, byKeys, keepsFocus, closed }: FlyoutOptions): Flyout {
    const isElement = anchor instanceof HTMLElement, inside = isElement ? this.#open.findIndex(({ element }) => element.contains(anchor)) : -1;
    this.#closeFrom(inside + 1);
    this.untip();
    const element = h('div', { class: 'to-flyout', id: newId(), role, 'aria-label': label, tabindex: '-1', popover: 'manual' });
    if (width) setStyle(element, { width: `${width}px` });
    element.append(content);
    element.addEventListener('keydown', (event) => { keys(event, element, side ? () => { flyout.close(); if (isElement) anchor.focus(); } : undefined); });
    // A modal dialog makes everything outside its subtree inert, even
    // a popover painted above it in the browser's top layer.
    const dialog = isElement ? anchor.closest('dialog[open]') : null;
    (dialog ?? this.root).append(element);
    element.showPopover?.();
    const curves: HTMLElement[] = [];
    let part = (): void => {};
    const flyout: Flyout = {
      element, anchor,
      close: (refocus = false) => {
        const at = this.#open.indexOf(flyout);
        if (at < 0) return;
        this.#closeFrom(at);
        if (refocus) this.focus();
      },
      place: () => { part = place(element, anchor, side ?? false, curves); },
    };
    element.addEventListener('scroll', () => { for (const inner of this.#open) if (inner !== flyout && inner.anchor instanceof HTMLElement && element.contains(inner.anchor)) inner.place(); }, { passive: true });
    if (isElement) {
      setAttribute(anchor, 'aria-expanded', 'true');
      setAttribute(anchor, 'aria-controls', element.id);
    }
    this.#closed.set(flyout, () => { watch.disconnect(); part(); closed?.(); });
    this.#open.push(flyout);
    flyout.place();
    const watch = new ResizeObserver(() => { flyout.place(); }); // a list that gets shorter as somebody writes
    watch.observe(element);
    this.#listen();
    if (isOver && !element.dataset['at']) { flyout.close(); return flyout; }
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
      const last = this.#open.at(-1)!, { anchor } = last, isInner = anchor instanceof HTMLElement && (this.#open.length > 1 || !!anchor.closest('dialog[open]'));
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
  say(text: string, severity: 'info' | 'error' = 'info'): void {
    this.onNotice?.(text, severity);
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

const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const;
// What a menu may be opened from within, on whose color it is seen: it is a shade lighter there.
const AROUND = '.to-flyout, .to-dialog, .to-float';
const squared = (element: Element | undefined, corners: readonly Corner[] = []): void => { if (element) setAttribute(element, 'data-square', corners.join(' ') || undefined); };

// Puts it where it belongs, as one shape with what it hangs from (`joined.ts`). What is done to that is undone by what this gives.
function place(element: HTMLElement, anchor: FlyoutOptions['anchor'], side: boolean, curves: HTMLElement[]): () => void {
  const window = { width: innerWidth, height: innerHeight }, { scrollTop } = element;
  setStyle(element, { 'max-height': undefined, 'min-width': undefined });
  const { width: wide, height } = element.getBoundingClientRect(), size = { width: Math.ceil(wide), height }; // in whole pixels, or a line is seen where two shapes meet
  if (!(anchor instanceof HTMLElement)) {
    const left = clamp(anchor.x, GAP, window.width - size.width - GAP);
    setAttribute(element, 'data-way', wayOf({ left, right: left + size.width }, window));
    setStyle(element, { left: `${left}px`, top: `${Math.max(GAP, Math.min(anchor.y, window.height - size.height - GAP))}px`, 'max-height': `${window.height - 2 * GAP}px` });
    return () => {};
  }
  const around = anchor.closest<HTMLElement>(AROUND) ?? undefined, depth = around ? Number(around.dataset['depth'] ?? 0) + 1 : 0, from = anchor.getBoundingClientRect();
  const { left, top, width, room, corners, curves: wanted, square, menuSquare } = side && around ? beside(from, around.getBoundingClientRect(), size, window, around.dataset['way'] as Way | undefined) : hung(from, size, window);
  setStyle(element, { left: `${left}px`, top: `${top}px`, 'min-width': `${width}px`, 'max-height': `${room}px`, 'border-radius': CORNERS.map((corner) => `${corners[corner]}px`).join(' ') });
  if (scrollTop) element.scrollTop = scrollTop; // it was as high as all that is in it for a moment
  setAttribute(element, 'data-depth', String(depth));
  const to = side && square.length ? (left < from.left ? 'left' : 'right') : undefined;
  setAttribute(element, 'data-at', to ?? (!square.length ? undefined : top < from.top ? 'top' : 'bottom'));
  setAttribute(element, 'data-way', wayOf({ left, right: left + width }, window, to));
  setAttribute(anchor, 'data-way', to);
  setAttribute(anchor, 'data-joined', String(depth));
  squared(anchor, square);
  if (side) squared(around, menuSquare);
  while (curves.length < wanted.length) curves.push(h('i', { class: 'to-curve', popover: 'manual', 'aria-hidden': 'true' }));
  curves.splice(wanted.length).forEach((curve) => { curve.remove(); });
  wanted.forEach(({ left, top, size, around, ofMenu }, i) => {
    const curve = curves[i]!;
    // It goes a pixel further on, over what has its color, for the same reason.
    const across = ofMenu ? 0 : 1;
    setStyle(curve, {
      left: `${left - (around.endsWith('right') ? across : 0)}px`, top: `${top - (around.startsWith('bottom') ? 1 : 0)}px`, width: `${size + across}px`, height: `${size + 1}px`, '--size': `${size}px`, '--around': around.replace('-', ' '),
    });
    setAttribute(curve, 'data-depth', String(ofMenu ? depth - 1 : depth));
    if (!curve.isConnected) { element.after(curve); curve.showPopover?.(); }
  });
  return () => {
    setAttribute(anchor, 'data-joined', undefined);
    setAttribute(anchor, 'data-way', undefined);
    squared(anchor);
    if (side) squared(around);
    curves.splice(0).forEach((curve) => { curve.remove(); });
  };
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
