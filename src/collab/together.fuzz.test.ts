// People who write while everything goes wrong: the server is killed, pages disappear, networks are gone for a while, the
// history is begun anew. In the end everybody has the same, nothing that was said to be saved is missing, nothing that was
// kept in a browser is missing, nothing is there twice, and what was pasted at once is there as a whole.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Link } from './link.ts';
import { Browser, Disk, inSmallPieces, Server, textOf, write, type Page } from './testing.ts';
import type { TextSelection } from '../core/text/edit/selection.ts';

const RUNS = Number(process.env['FUZZ'] ?? 12), FIRST = Number(process.env['SEED'] ?? 1);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function dice(seed: number): () => number {
  let state = seed * 2654435761 >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

const wordsIn = (text: string): string[] => [...text.matchAll(/<\d+>/g)].map(([word]) => word);

interface Open { readonly link: Link<Page, TextSelection>; readonly kill: () => void; readonly browser: Browser }

async function session(seed: number): Promise<void> {
  const random = dice(seed), below = (count: number): number => Math.floor(random() * count), pick = <T>(all: readonly T[]): T => all[below(all.length)]!;
  vi.spyOn(Math, 'random').mockImplementation(random);
  // Some have work to do that takes long, so it is done in portions.
  const documents = inSmallPieces<TextSelection>(pick([1, 2, 2000])), slowness = pick([0, 0, 8]), clock = performance.now.bind(performance);
  let worked = 0;
  if (slowness) vi.spyOn(performance, 'now').mockImplementation(() => clock() + (worked += below(slowness)));
  const server = new Server({ ...documents, every: pick([0, 5, 50]), longest: pick([20, 1e6]) }, new Disk(random));
  const browsers = ['ann', 'bob', 'carl'].map((person) => new Browser(server, person));
  const pages: Open[] = [], undone = new Set<string>(), safe = new Set<string>(), written = new Map<Link<Page, TextSelection>, Set<string>>();
  const pasted: string[][] = [];
  let words = 0;
  const open = async (browser: Browser): Promise<void> => {
    const page = await browser.page(documents);
    pages.push({ ...page, browser });
    written.set(page.link, new Set());
  };
  // Not longer than a second, for whatever it is may be waiting for a server that is not there.
  const during = async (promise: Promise<unknown>): Promise<void> => {
    let isDone = false;
    void promise.catch(() => {}).finally(() => { isDone = true; });
    for (let time = 0; !isDone && time < 1000; time += 2) await vi.advanceTimersByTimeAsync(2);
  };
  // What a page has written so far is safe if it says so.
  const look = ({ link }: Open): void => {
    const { editor, unsaved } = link.state;
    if (!editor || unsaved) return;
    for (const word of written.get(link)!) safe.add(word);
    written.get(link)!.clear();
  };

  for (const browser of browsers) await during(open(browser));
  await vi.advanceTimersByTimeAsync(100);
  for (let step = 0; step < 150; step++) {
    const roll = random(), page = pages.length ? pick(pages) : undefined, browser = pick(browsers);
    if (roll < 0.6 && page?.link.editor) {
      const { link } = page, word = `<${++words}>`, text = textOf(link.editor);
      const between = Array.from({ length: text.length + 1 }, (_, i) => i).filter((i) => !/<\d*$/.test(text.slice(0, i))), at = pick(between);
      if (random() < 0.1) {
        link.editor!.undo();
        for (const word of wordsIn(text)) if (!textOf(link.editor).includes(word)) undone.add(word);
      }
      else if (random() < 0.1) link.editor!.apply({ path: ['list'], at: 0, remove: 0, insert: [word] });
      else if (random() < 0.1) {
        const all = [word, ...Array.from({ length: 20 + below(40) }, () => `<${++words}>`)];
        link.editor!.apply({ path: ['body'], delta: [...(at ? [{ retain: at }] : []), ...all.map((insert, i) => ({ insert, props: { size: 10 + i } }))] });
        pasted.push(all);
        for (const word of all) written.get(link)!.add(word);
      } else {
        write(link, at, word);
        written.get(link)!.add(word);
      }
    } else if (roll < 0.66 && page) {
      if (random() < 0.5) {
        const { link } = page, own = written.get(link)!;
        await during(link.flush());
        if (link.state.isKept && link.editor) for (const word of own) safe.add(word); // whatever happens now
      }
      page.kill();
      pages.splice(pages.indexOf(page), 1);
    } else if (roll < 0.7 && page) {
      pages.splice(pages.indexOf(page), 1);
      const { link } = page;
      await during(link.close());
      if (link.state.isKept && link.editor) for (const word of written.get(link)!) safe.add(word);
    } else if (roll < 0.78 && pages.length < 5) await during(open(browser));
    else if (roll < 0.82) browser.cut();
    else if (roll < 0.88) browser.isOffline = false;
    else if (roll < 0.91) server.kill();
    else if (roll < 0.97) server.start();
    else if (server.room) await during(server.room.shorten());
    if (random() < 0.5) await vi.advanceTimersByTimeAsync(pick([1, 3, 10, 100, 2000]));
    pages.forEach(look);
  }

  // Everything works again, and somebody opens the document in each browser and waits.
  server.start();
  for (const browser of browsers) {
    browser.isOffline = false;
    await during(open(browser));
  }
  for (const { link } of pages) link.retry();
  await vi.advanceTimersByTimeAsync(400_000);
  const texts = pages.map(({ link }) => textOf(link.editor)), lists = pages.map(({ link }) => link.editor!.document.list);
  expect(pages.map(({ link }) => link.state.unsaved)).toEqual(pages.map(() => 0));
  expect(new Set(texts).size).toBe(1);
  expect(new Set(lists.map((list) => JSON.stringify(list))).size).toBe(1);
  expect(server.refused).toEqual([]);
  expect(browsers.flatMap(({ lost }) => lost)).toEqual([]);

  const [text] = texts;
  const missing = [...safe].filter((word) => !text!.includes(word) && !undone.has(word));
  const twice = wordsIn(text!).filter((word, i, all) => all.indexOf(word) !== i);
  const torn = pasted.filter((all) => new Set(all.map((word) => text!.includes(word))).size > 1);
  expect({ missing, twice, torn }).toEqual({ missing: [], twice: [], torn: [] });

  // And that is what is in the storage.
  server.kill();
  server.start();
  const opening = server.open();
  await vi.advanceTimersByTimeAsync(1000);
  expect(textOf(await opening)).toBe(text);
  for (const { kill } of pages) kill();
}

test(`${RUNS} sessions in which everything goes wrong`, { timeout: 600_000 }, async () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    vi.clearAllTimers(); // of those before, whose pages would go on for ever
    vi.restoreAllMocks();
    try {
      await session(seed);
    } catch (error) {
      throw new Error(`SEED=${seed} FUZZ=1: ${String(error).slice(0, 1500)}`, { cause: error });
    }
  }
});
