// The processor time that something takes, in milliseconds: the least of several runs. The server is shared, so the time
// on the clock says little, and processor time varies with the load too: compare with `reference`, from the same run.
export function time(work: () => unknown, times = 5): number {
  let best = Infinity;
  for (let i = 0; i < times; i++) {
    const start = process.cpuUsage();
    work();
    best = Math.min(best, process.cpuUsage(start).user / 1000);
  }
  return best;
}

// The same of what has to be waited for.
export async function timeOf(work: () => Promise<unknown>, times = 5): Promise<number> {
  let best = Infinity;
  for (let i = 0; i < times; i++) {
    const start = process.cpuUsage();
    await work();
    best = Math.min(best, process.cpuUsage(start).user / 1000);
  }
  return best;
}

// Plain work that never changes: 100 MB of bytes, one after the other.
export function reference(): number {
  const bytes = new Uint8Array(100e6).fill(1);
  return time(() => {
    let sum = 0;
    for (let i = 0; i < bytes.length; i++) sum = (sum + bytes[i]!) | 0;
    return sum;
  });
}
