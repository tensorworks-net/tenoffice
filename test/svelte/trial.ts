// What the trials of examples/svelte have in common. test/svelte.browser.ts starts the applications and gives each trial what is in `Trial`.
import type { Page } from 'playwright';
import type { BrowserName } from '../../tools/browser.ts';

export interface Trial {
  readonly name: string;                   // 'vite, built'
  readonly browser: BrowserName;
  readonly profile: boolean;
  check(what: string, isRight: boolean, seen?: unknown): void;
  say(what: string): void;
  open(file?: string): Promise<Page>;      // with one of the files that the application has, or without any
  picture(page: Page, what: string): Promise<void>;
}

// WebKit tells of a click later than of a key that is pressed right after it, which nobody can.
export async function click(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.click(x, y);
  await page.waitForTimeout(100);
}

// What an input method does, step by step; only Chromium can be made to. The others get what comes of it, as from a list of symbols.
export async function compose(page: Page, { browser }: Trial, steps: readonly string[], result: string, before?: () => Promise<void>): Promise<void> {
  if (browser !== 'chromium') {
    await page.keyboard.insertText(result);
    return page.waitForTimeout(200);       // WebKit has it wait in another queue than the keys that come next
  }
  const devtools = await page.context().newCDPSession(page);
  for (const text of steps) await devtools.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  await before?.();
  await devtools.send('Input.insertText', { text: result });
  await devtools.detach();
}

// Scrolls by so many pixels in each of some frames, and says how long they took.
export const scroll = (page: Page, step: number, count: number): Promise<{ median: number; longest: number; end: number; canvases: number }> => page.evaluate(async ([step, count]) => {
  const element = document.querySelector('.window')!, times: number[] = [];
  let canvases = 0, last = await new Promise<number>(requestAnimationFrame);
  for (let i = 0; i < count; i++) {
    element.scrollTop += step;
    const now = await new Promise<number>(requestAnimationFrame);
    times.push(now - last);
    last = now;
    canvases = Math.max(canvases, document.querySelectorAll('canvas').length);
  }
  times.sort((a, b) => a - b);
  return { median: Math.round(times[count >> 1]!), longest: Math.round(times.at(-1)!), end: Math.round(element.scrollTop), canvases };
}, [step, count] as const);

// With --profile it says as well in which functions the time went, best where they have their names: --steps dev.
export async function profiled<T>({ profile, browser, say }: Trial, page: Page, work: () => Promise<T>): Promise<T> {
  if (!profile || browser !== 'chromium') return work();
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Profiler.enable');
  await devtools.send('Profiler.start');
  const result = await work(), { profile: { nodes, samples = [], timeDeltas = [] } } = await devtools.send('Profiler.stop');
  const own = new Map<number, number>(), parents = new Map(nodes.flatMap(({ id, children = [] }) => children.map((child) => [child, id] as const)));
  samples.forEach((id, i) => { own.set(id, (own.get(id) ?? 0) + timeDeltas[i]!); });
  const named = new Map(nodes.map(({ id, callFrame: { functionName, url, lineNumber } }) => [id, `${functionName || '-'} ${url.split('/').at(-1)!.split('?')[0]}:${lineNumber + 1}`]));
  const times = new Map<string, [total: number, self: number]>();
  for (const [id, time] of own) {
    const seen = new Set<string>();
    for (let at: number | undefined = id; at !== undefined; at = parents.get(at)) {
      const name = named.get(at)!, entry = times.get(name) ?? [0, 0];
      if (seen.has(name)) continue;
      seen.add(name);
      times.set(name, [entry[0] + time, entry[1] + (at === id ? time : 0)]);
    }
  }
  for (const by of [0, 1] as const) say(`       ${by ? 'by itself' : 'with all it calls'}\n${[...times].toSorted(([, a], [, b]) => b[by] - a[by]).slice(0, 40).map(([name, time]) => `${String(Math.round(time[by] / 1000)).padStart(7)} ms ${name}`).join('\n')}`);
  return result;
}
