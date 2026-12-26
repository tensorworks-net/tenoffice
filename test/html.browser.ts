// Whether pages look after reading as they did before, by what Chromium says of both: each page is shown as it is, and as we
// write what we read of it. Letter by letter the looks, and where in the page it is, are compared.
//
//   ./dev long node test/html.browser.ts <directory or file> [--sample 100] [--show] [--shots <directory>]
//
// --show prints where they differ, --shots keeps a picture of each before and after. Scripts do not run and nothing is fetched.
// What only Word reads of its own pages (`mso-…`) shows here as a difference, of which most are meant.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { read } from '../src/word/html/read.ts';
import { write } from '../src/word/html/write.ts';
import { openBrowser } from '../tools/browser.ts';
import { dice } from './dice.ts';

const { values, positionals: [root = ''] } = parseArgs({
  allowPositionals: true, options: { sample: { type: 'string', default: '100' }, show: { type: 'boolean' }, shots: { type: 'string' }, only: { type: 'string', default: '' } },
});

function* pagesIn(path: string): Generator<string> {
  if (!statSync(path).isDirectory()) return yield path;
  for (const name of readdirSync(path).sort()) yield* statSync(join(path, name)).isDirectory() || /\.x?html?$|\.xht$/i.test(name) ? pagesIn(join(path, name)) : [];
}
const all = [...pagesIn(root)].filter((path) => new RegExp(values.only).test(path) && statSync(path).size < 2_000_000), roll = dice(1);
for (let i = all.length - 1; i > 0; i--) { const j = roll(i + 1); [all[i], all[j]] = [all[j]!, all[i]!]; }
const files = all.slice(0, values.sample === 'all' ? undefined : Number(values.sample)).sort();

// ---- what Chromium says ----

type Letter = Readonly<Record<string, string | number | boolean>> & { readonly text: string };

// Runs in the page.
function lettersOf(): Letter[] {
  const letters: Letter[] = [], looks = new Map<Element, Record<string, string | number | boolean>>(), { left } = document.body.getBoundingClientRect(), range = document.createRange();
  let before: Element | undefined;
  const isClear = (color: string): boolean => /^rgba\(.*, 0\)$/.test(color) || color === 'transparent';
  const looksOf = (element: Element): Record<string, string | number | boolean> => {
    const known = looks.get(element);
    if (known) return known;
    const style = getComputedStyle(element), lines = new Set<string>();
    let shading = '', script = '', block: Element | undefined, inBox = false;
    for (let at: Element | null = element; at; at = at.parentElement) {
      const own = getComputedStyle(at);
      if (!inBox) for (const line of own.textDecorationLine.split(' ')) lines.add(line);
      if (!shading && !isClear(own.backgroundColor)) shading = own.backgroundColor;
      if (!block && !script && /^(?:super|sub)$/.test(own.verticalAlign)) script = own.verticalAlign;
      if (!block && !own.display.startsWith('inline') && own.display !== 'contents' && !own.display.startsWith('ruby')) block = at;
      if (own.display.startsWith('inline-') || own.float !== 'none') inBox = true;
    }
    const { textAlign, direction } = getComputedStyle(block ?? element), align = textAlign.replace('-webkit-', ''), [start, end] = direction === 'rtl' ? ['right', 'left'] : ['left', 'right'];
    const found = {
      bold: Number(style.fontWeight) >= 600, italic: style.fontStyle !== 'normal', size: Math.round(parseFloat(style.fontSize) * 2) / 2, color: isClear(style.color) ? 'none' : style.color, shading: shading === 'rgb(255, 255, 255)' ? '' : shading,
      underline: lines.has('underline'), strike: lines.has('line-through'), script, font: style.fontFamily.split(',')[0]!.replace(/["']/g, '').toLowerCase(), align: align === 'end' ? end : /start|auto/.test(align) ? start : align,
      isHidden: style.visibility !== 'visible' || style.fontSize === '0px' || !!element.closest('[style*="mso-list:Ignore" i], [style*="mso-list: Ignore" i]'), inCell: !!element.closest('td, th'), item: element.closest('li') ? 'item' : '',
    };
    looks.set(element, found);
    blocks.set(element, block);
    return found;
  }, blocks = new Map<Element, Element | undefined>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node && letters.length < 30_000; node = walker.nextNode()) {
    if (node instanceof Element) { if (node.tagName === 'BR') before = undefined; continue; }
    const parent = node.parentElement!, text = node.nodeValue ?? '';
    if (!text.trim() || parent.closest('script, style, noscript, template, title, svg, select, textarea, button, iframe, object, math')) continue;
    const { isHidden, ...look } = looksOf(parent), block = blocks.get(parent);
    if (isHidden) continue;
    let at = 0;
    for (const letter of text) {
      const from = at;
      at += letter.length;
      if (/[\s\u00a0\u00ad\u200b-\u200f\u2060\ufeff]/.test(letter)) continue;
      range.setStart(node, from);
      range.setEnd(node, at);
      const box = range.getBoundingClientRect();
      if (!box.width && !box.height) continue;
      letters.push({ text: letter, ...look, begins: block !== before, x: Math.round(box.left - left) });
      before = block;
    }
  }
  return letters;
}

const isUtf8 = (data: Uint8Array): boolean => { try { new TextDecoder('utf-8', { fatal: true }).decode(data); return true; } catch { return false; } };

const browser = await openBrowser(), context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 624, height: 800 } }), tab = await context.newPage(), shown = new Map<string, Uint8Array>();
await context.route('**/*', (route) => {
  const body = shown.get(new URL(route.request().url()).pathname);
  return body && new URL(route.request().url()).host === 'page.test' ? route.fulfill({ body: Buffer.from(body), headers: { 'content-type': `text/html${isUtf8(body) ? '; charset=utf-8' : ''}` } }) : route.abort();
});

