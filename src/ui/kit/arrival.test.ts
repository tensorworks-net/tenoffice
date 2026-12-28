import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { WebFonts } from '../../core/fonts/web.ts';
import { Arrival } from './arrival.ts';

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });

const web = { isWaiting: true } as { isWaiting?: boolean } & WebFonts;
// A view that paints when it is time to, and how often it has.
function view() {
  const painted = vi.fn(async () => {}), over = vi.fn();
  const show = (): Promise<void> | undefined => (arrival.isTimeFor(web) ? painted() : undefined), arrival: Arrival = new Arrival(show);
  void arrival.promise.then(over);
  return { arrival, show, painted, over };
}

test('nothing is painted before its fonts are there, and after that once', async () => {
  web.isWaiting = true;
  const { arrival, show, painted, over } = view();
  void show();
  expect(painted).not.toHaveBeenCalled();
  web.isWaiting = false;                   // they have come, and it is laid out with them
  arrival.end(show());
  expect(painted).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => { expect(over).toHaveBeenCalled(); });
  vi.runAllTimers();
  expect(painted).toHaveBeenCalledTimes(1);
});

test('fonts that do not come are done without, at once if that is known and else after a while', async () => {
  web.isWaiting = true;
  const known = view();
  void known.show();
  known.arrival.end();
  expect(known.painted).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => { expect(known.over).toHaveBeenCalled(); });

  const slow = view();
  void slow.show();
  vi.advanceTimersByTime(399);
  expect(slow.painted).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(slow.painted).toHaveBeenCalledTimes(1);
  expect(slow.arrival.isOver).toBe(false); // they may still come
  void slow.show();
  expect(slow.painted).toHaveBeenCalledTimes(2);
});

test('fonts that cannot say what is missing are painted with as they are, and one that is stopped paints nothing', () => {
  delete web.isWaiting;
  const plain = view();
  void plain.show();
  expect(plain.painted).toHaveBeenCalledTimes(1);
  web.isWaiting = true;
  const stopped = view();
  void stopped.show();
  stopped.arrival.stop();
  vi.runAllTimers();
  stopped.arrival.end();                   // they come after all
  expect(stopped.painted).not.toHaveBeenCalled();
});
