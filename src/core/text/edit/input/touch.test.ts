import { expect, test } from 'vitest';
import { pinchOf, Touches, type Finger, type Phase, type TouchUser } from './touch.ts';

const finger = (x: number, y = 0, id = 1): Finger => ({ id, x, y });

// Says what was told, one word after the other. What is at 100 and beyond can be dragged.
function someone(more: Partial<TouchUser> = {}) {
  const said: string[] = [], waiting = new Set<() => void>();
  const touches = new Touches({
    grabs: ({ x }) => x >= 100, press: ({ x }, phase, clicks, by) => { said.push(`${by} ${phase} ${x}${clicks > 1 ? ` ×${clicks}` : ''}`); },
    held: ({ x }) => { said.push(`menu ${x}`); }, cancel: () => { said.push('cancel'); },
    wait: (then) => { waiting.add(then); return () => { waiting.delete(then); }; }, ...more,
  });
  return { touches, told: () => said.splice(0), hold: () => { for (const then of waiting) then(); waiting.clear(); }, waiting };
}

test('a tap is a click, and another one soon after it the second', () => {
  const { touches, told, waiting } = someone();
  for (const time of [0, 200, 1000]) {
    expect(touches.down([finger(10)], time)).toBe(false); // it might scroll
    expect(touches.move([finger(14)])).toBe(false);
    expect(touches.up([], time + 50)).toBe(true); // or the browser would click as well
  }
  expect(told()).toEqual(['tap down 10', 'tap up 10', 'tap down 10 ×2', 'tap up 10 ×2', 'tap down 10', 'tap up 10']);
  expect(waiting.size).toBe(0);
});

test('a finger scrolls, unless something is under it that it can drag', () => {
  const { touches, told, waiting } = someone();
  touches.down([finger(10)], 0);
  expect([touches.move([finger(10, 40)]), touches.move([finger(10, 80)]), touches.up([], 300)]).toEqual([false, false, false]);
  expect([told(), waiting.size]).toEqual([[], 0]);
  expect([touches.down([finger(100)], 400), touches.move([finger(105)]), touches.move([finger(120)]), touches.move([finger(130)]), touches.up([], 600)]).toEqual([true, true, true, true, true]);
  expect(told()).toEqual(['drag down 100', 'drag drag 120', 'drag drag 130', 'drag up 130']);
});

test('who holds a finger still takes a word, and gets a menu or goes on dragging', () => {
  const { touches, told, hold } = someone();
  touches.down([finger(10)], 0);
  hold();
  expect(touches.move([finger(13)])).toBe(true);
  touches.up([], 700);
  expect(told()).toEqual(['hold down 10 ×2', 'hold up 10 ×2', 'menu 10']);
  touches.down([finger(10)], 1000);
  hold();
  expect(touches.move([finger(50)])).toBe(true); // so that the browser does not scroll any more
  touches.up([], 1800);
  expect(told()).toEqual(['hold down 10 ×2', 'hold drag 50 ×2', 'hold up 50 ×2']);
});

test('a pen begins at once, and a hand beside it is nobody', () => {
  const { touches, told } = someone();
  expect(touches.down([finger(10)], 0, true)).toBe(true);
  touches.move([finger(20)]);
  expect(touches.down([finger(20), finger(400, 300, 2)], 100)).toBe(true);
  touches.move([finger(30), finger(400, 300, 2)]);
  touches.up([finger(400, 300, 2)], 200);
  expect(told()).toEqual(['pen down 10', 'pen drag 20', 'pen drag 30', 'pen up 30']);
  touches.down([finger(10)], 1000, true);
  touches.up([], 1600);
  expect(told()).toEqual(['pen down 10', 'pen up 10', 'menu 10']);
});

test('two fingers are asked for, and call off what one of them has begun', () => {
  const seen: string[] = [], pinch = (phase: Phase, [a, b]: readonly Finger[], [c, d]: readonly Finger[]) => { seen.push(`${phase} ${a!.x} ${b!.x} → ${c!.x} ${d!.x}`); return a!.x >= 100; };
  const { touches, told } = someone({ pinch });
  touches.down([finger(100)], 0);
  touches.move([finger(150)]);
  expect(touches.down([finger(150), finger(200, 0, 2)], 100)).toBe(true);
  expect(told()).toEqual(['drag down 100', 'drag drag 150', 'cancel']);
  touches.move([finger(300, 0, 2), finger(140)]); // in whichever order
  touches.up([finger(140)], 200);
  expect(touches.move([finger(180)])).toBe(false); // the one that is left
  expect(seen).toEqual(['down 150 200 → 150 200', 'drag 150 200 → 140 300', 'up 150 200 → 140 300']);
  expect(touches.down([finger(10), finger(50, 0, 2)], 1000)).toBe(false); // nobody wants them
  expect([touches.move([finger(20), finger(60, 0, 2)]), touches.up([], 1100), told()]).toEqual([false, false, []]);
});

test('when the browser takes over nothing comes of it', () => {
  const { touches, told, waiting } = someone();
  touches.down([finger(100)], 0);
  touches.cancel();
  expect([touches.up([], 100), told(), waiting.size]).toEqual([false, [], 0]);
  touches.down([finger(100)], 200);
  touches.move([finger(150)]);
  touches.cancel();
  expect([touches.up([], 300), told()]).toEqual([false, ['drag down 100', 'drag drag 150', 'cancel']]);
});

test('two fingers size, turn and move', () => {
  const { about, by, scale, degrees } = pinchOf([[0, 0], [10, 0]], [[20, 0], [20, 30]]);
  expect([about, by, scale, Math.round(degrees)]).toEqual([[5, 0], [15, 15], 3, 90]);
  expect(pinchOf([[1, 1], [1, 1]], [[0, 0], [5, 5]]).scale).toBe(1);
});
