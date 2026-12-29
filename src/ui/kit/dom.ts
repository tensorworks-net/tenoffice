// Elements, as the interface makes them: a tag, what is said of it, and what is in it. There is no more to it, for whatever changes
// often (pages, sheets, slides) is painted, and the rest is a few dozen buttons.
export type Child = Node | string | undefined | false;

export interface Said {
  readonly class?: string;
  readonly style?: Readonly<Record<string, string | undefined>>;
  readonly [name: string]: unknown; // an attribute, or with a function what is done on an event: `onclick`
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, said: Said = {}, ...children: readonly Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(said)) {
    if (value === undefined || value === false) continue;
    if (name === 'style') setStyle(element, value as Said['style'] & {});
    else if (typeof value === 'function') element.addEventListener(name.slice(2), value as EventListener);
    else element.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children) if (child !== undefined && child !== false) element.append(child);
  return element;
}

export function setStyle(element: HTMLElement | SVGElement, style: Readonly<Record<string, string | undefined>>): void {
  for (const [name, value] of Object.entries(style)) {
    if (value === undefined) element.style.removeProperty(name);
    else element.style.setProperty(name, value);
  }
}

// Only what is different is written, for that is what costs the browser something.
export function setAttribute(element: Element, name: string, value: string | boolean | undefined): void {
  const text = value === true ? '' : value === false ? undefined : value;
  if (text === undefined) { if (element.hasAttribute(name)) element.removeAttribute(name); }
  else if (element.getAttribute(name) !== text) element.setAttribute(name, text);
}

const SVG = 'http://www.w3.org/2000/svg';

export function svg(tag: string, said: Readonly<Record<string, string | number>>, ...children: readonly Node[]): SVGElement {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(said)) element.setAttribute(name, String(value));
  element.append(...children);
  return element;
}

// One of `icons`: lines in a square of 24.
export const icon = (path: string, size = 18): SVGElement =>
  svg('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d: path }));

// What is done as a button goes down, not when it comes up again, and without taking the keyboard from the document. What scrolls
// under a finger (`waits`), and what opens the computer's own window for files, which browsers want a whole tap for, waits for the click.
export function onPress(element: HTMLElement, act: (event: MouseEvent) => void, waits?: 'touch'): void {
  let done = false;
  const isOff = (): boolean => element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true';
  element.addEventListener('pointerdown', (event) => {
    done = false;
    if (event.button || isOff() || (waits && event.pointerType !== 'mouse')) return;
    done = true;
    restOfPress(element, event);
    act(event);
  });
  element.addEventListener('mousedown', (event) => { event.preventDefault(); });
  element.addEventListener('click', (event) => { // the keyboard's, a screen reader's, or that of a finger
    if (!done && !isOff()) act(event);
    done = false;
  });
}

// The button may be gone by then, and `mousedown`, which comes after `pointerdown`, would go to what was behind it.
// Those of a finger come once it is up again, with all that a mouse would do there.
function restOfPress(element: HTMLElement, { pointerType }: PointerEvent): void {
  const window = element.ownerDocument.defaultView!, ending = new AbortController(), { signal } = ending, stop = (event: Event): void => { event.preventDefault(); event.stopPropagation(); };
  window.addEventListener('mousedown', stop, { capture: true, once: true, signal });
  if (pointerType === 'mouse') { window.addEventListener('pointerup', () => { ending.abort(); }, { capture: true, once: true, signal }); return; }
  for (const type of ['mouseup', 'click'] as const) {
    window.addEventListener(type, (event) => {
      if (!element.contains(event.target as Node)) stop(event);
      if (type === 'click') ending.abort();
    }, { capture: true, signal });
  }
  window.addEventListener('pointerdown', () => { ending.abort(); }, { capture: true, once: true, signal }); // it has scrolled, or was held
}

// There is no mouse, and hardly a keyboard: nothing is said of keys.
export const isTouched = (): boolean => 'matchMedia' in globalThis && matchMedia('(hover: none) and (pointer: coarse)').matches;

let ids = 0;
export const newId = (): string => `tenoffice-${++ids}`;

export const clamp = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));

// For what is not needed yet but should be there at once when it is: what is typed into, for no letter is to get lost on the way.
export const whenIdle = (act: () => void): void => { ('requestIdleCallback' in globalThis ? requestIdleCallback : setTimeout)(act); };
