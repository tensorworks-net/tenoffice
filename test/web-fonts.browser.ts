// Whether a browser, in a window and in a worker, draws with the fonts for the web (tools/fonts/pack.ts) what we measured:
// words of many languages, each in the fonts that `fonts.families` names for it, once they have come.
//
//   ./dev node test/web-fonts.browser.ts [~/tenoffice/font-pack] [--families Calibri,Arial] [--words a→b,Příliš] [--browser firefox (or webkit)]
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { chromium, firefox, webkit } from 'playwright';
import { isBrowser } from '../tools/browser.ts';

const { values: options, positionals: [pack = join(homedir(), 'tenoffice/font-pack')] } = parseArgs({ allowPositionals: true, options: { families: { type: 'string' }, words: { type: 'string' }, browser: { type: 'string', default: 'chromium' } } });
if (!isBrowser(options.browser)) throw new Error(`There is no browser ${options.browser}`);
const FAMILIES = options.families?.split(',') ?? ['Calibri', 'Cambria', 'Times New Roman', 'Arial', 'Courier New', 'Georgia', 'Open Sans', 'Century Gothic', 'MS Mincho', 'Yu Gothic', 'Malgun Gothic', 'Microsoft YaHei'];
const WORDS = options.words?.split(',') ?? ['office', 'AVATAR', 'Wolves,', '1,234.56', '“Quoted”', 'Straße', 'naïve', 'Příliš', 'Đặng', 'Ελληνικά', 'Привет', 'שלום', 'السلام', 'क्षत्रिय', 'ภาษาไทย', '日本語', '한국어', '中文',
  'a→b', '½ × 3', '≤ ∑', '☎', 'x²'];
const CODE = `
import { cssFont } from ${JSON.stringify(join(import.meta.dirname, '../src/core/paint/canvas/text.ts'))};
import { webFonts } from ${JSON.stringify(join(import.meta.dirname, '../src/core/fonts/web/index.ts'))};
globalThis.measure = async ({ families, words, address }) => {
  const web = await webFonts(address + '/fonts/', { likeOffice: false }), context = new OffscreenCanvas(1, 1).getContext('2d'), start = performance.now();
  const jobs = families.flatMap((family) => [false, true].flatMap((bold) => words.map((text) => ({ text, font: { family, size: 20, bold } }))));
  const widths = () => jobs.map(({ text, font }) => web.fonts.width(text, font, { features: ['-liga', '-clig'], rtl: /[\\u0590-\\u06ff]/.test(text) }));
  const before = widths();
  let rounds = 0;
  while (await web.load()) { widths(); rounds++; }
  const time = performance.now() - start, after = widths();
  return { rounds, time, answers: jobs.map(({ text, font }, i) => {
    context.textRendering = 'geometricPrecision';
    context.font = cssFont(font, web.fonts, text);
    context.direction = /[\\u0590-\\u06ff]/.test(text) ? 'rtl' : 'ltr';
    context.letterSpacing = '0.00001px';   // turns ligatures off, as painting does
    return { text, font: context.font, before: before[i], after: after[i], drawn: context.measureText(web.fonts.written(text, font, { features: ['-liga', '-clig'] })).width };
  }) };
};
if (!globalThis.document) globalThis.onmessage = async ({ data }) => {
  try { postMessage(await measure(data)); } catch (error) { postMessage({ error: String(error) }); }
};
`;
const { outputFiles } = await build({ stdin: { contents: CODE, resolveDir: import.meta.dirname, loader: 'ts' }, bundle: true, format: 'esm', write: false });
let bytes = 0, files = 0;
const server = createServer(({ url = '/' }, response) => {
  if (url === '/script.js') response.setHeader('content-type', 'text/javascript').end(outputFiles[0]!.text);
  else if (url.startsWith('/fonts/')) {
    const data = readFileSync(join(pack, url.slice(7)));
    bytes += data.length;
    files++;
    response.setHeader('cache-control', url.endsWith('index.json') ? 'no-cache' : 'max-age=31536000, immutable').end(data);
  } else response.setHeader('content-type', 'text/html').end('<!doctype html><script type="module" src="/script.js"></script>');
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, input = { families: FAMILIES, words: WORDS, address };
// With the fonts of the system, not the lab's: what is measured has to come from the pack.
const browser = await { chromium, firefox, webkit }[options.browser].launch(), tab = await browser.newPage();
await tab.goto(address);
await tab.waitForFunction(() => 'measure' in globalThis);

interface Answer { readonly rounds: number; readonly time: number; readonly error?: string;
  readonly answers: readonly { readonly text: string; readonly font: string; readonly before: number; readonly after: number; readonly drawn: number }[] }
type Input = typeof input;
const found: Readonly<Record<string, Answer>> = {
  window: await tab.evaluate((data) => (globalThis as unknown as { measure(data: Input): Promise<Answer> }).measure(data), input),
  worker: await tab.evaluate((data) => new Promise<Answer>((resolve) => {
    const worker = new Worker('/script.js', { type: 'module' });
    worker.onmessage = (event) => resolve(event.data as Answer);
    worker.postMessage(data);
  }), input),
};
for (const [where, { rounds, time, answers, error }] of Object.entries(found)) {
  if (error) { console.log(`${where}: ${error}`); process.exitCode = 1; continue; }
  const bad = answers.filter(({ after, drawn }) => Math.abs(after - drawn) > (options.browser === 'chromium' ? 0.03 : 0.1)), moved = answers.filter(({ before, after }) => Math.abs(before - after) > 0.03);
  console.log(`${where}: ${answers.length - bad.length} of ${answers.length} drawn as wide as measured, after ${rounds} rounds and ${time.toFixed(0)} ms; ${answers.length - moved.length} were as wide before the fonts came`);
  for (const { text, font, after, drawn } of bad.slice(0, 25)) console.log(`   ${text} in ${font}: ${drawn.toFixed(2)}, not ${after.toFixed(2)}`);
  if (bad.length) process.exitCode = 1;
}
console.log(`${files} files, ${(bytes / 1024).toFixed(0)} KB`);
await browser.close();
server.close();
