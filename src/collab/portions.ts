// Taking in a great many changes without holding up anything else: whatever others do meanwhile in a room, or typing and
// painting in a page. After a moment of work it is their turn.
import type { Change } from '../core/edit/change.ts';

const QUICK = 20;                          // milliseconds of work at a time
const MOST = 500;                          // changes to be taken in together, which is quicker than one by one

// `take` gets some of them after the others, and returns false if that is enough. Returns how many milliseconds it was at work.
export async function inPortions(changes: Iterable<Change>, take: (portion: readonly Change[]) => boolean | void): Promise<number> {
  let portion: Change[] = [], size = 1, spent = 0, began = performance.now(), last = began;
  const isEnough = (): boolean => {
    const { length } = portion, goesOn = take(portion) !== false, now = performance.now();
    // What there is to do for a change does not show: it may be about every word of the document.
    size = Math.max(1, Math.min(MOST, Math.floor(length * Math.min(QUICK / Math.max(now - last, 1), 4))));
    [portion, last] = [[], now];
    return !goesOn;
  };
  for (const change of changes) {          // they may be read as they are asked for
    portion.push(change);
    if (portion.length < size) continue;
    if (isEnough()) return spent + last - began;
    if (last - began < QUICK) continue;
    spent += last - began;
    await othersAreDone();
    last = began = performance.now();
  }
  if (portion.length) isEnough();
  return spent + last - began;
}

// In a page that nobody sees there is nobody to wait for, and a timer may take a minute there.
async function othersAreDone(): Promise<void> {
  if (typeof document === 'undefined' || !document.hidden) await new Promise<void>((done) => { setTimeout(done); });
}
