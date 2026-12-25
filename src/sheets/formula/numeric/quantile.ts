// Turns distributions around: where is the share p reached?

// The place between two others where a growing function has a value. Newton's steps where they help, halving where not.
export function solveFor(value: number, share: (x: number) => number, density: ((x: number) => number) | undefined, low: number, high: number, start = (low + high) / 2): number {
  let x = start;
  for (let i = 0; i < 400; i++) {
    const error = share(x) - value;
    if (error === 0) return x;
    if (error > 0) high = x;
    else low = x;
    let next = density ? x - error / density(x) : NaN;
    if (!(next > low && next < high)) next = (low + high) / 2;
    if (next === x || high - low <= Math.abs(x) * 2 ** -52) return x;
    x = next;
  }
  return x;
}

// For distributions that begin at 0 and have no end. Give `below` for a share counted from below, or `above` from the end:
// a small share is only exact from its own side.
export function solveFromZero(p: number, fromEnd: boolean, shares: (x: number) => { readonly lower: number; readonly upper: number }, density: (x: number) => number, start: number): number {
  if (fromEnd ? p === 1 : p === 0) return 0;
  const share = (x: number): number => (fromEnd ? -shares(x).upper : shares(x).lower);
  const value = fromEnd ? -p : p;
  let high = start || 1;
  while (share(high) < value && high < 1e300) high *= 2;
  let low = high / 2;
  while (share(low) > value && low > 1e-300) {
    high = low;
    low /= 2;
  }
  return solveFor(value, share, density, low, high);
}
