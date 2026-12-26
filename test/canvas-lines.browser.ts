// Whether lines break in a browser that measures with its own fonts (canvasFonts) where they do with the files of the same
// fonts (fileFonts): documents of Word laid out in both.
//
//   ./dev small node test/canvas-lines.browser.ts [--sample 100] [--browser firefox] [--show 20] [part of a path…]
//
// says for each browser how many lines begin at the same letters, which words are not as wide and in which fonts, and how
// high lines are. In the lab every name of a font leads to some font, so the browser is given the lab's fonts by their own names.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { chromium, firefox, webkit } from 'playwright';
import { fontsFor } from '../src/core/fonts/document-fonts.ts';
import type { TextOptions } from '../src/core/fonts/fonts.ts';
import type { Font } from '../src/core/paint/scene.ts';
import { isBrowser, launchOptions } from '../tools/browser.ts';
import { sample } from '../tools/compare/sample.ts';
import { findDocuments, readDocument } from '../tools/documents.ts';
import { labFonts, root } from '../tools/lab-fonts.ts';
import { linesOf, type LineList } from './canvas-lines.ts';
import type { WordDocument } from '../src/word/model.ts';

const { values, positionals: names } = parseArgs({ allowPositionals: true, options: {
  sample: { type: 'string', default: '100' }, browser: { type: 'string', multiple: true, default: ['chromium', 'firefox', 'webkit'] }, show: { type: 'string', default: '10' },
} });
const LAB = join(homedir(), 'tenoffice'), SHOWN = Number(values.show), PATIENCE = 60_000;
const files = labFonts({ likeOffice: true, lineMeasures: 'windows', substitutes: {}, fallbacks: [] });
const documents = names.length ? (await Promise.all(names.map(findDocuments))).flatMap((found) => found.slice(0, 5))
  : (await sample('word', Number(values.sample))).map(({ path, password }) => ({ path: join(LAB, 'corpus', path), password }));

// ---- as with files ----

interface Known { readonly path: string; readonly data: Uint8Array; readonly name: string; readonly lines: LineList }
const known: Known[] = [];
for (const { path, password } of documents) {
  if (password) continue;
  try {
    const { document } = await readDocument({ path }), own = document as WordDocument;
    known.push({ path, name: path.split('/').at(-1)!, data: new Uint8Array(readFileSync(path)), lines: await linesOf(own, fontsFor(own, files)) });
  } catch (error) { console.log(`not even with files: ${path}: ${String(error).slice(0, 100)}`); }
}

// ---- in a browser ----

