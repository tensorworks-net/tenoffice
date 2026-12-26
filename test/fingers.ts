// Fingers on a page in a browser: in Chromium those of the browser itself, which scrolls with what nobody else wants, elsewhere the
// same events made by hand.
import type { CDPSession, Page } from 'playwright';
import type { BrowserName } from '../tools/browser.ts';

export type Place = readonly [x: number, y: number];

export interface Fingers {
  readonly down: (...at: readonly Place[]) => Promise<void>; // all that are down then
  readonly move: (...at: readonly Place[]) => Promise<void>;
  readonly up: (...left: readonly Place[]) => Promise<void>; // those that are left
  readonly tap: (at: Place) => Promise<void>;
  // From places to others in a few steps, and let go of there.
  readonly drag: (from: readonly Place[], to: readonly Place[], hold?: number) => Promise<void>;
}

export async function fingersOn(page: Page, name: BrowserName): Promise<Fingers> {
  const session = name === 'chromium' ? await page.context().newCDPSession(page) : undefined;
  const tell = session ? byBrowser(session) : byHand(page);
  const [down, move, up] = (['touchStart', 'touchMove', 'touchEnd'] as const).map((type) => (...at: readonly Place[]) => tell(type, at)) as [Fingers['down'], Fingers['move'], Fingers['up']];
  return {
    down, move, up,
    tap: async (at) => { await down(at); await up(); },
    async drag(from, to, hold = 0) {
      for (let i = 1; i <= from.length; i++) await down(...from.slice(0, i));
      if (hold) await page.waitForTimeout(hold);
      for (const share of [0.1, 0.4, 0.7, 1]) await move(...from.map(([x, y], i): Place => [x + (to[i]![0] - x) * share, y + (to[i]![1] - y) * share]));
      await up();
    },
  };
}

type Tell = (type: 'touchStart' | 'touchMove' | 'touchEnd', at: readonly Place[]) => Promise<void>;
const byBrowser = (session: CDPSession): Tell => async (type, at) => {
  await session.send('Input.dispatchTouchEvent', { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
};

// Each finger goes on telling the element where it came down, as in a browser. WebKit on a desktop tells listeners of touches, but has
// nothing to make them with.
const byHand = (page: Page): Tell => async (type, at) => {
  await page.evaluate(({ type, at }) => {
    type Down = Pick<Touch, 'identifier' | 'target' | 'clientX' | 'clientY'>;
    const state = (globalThis as { fingers?: Map<number, Down> }).fingers ??= new Map<number, Down>();
    const before = new Map(state), changed: Down[] = [];
    for (const [identifier, [clientX, clientY]] of at.entries()) {
      const target = before.get(identifier)?.target ?? document.elementFromPoint(clientX, clientY)!, touch: Down = { identifier, target, clientX, clientY };
      if (type !== 'touchEnd') { if (!before.has(identifier) || type === 'touchMove') changed.push(touch); state.set(identifier, touch); }
    }
    if (type === 'touchEnd') for (const [identifier, touch] of before) if (identifier >= at.length) { changed.push(touch); state.delete(identifier); }
    const target = changed[0]?.target, touches = [...state.values()];
    if (type === 'touchStart') target?.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
    target?.dispatchEvent(Object.assign(new Event(type.toLowerCase(), { bubbles: true, cancelable: true, composed: true }), { touches, targetTouches: touches, changedTouches: changed }));
  }, { type, at });
};
