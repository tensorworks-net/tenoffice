// What fingers do: a tap is a click, one that is held takes a word or a shape along, two of them size what is selected or the
// page. All else scrolls, and is the browser's. A pen is a mouse that can be held still. There is no DOM in this: whoever
// listens tells of each change, and is told whether it was for us, so that the browser is to leave it alone.

export interface Finger {
  readonly id: number;
  readonly x: number;                      // CSS pixels
  readonly y: number;
}
// A finger that goes down on something that it can drag does so as soon as it moves. `hold`: it stayed where it was for a while.
export type Touch = 'tap' | 'drag' | 'hold' | 'pen';
export type Phase = 'down' | 'drag' | 'up';

export interface TouchUser {
  readonly grabs: (at: Finger) => boolean; // whether a finger there drags something, or scrolls
  readonly press: (at: Finger, phase: Phase, clicks: number, by: Touch) => void;
  readonly held?: (at: Finger) => void;    // it was held and let go of where it was: the menu of what is there
  readonly pinch?: (phase: Phase, from: Pair, to: Pair) => boolean; // what 'down' answers says whether two fingers are wanted
  readonly cancel?: () => void;            // what was being dragged stays as it was
  readonly wait?: (then: () => void, ms: number) => () => void; // for tests
}
export type Pair = readonly [Finger, Finger];

const STILL = 10, NEAR = 30;               // pixels: a finger is never quite still, and never comes down twice in the same place
const HOLD = 500, AGAIN = 350;             // milliseconds
const timer = (then: () => void, ms: number): (() => void) => { const own = setTimeout(then, ms); return () => { clearTimeout(own); }; };
const apart = (a: Finger, b: Finger): number => Math.hypot(a.x - b.x, a.y - b.y);

type State =
  | { readonly is: 'free' }                // nobody is there, or the rest is not for us
  | { readonly is: 'pressed'; readonly from: Finger; readonly isOurs: boolean; readonly stop: () => void }
  | { readonly is: 'dragging'; readonly from: Finger; readonly last: Finger; readonly clicks: number; readonly by: Touch; readonly stillSince?: number | undefined }
  | { readonly is: 'pinching'; readonly from: Pair; readonly last: Pair };
const FREE: State = { is: 'free' };

export class Touches {
  readonly #user: TouchUser;
  #state: State = FREE;
  #tapped: { readonly at: Finger; readonly time: number; readonly clicks: number } | undefined;

  constructor(user: TouchUser) { this.#user = user; }

  // `fingers`: all that are down now. True: it is for us.
  down(fingers: readonly Finger[], time: number, isPen = false): boolean {
    const state = this.#state, [first, second] = fingers;
    if (state.is === 'dragging' && state.by === 'pen') return true; // a hand that lies down beside the pen
    if (!first || fingers.length > 2) return state.is === 'pinching';
    if (second) {
      this.#leave();
      const from: Pair = [first, second];
      if (!this.#user.pinch?.('down', from, from)) return false;
      this.#state = { is: 'pinching', from, last: from };
      return true;
    }
    this.#leave();
    if (isPen) {
      this.#begin(first, this.#clicksAt(first, time), 'pen', time);
      return true;
    }
    // Who holds a finger down takes a word, as with a second click, and goes on from there.
    const isOurs = this.#user.grabs(first), stop = (this.#user.wait ?? timer)(() => { this.#begin(first, 2, 'hold', time); }, HOLD);
    this.#state = { is: 'pressed', from: first, isOurs, stop };
    return isOurs;
  }

  move(fingers: readonly Finger[]): boolean {
    const state = this.#state;
    if (state.is === 'pinching') {
      const [a, b] = state.last, at = (old: Finger): Finger => fingers.find(({ id }) => id === old.id) ?? old, last: Pair = [at(a), at(b)];
      this.#state = { ...state, last };
      this.#user.pinch!('drag', state.from, last);
      return true;
    }
    const now = state.is === 'free' ? undefined : fingers.find(({ id }) => id === state.from.id);
    if (!now) return false;
    if (state.is === 'pressed') {
      if (apart(now, state.from) < STILL) return state.isOurs;
      state.stop();
      this.#tapped = undefined;
      if (!state.isOurs) { this.#state = FREE; return false; }
      this.#begin(state.from, 1, 'drag');
    }
    const dragging = this.#state;
    if (dragging.is !== 'dragging') return false;
    const isStill = dragging.stillSince !== undefined && apart(now, dragging.from) < (dragging.by === 'pen' ? STILL / 3 : STILL);
    if (isStill) return true;
    this.#state = { ...dragging, last: now, stillSince: undefined };
    this.#user.press(now, 'drag', dragging.clicks, dragging.by);
    return true;
  }

  // `fingers`: those that are still down.
  up(fingers: readonly Finger[], time: number): boolean {
    const state = this.#state;
    if (state.is === 'free' || (state.is !== 'pinching' && fingers.some(({ id }) => id === state.from.id))) return false;
    this.#state = FREE;                    // one finger that is left of two does nothing more
    if (state.is === 'pinching') this.#user.pinch!('up', state.from, state.last);
    else if (state.is === 'dragging') {
      this.#user.press(state.last, 'up', state.clicks, state.by);
      if (state.stillSince !== undefined && time - state.stillSince >= HOLD) this.#user.held?.(state.from);
    } else {
      state.stop();
      const { from } = state, clicks = this.#clicksAt(from, time);
      this.#user.press(from, 'down', clicks, 'tap');
      this.#user.press(from, 'up', clicks, 'tap');
    }
    return true;
  }

  // The browser has taken over, or something else has come between.
  cancel(): void {
    this.#leave();
    this.#tapped = undefined;
  }

  // Nothing comes of what has been begun.
  #leave(): void {
    const state = this.#state;
    this.#state = FREE;
    if (state.is === 'pressed') state.stop();
    if (state.is === 'dragging' || state.is === 'pinching') this.#user.cancel?.();
  }

  #begin(from: Finger, clicks: number, by: Touch, stillSince?: number): void {
    this.#state = { is: 'dragging', from, last: from, clicks, by, stillSince };
    this.#user.press(from, 'down', clicks, by);
  }

  #clicksAt(at: Finger, time: number): number {
    const before = this.#tapped, isAgain = before && time - before.time < AGAIN && apart(before.at, at) < NEAR, clicks = isAgain ? before.clicks + 1 : 1;
    this.#tapped = { at, time, clicks };
    return clicks;
  }
}

// What two fingers have done since they came down: how much further they are apart, how far they turned, and where their middle
// has gone. It is said about the middle that they had.
type Point = readonly [x: number, y: number];
export interface Pinch {
  readonly about: Point;
  readonly by: Point;
  readonly scale: number;
  readonly degrees: number;                // clockwise, -180 to 180
}
export function pinchOf([a, b]: readonly [Point, Point], [c, d]: readonly [Point, Point]): Pinch {
  const between = ([ax, ay]: Point, [bx, by]: Point): Point => [(ax + bx) / 2, (ay + by) / 2], about = between(a, b), [x, y] = between(c, d);
  const [u, v] = [[b[0] - a[0], b[1] - a[1]], [d[0] - c[0], d[1] - c[1]]] as const, before = Math.hypot(...u), turned = Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
  return { about, by: [x - about[0], y - about[1]], scale: before ? Math.hypot(...v) / before : 1, degrees: (turned * 180) / Math.PI };
}