const { outputFiles } = await build({ entryPoints: [join(import.meta.dirname, 'canvas-lines.ts')], bundle: true, format: 'iife', globalName: 'lines', write: false });
const script = outputFiles[0]!.text;
const server = createServer(({ url = '/' }, response) => {
  if (url === '/script.js') response.setHeader('content-type', 'text/javascript').end(script);
  else if (url.startsWith('/file/')) response.end(known[Number(url.slice(6))]!.data);
  else response.setHeader('content-type', 'text/html; charset=utf-8').end('<!doctype html><script src="/script.js"></script>');
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const own = mkdtempSync(join(tmpdir(), 'canvas-lines-')), config = join(own, 'fonts.conf');
writeFileSync(config, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>${root}</dir><cachedir>${LAB}/cache/fontconfig-plain</cachedir></fontconfig>`);

interface Page { open(index: number, name: string): Promise<LineList>; measure(index: number, words: readonly Word[]): readonly number[] }
interface Word { readonly text: string; readonly font: Font; readonly options: TextOptions }
const tally = (counts: Map<string, number>, key: string, by = 1): void => { counts.set(key, (counts.get(key) ?? 0) + by); };
const scriptOf = (text: string): string => (/[\u0590-\u05ff]/.test(text) ? 'Hebrew' : /[\u0600-\u07ff\ufb50-\ufeff]/.test(text) ? 'Arabic' : /[\u3000-\u9fff\uac00-\ud7a3\uff00-\uffef]/.test(text) ? 'East Asian'
  : /[\u0900-\u109f\u1780-\u17ff]/.test(text) ? 'Indic, Thai…' : /[^\0-\u024f\u2010-\u2026]/.test(text) ? 'other letters and signs' : 'Latin');

for (const name of values.browser.filter(isBrowser)) {
  const options = launchOptions(name), browser = await { chromium, firefox, webkit }[name].launch({ ...options, env: { ...options.env as Record<string, string>, FONTCONFIG_FILE: config } });
  let tab = await browser.newPage(), same = 0, all = 0, pages = 0, samePages = 0, whole = 0, seen = 0, words = 0, off = 0;
  const wrong: string[] = [], byFont = new Map<string, number>(), examples = new Map<string, string>(), heights = new Map<string, number>();
  await tab.goto(address);
  for (const [i, { name: file, path, lines }] of known.entries()) {
    try {
      const theirs = await Promise.race([tab.evaluate(([at, called]) => (globalThis as unknown as { lines: Page }).lines.open(at, called), [i, file] as const),
        new Promise<never>((_, reject) => { setTimeout(() => reject(new Error('too long')), PATIENCE).unref(); })]);
      const starts = new Set(theirs.lines.map(({ at }) => at)), kept = lines.lines.filter(({ at }) => starts.has(at)).length;
      seen++; same += kept; all += lines.lines.length; pages++;
      if (theirs.pages === lines.pages) samePages++;
      if (kept === lines.lines.length) whole++;
      const asked = [...new Map(lines.lines.flatMap(({ words: each }) => each.map((word) => [JSON.stringify(word), word] as const))).values()].slice(0, 5000);
      const widths = await tab.evaluate(([at, list]) => (globalThis as unknown as { lines: Page }).lines.measure(at, list), [i, asked] as const);
      const { document } = await readDocument({ path }), fonts = fontsFor(document as WordDocument, files);
      for (const [w, { text, font, options: how }] of asked.entries()) {
        const width = fonts.width(text, font, how), by = widths[w]! - width;
        words++;
        if (Math.abs(by) < 0.005 * width + 0.01) continue;
        off++;
        const key = `${font.family}${font.bold ? ' bold' : ''}${font.italic ? ' italic' : ''} (${fonts.resolve(font.family)}), ${scriptOf(text)}${how.features?.length ? `, ${how.features.join()}` : ''}`;
        tally(byFont, key);
        if (!examples.has(key)) examples.set(key, `“${text.slice(0, 30)}” ${widths[w]!.toFixed(2)} for ${width.toFixed(2)}`);
      }
      for (const [j, { height, at }] of lines.lines.entries()) {
        const other = theirs.lines[j];
        if (other?.at === at && Math.abs(other.height - height) > 0.02) tally(heights, `${lines.lines[j]!.words[0]?.font.family} ${(other.height / height).toFixed(3)}`);
      }
      const first = lines.lines.find(({ at }) => !starts.has(at));
      const at = first ? lines.lines.indexOf(first) : 0, near = first ? lines.lines.slice(Math.max(0, at - 1), at + 1).flatMap(({ words: each }) => each) : [];
      const there = near.length ? await tab.evaluate(([place, list]) => (globalThis as unknown as { lines: Page }).lines.measure(place, list), [i, near] as const) : [];
      const why = near.flatMap(({ text, font, options: how }, w) => { const width = fonts.width(text, font, how); return Math.abs(there[w]! - width) > 0.02 ? [`“${text.slice(0, 40)}” ${there[w]!.toFixed(2)} for ${width.toFixed(2)}`] : []; });
      if (first) wrong.push(`${String(lines.lines.length - kept).padStart(5)} of ${lines.lines.length} lines  ${path.replace(`${LAB}/corpus/`, '')}: “${first.words.map(({ text }) => text).join('').slice(0, 50)}” in ${first.words[0]?.font.family}; ${why.slice(0, 3).join(', ')}`);
    } catch (error) {
      console.log(`${name} fails with ${path}: ${String(error).split('\n')[0]!.slice(0, 160)}`);
      await tab.close().catch(() => {});
      tab = await browser.newPage();
      await tab.goto(address);
    }
  }
  await browser.close();
  console.log(`${name}: ${seen} documents; ${same} of ${all} lines begin at the same letter (${((100 * same) / all).toFixed(2)} %), all of them in ${whole}; as many pages in ${samePages}; ${off} of ${words} words are not as wide`);
  const most = (counts: ReadonlyMap<string, number>): string => [...counts].sort((a, b) => b[1] - a[1]).slice(0, SHOWN * 2).map(([key, count]) => `   ${String(count).padStart(5)}  ${key}  ${examples.get(key) ?? ''}`).join('\n');
  console.log(`  words by font\n${most(byFont)}\n  lines of another height, by font\n${most(heights)}\n  documents\n${wrong.sort((a, b) => parseInt(b, 10) - parseInt(a, 10)).slice(0, SHOWN).join('\n')}`);
}
server.close();
rmSync(own, { recursive: true });