async function lettersIn(name: string, page: Uint8Array): Promise<Letter[]> {
  shown.set(`/${name}`, page);
  await tab.goto(`http://page.test/${name}`, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await tab.evaluate(() => { for (const [name, value] of [['margin', '0'], ['padding', '0'], ['max-width', 'none'], ['width', 'auto']] as const) document.body.style.setProperty(name, value, 'important'); });
  if (values.shots) await tab.screenshot({ path: join(values.shots, `${name}.png`), clip: { x: 0, y: 0, width: 624, height: 1500 }, fullPage: true });
  return tab.evaluate(lettersOf);
}

// ---- the comparison ----

// Items are half an inch further in than those around them, as in Word, and not the 40 pixels of browsers.
const isNear = (a: Letter, b: Letter): boolean => { const by = Number(b.x) - Number(a.x), levels = a.item ? Math.round(Number(a.x) / 40) : 0; return Math.abs(by) <= 4 || (by > 0 && by <= levels * 8 + 4); };

const NEAR = 12;
// The letters that are in both, in their order. Where the texts part, the next place counts at which some letters agree.
function* pairs(a: readonly Letter[], b: readonly Letter[]): Generator<readonly [Letter, Letter]> {
  let [i, j] = [0, 0];
  const same = (i: number, j: number, count: number): boolean => { for (let n = 0; n < count; n++) if (a[i + n]?.text !== b[j + n]?.text) return false; return true; };
  while (i < a.length && j < b.length) {
    if (a[i]!.text === b[j]!.text) { yield [a[i++]!, b[j++]!]; continue; }
    let found = false;
    for (let far = 1; far < 3000 && !found; far++) {
      for (const [di, dj] of far < 40 ? Array.from({ length: far + 1 }, (_, n) => [n, far - n] as const) : [[far, 0], [0, far]] as const) {
        if (i + di < a.length && j + dj < b.length && same(i + di, j + dj, Math.min(NEAR, a.length - i - di))) { [i, j, found] = [i + di, j + dj, true]; break; }
      }
    }
    if (!found) { i++; j++; }
  }
}

const totals: Record<string, number> = {}, worst: { file: string; wrong: number; of: number; found: Record<string, number> }[] = [];
let letters = 0, failed = 0;
if (values.shots) mkdirSync(values.shots, { recursive: true });
for (const file of files) {
  tab.setDefaultTimeout(15_000);
  const name = relative(root, file) || file, data = readFileSync(file), text = data.subarray(0, 200).toString('latin1');
  const source = /^\ufeff?Version:\d/.test(text) ? data.subarray(data.indexOf('<')) : data;
  try {
    const written = await write(read(source)), key = String(files.indexOf(file)), before = await lettersIn(`${key}-before`, source), after = await lettersIn(`${key}-after`, written), found: Record<string, number> = {}, first: Record<string, string> = {};
    if (values.shots) writeFileSync(join(values.shots, `${key}.txt`), file);
    let both = 0, context = '';
    // The first letters that are only in one of the two.
    const places = [0, 0];
    const passed = (letters: readonly Letter[], which: 0 | 1, next?: Letter): void => {
      const from = places[which]!, to = next ? letters.indexOf(next, from) : letters.length;
      if (to > from) first[which ? 'added' : 'lost'] ??= `"${letters.slice(from, Math.min(to, from + 60)).map(({ text }) => text).join('')}" after "${letters.slice(Math.max(0, from - 20), from).map(({ text }) => text).join('')}"`;
      places[which] = to + 1;
    };
    for (const [a, b] of pairs(before, after)) {
      passed(before, 0, a);
      passed(after, 1, b);
      both++;
      context = (context + a.text).slice(-24);
      for (const look of Object.keys(a)) {
        if (look === 'text' || a[look] === b[look] || (/^(?:item|begins|x)$/.test(look) && b.item && !a.item) || // Word's own lists are only paragraphs to browsers
          (look === 'x' && (!(a.begins && b.begins) || isNear(a, b)))) continue;
        found[look] = (found[look] ?? 0) + (look === 'x' || look === 'begins' ? 10 : 1); // one letter for a whole line
        first[look] ??= `${a[look]} ≠ ${b[look]} at "${context}"`;
      }
    }
    passed(before, 0);
    passed(after, 1);
    [found.lost, found.added] = [before.length - both, after.length - both];
    const wrong = Object.values(found).reduce((sum, count) => sum + count, 0);
    letters += before.length;
    for (const [look, count] of Object.entries(found)) totals[look] = (totals[look] ?? 0) + count;
    worst.push({ file: name, wrong, of: before.length, found });
    if (values.show && wrong) console.log(`${key} ${name}: ${before.length} letters\n${Object.entries(found).filter(([, count]) => count).map(([look, count]) => `    ${look} ${count}  ${first[look] ?? ''}`).join('\n')}`);
  } catch (error) { failed++; console.log(`${name}: ${String((error as Error).stack ?? error).slice(0, 300)}`); }
}
await browser.close();
for (const { file, wrong, of, found } of worst.sort((a, b) => b.wrong / (b.of || 1) - a.wrong / (a.of || 1)).slice(0, 40)) if (wrong) console.log(`${String(Math.round((100 * wrong) / (of || 1))).padStart(4)} %  ${file}  ${Object.entries(found).filter(([, count]) => count).map(([look, count]) => `${look} ${count}`).join(', ')}`);
console.log(`${files.length} pages, ${failed} failed, ${letters} letters; that differ: ${Object.entries(totals).sort(([, a], [, b]) => b - a).map(([look, count]) => `${look} ${count}`).join(', ')}`);
