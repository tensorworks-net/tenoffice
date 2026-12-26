// How soon a Word document can be read over a slow line, and how much is loaded for it: with the fonts of the web
// (core/fonts/web), before which text is drawn in one of the browser's own.
//
//   ./dev light node test/slow-line.browser.ts [--mbit 4] [--delay 50] [--keep directory for pictures]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { invoice } from '../examples/word/invoice.ts';
import { letter } from '../examples/word/letter.ts';
import { report } from '../examples/word/report.ts';
import { write } from '../src/index.ts';

const { values: { mbit, delay, keep, fonts } } = parseArgs({ options: { mbit: { type: 'string', default: '4' }, delay: { type: 'string', default: '50' }, keep: { type: 'string' },
  fonts: { type: 'string', default: join(homedir(), 'tenoffice/font-pack') } } });
const { outputFiles } = await build({ entryPoints: [join(import.meta.dirname, 'slow-line/page.ts')], bundle: true, splitting: true, format: 'esm', minify: true, write: false, outdir: '/scripts',
  conditions: ['source'], platform: 'browser', target: 'es2024' });
const files = new Map<string, Uint8Array>(outputFiles.map(({ path, contents }) => [path, gzipSync(contents)]));
let sent: { path: string; bytes: number }[] = [], document: Uint8Array = new Uint8Array();
const server = createServer(({ url = '/' }, response) => {
  const font = join(fonts, url.slice('/fonts/'.length)), isFont = url.startsWith('/fonts/') && existsSync(font);
  const packed = files.get(url) ?? (isFont && !/\.woff2?$/.test(url) ? gzipSync(readFileSync(font)) : undefined);
  const data = packed ?? (isFont ? readFileSync(font) : url === '/document.docx' ? document : url === '/' ? Buffer.from('<!doctype html><meta charset=utf-8><body><script type=module src=/scripts/page.js></script>') : undefined);
  if (!data) { response.writeHead(404).end(); return; }
  sent.push({ path: url, bytes: data.length });
  response.writeHead(200, { ...(packed && { 'content-encoding': 'gzip' }), 'content-type': url.endsWith('.js') ? 'text/javascript' : url === '/' ? 'text/html' : 'application/octet-stream' }).end(data);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));

const browser = await chromium.launch();   // with the fonts that the machine has, not those of the lab
// As somebody has written it who has not changed the font since 2007.
const inCalibri = <T>(value: T): T => (typeof value === 'string' ? value.replace(/^Aptos Display$/, 'Calibri Light').replace(/^Aptos$/, 'Calibri') as T
  : Array.isArray(value) ? value.map(inCalibri) as T : value && typeof value === 'object' && !ArrayBuffer.isView(value) ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, inCalibri(one)])) as T : value);
for (const [name, content] of Object.entries({ letter, 'letter in Calibri': inCalibri(letter), invoice, report: report() })) {
  document = await write(content);
  sent = [];
  const page = await browser.newPage(), session = await page.context().newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.emulateNetworkConditions', { offline: false, latency: Number(delay), downloadThroughput: (Number(mbit) * 1e6) / 8, uploadThroughput: 1e6 / 8 });
  page.on('pageerror', (error) => { console.log(`${name}: ${error.stack}`); });
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  const { times, rounds, lines, moved } = await (await page.waitForFunction('globalThis.done', undefined, { timeout: 60_000 })).jsonValue() as
    { times: Record<string, number>; rounds: number; lines: number; moved: readonly string[] };
  const sum = (match: (path: string) => boolean): string => {
    const those = sent.filter(({ path }) => match(path));
    return `${(those.reduce((all, { bytes }) => all + bytes, 0) / 1000).toFixed(1)} KB in ${those.length}`;
  };
  console.log(`${name}: ${Object.entries(times).map(([what, time]) => `${what} after ${(time / 1000).toFixed(2)} s`).join(', ')}; ${moved.length} of ${lines} lines moved${moved.length ? ` (${moved.slice(0, 3).join('; ')})` : ''}, in ${rounds} rounds`);
  console.log(`  scripts ${sum((path) => path.endsWith('.js'))}, list of fonts ${sum((path) => path.endsWith('index.json'))}, fonts ${sum((path) => path.startsWith('/fonts/') && !path.endsWith('index.json'))}, document ${sum((path) => path === '/document.docx')}`);
  console.log(sent.filter(({ path }) => path.startsWith('/fonts/')).map(({ path, bytes }) => `    ${(bytes / 1000).toFixed(1).padStart(6)}  ${path}`).join('\n'));
  if (keep) {
    const pictures = await page.evaluate(() => (globalThis as unknown as { pictures: string[] }).pictures);
    for (const [i, picture] of pictures.entries()) writeFileSync(join(keep, `${name.replaceAll(' ', '-')}-${i ? 'in-its-fonts' : 'before'}.png`), Buffer.from(picture.slice(picture.indexOf(',') + 1), 'base64'));
  }
  await page.close();
}
await browser.close();
server.close();
