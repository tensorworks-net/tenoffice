// What is opened is seen once, and nothing in it moves from then on.
import type { Trying } from '../ui.browser.ts';

export async function opens({ page, check }: Trying): Promise<void> {
  await page.evaluate(`(async () => {
    const { app } = globalThis, seen = globalThis.arrived = { moves: [], frames: 0 }, last = new Map();
    let isOver = false;
    const look = () => {
      const root = document.querySelector('.to-office');
      if (root && getComputedStyle(root).visibility === 'visible') {
        seen.frames++;
        for (const element of root.querySelectorAll('.to-top, .to-row, .to-main, .to-main > *, .to-view, .to-below, .to-foot, .to-top .to-b, .to-tab')) {
          const { x, y, width, height } = element.getBoundingClientRect(), place = [x, y, width, height].map(Math.round).join(' '), was = last.get(element);
          if (was === undefined ? seen.frames > 1 : was !== place) seen.moves.push(element.className + ' ' + was + ' -> ' + place);
          last.set(element, place);
        }
      }
      if (!isOver) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    await app.open();
    await new Promise((done) => setTimeout(done, 600));
    isOver = true;
  })()`);
  await check('nothing moves once it is seen', [[], true], '[globalThis.arrived.moves, globalThis.arrived.frames > 3]');
}
