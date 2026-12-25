// Chance that is the same every time, for tests that try things at random.
export type Dice = (below: number) => number;

export function dice(seed: number): Dice {
  return (below) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}

export const pick = <T>(roll: Dice, items: readonly T[]): T => items[roll(items.length)]!;
