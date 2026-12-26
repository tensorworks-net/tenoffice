// How long documents take in a real browser to open, to be laid out and to be painted, of which slowest.ts found that they are
// slow: `./dev node tools/drawing/slowest.browser.ts <part of a path>[#page]… [--browser firefox] [--runs 3]`. The least of some
// runs, in milliseconds by the clock, for the server does other things as well. Layout is that of all pages.
import { parseArgs } from 'node:util';
import { isBrowser, openBrowser } from '../browser.ts';
import { serve } from '../viewer/server.ts';

const { values: { browser: name, runs }, positionals: wanted } = parseArgs({ allowPositionals: true, options: { browser: { type: 'string', default: 'chromium' }, runs: { type: 'string', default: '3' } } });
if (!isBrowser(name)) throw new Error(`There is no browser ${name}`);
const PARTS = ['opened', 'laidOut', 'painted'] as const, PATIENCE = 120_000;
const viewer = await serve(), browser = await openBrowser(name);
for (const one of wanted) {
  const [file = '', page = '1'] = one.split('#'), times = PARTS.map(() => Infinity);
  let status: string | undefined, pages: string | undefined;
  for (let i = 0; i < Number(runs) && status !== 'failed'; i++) {
    const tab = await browser.newPage();
    try {
      await tab.goto(`${viewer.url}/?${new URLSearchParams({ file, page })}`);
      await tab.waitForFunction(() => ['ready', 'failed'].includes(document.body.dataset.status ?? ''), undefined, { timeout: PATIENCE });
      const state = await tab.evaluate(() => ({ ...document.body.dataset }));
      ({ status, pages } = state);
      PARTS.forEach((part, k) => { times[k] = Math.min(times[k]!, Number(state[part])); });
    } catch (error) { status = String(error).split('\n')[0]; }
    await tab.close();
  }
  console.log(status === 'ready' ? `${times.map((time) => `${Math.round(time)}`.padStart(6)).join('')}  ${one}, ${pages} pages` : `${status}: ${one}`);
}
await browser.close();
await viewer.close();
