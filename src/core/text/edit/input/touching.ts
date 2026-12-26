// Tells `Touches` of the fingers on an element, and the browser which of them it is to leave alone.
import { Touches, type Finger, type TouchUser } from './touch.ts';

export function listenToTouch(element: HTMLElement, user: TouchUser, signal: AbortSignal): void {
  const touches = new Touches(user), own = new Set<number>(), told = new Set<EventTarget>();
  let isPen = false, lifted = new AbortController();
  const fingers = ({ touches: all }: TouchEvent): Finger[] => [...all].filter(({ identifier }) => own.has(identifier)).map(({ identifier, clientX, clientY }) => ({ id: identifier, x: clientX, y: clientY }));
  const free = (): void => {
    own.clear();
    told.clear();
    lifted.abort();
    lifted = new AbortController();
  };
  const move = (event: TouchEvent): void => { if (touches.move(fingers(event)) && event.cancelable) event.preventDefault(); };
  const up = (event: TouchEvent): void => {
    const left = fingers(event);
    if (touches.up(left, event.timeStamp) && event.cancelable) event.preventDefault(); // or a mouse would click there as well
    if (!left.length) free();
  };
  element.addEventListener('pointerdown', ({ pointerType }) => { isPen = pointerType === 'pen'; }, { signal }); // which touches do not say, and this comes first
  element.addEventListener('touchstart', (event) => {
    for (const { identifier } of event.changedTouches) own.add(identifier);
    // What is under a finger may be drawn anew and gone, and is told all the same how the finger moves on.
    if (event.target && !told.has(event.target)) {
      told.add(event.target);
      const options = { signal: AbortSignal.any([signal, lifted.signal]), passive: false } as const, target = event.target as HTMLElement;
      target.addEventListener('touchmove', move, options);
      target.addEventListener('touchend', up, options);
      target.addEventListener('touchcancel', () => { touches.cancel(); free(); }, options);
    }
    if (!event.cancelable) return;         // the page is still scrolling
    if (touches.down(fingers(event), event.timeStamp, isPen)) event.preventDefault();
  }, { signal, passive: false });
  element.addEventListener('contextmenu', (event) => { if (own.size) event.preventDefault(); }, { signal }); // the browser's own, for a finger that is held
  signal.addEventListener('abort', () => { touches.cancel(); });
}

// What a mouse would have said there, for all that is written for one.
export const asMouse = ({ x, y }: Finger, page: Document, clicks = 0): MouseEvent =>
  new MouseEvent('mousemove', { clientX: x, clientY: y, detail: clicks, view: page.defaultView, bubbles: true, cancelable: true });
