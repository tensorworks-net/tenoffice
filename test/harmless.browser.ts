// Whether what we write for pages is harmless in one, whatever the document says. Documents of the corpus get markup, scripts
// and addresses into their texts, names and properties, are written as HTML, SVG and Markdown, and opened in a browser, which
// tells what ran, what was asked for on the network, and what is there that might:
//
//   ./dev long node test/harmless.browser.ts [--number 10] [--seed 1] [--files <part of a path>] [--errors] [--browser firefox]
//
// Of PDF, which browsers only show in a window, the actions are looked at.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { imagesIn, loadImages } from '../src/core/paint/images.ts';
import { toSvg } from '../src/core/paint/svg.ts';
import { DocumentError } from '../src/core/error.ts';
import { clipHtml } from '../src/slides/edit/clipboard/index.ts';
import { read as readWord, write as writeWord, type WordDocument } from '../src/word/index.ts';
import { writeFragment } from '../src/word/html/write.ts';
import { markdownToHtml } from '../src/core/markdown/html.ts';
import { write as writeSheets } from '../src/sheets/index.ts';
import { Grid, gridOf } from '../src/sheets/grid.ts';
import type { Workbook } from '../src/sheets/model.ts';
import type { Presentation } from '../src/slides/model.ts';
import { isBrowser, openBrowser } from '../tools/browser.ts';
import { fontsOfPage, layOut, pdfOf, picturesOf } from '../tools/compare/ours.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, openDocument, type OpenedDocument } from '../tools/documents.ts';
import { decodeImage, fonts } from '../tools/environment.ts';
import { dice, pick, type Dice } from './dice.ts';

const { values } = parseArgs({ options: { errors: { type: 'boolean' }, seed: { type: 'string', default: '1' }, number: { type: 'string', default: '10' }, files: { type: 'string', default: '' }, browser: { type: 'string', default: 'chromium' } } });
const roll = dice(Number(values.seed));

// ---- documents that mean harm ----

const RUN = 'ran(1)', ELSEWHERE = '//elsewhere.test/x.png';
const MARKUP = [
  `"><script>${RUN}</script>`, `'"><img src=x onerror=${RUN}>`, `</style><script>${RUN}</script>`, `</title></textarea><svg onload=${RUN}>`, `--><script>${RUN}</script>`, `]]><script>${RUN}</script>`, `" onmouseover="${RUN}" x="`, `' autofocus onfocus='${RUN}`,
  `&quot;&gt;&lt;script&gt;${RUN}&lt;/script&gt;`, `<iframe srcdoc="<script>parent.${RUN}</script>">`, `<a href="javascript:${RUN}">x</a>`, `[x](javascript:${RUN})`, `![x](${ELSEWHERE})`, `<javascript:${RUN}>`, `\n\n<script>${RUN}</script>\n\n`, `\`<script>${RUN}</script>\``,
  `');background:url(${ELSEWHERE});x:('`, `\n;background:url(${ELSEWHERE});x:'`, `;background-image:url(${ELSEWHERE})`, `";}*{background:url(${ELSEWHERE})}`, `\\";background:url(${ELSEWHERE});"`, `/*'*/;background:url(${ELSEWHERE})`, `<meta http-equiv=refresh content="0;url=${ELSEWHERE}">`, `<base href="${ELSEWHERE}">`,
  `<foreignObject><img src=x onerror=${RUN}></foreignObject>`, `<use href="${ELSEWHERE}#a"/>`, `<style>@import "${ELSEWHERE}";</style>`, `<link rel=stylesheet href="${ELSEWHERE}">`, `<math><mtext><script>${RUN}</script></mtext></math>`,
];
const LINKS = [`javascript:${RUN}`, ` java\nscript:${RUN}`, `\x01JavaScript:${RUN}//`, `data:text/html,<script>${RUN}</script>`, 'vbscript:x', 'file:///etc/passwd', 'ms-msdt:/id', `http:${ELSEWHERE}`, ELSEWHERE, `https:${ELSEWHERE}"onclick="${RUN}`, `javascript:${RUN}#https://a`];

const NAMED = new Set(['styles', 'media', 'lists', 'listDefinitions', 'layouts', 'masters', 'themes', 'tableStyles', 'bookmarks', 'cellStyles', 'custom']);
const TEXTS = new Set(['text', 'name', 'title', 'description', 'tooltip', 'value', 'latin', 'author', 'anchor', 'language', 'id', 'mark']);

// Everything that is the same in several places stays the same, so what refers to something still does. Of what the model has
// words for (`underline: 'single'`), fewer are changed: someone who works on the document at the same time can send them.
function harmed<T>(document: T, dice: Dice): T {
  const changed = new Map<string, string>();
  const other = (text: string, key: string): string => {
    if (key === 'url' || key === 'href') return dice(2) ? pick(dice, LINKS) : text;
    if (key === 'kind' || (key === 'type' && dice(60))) return text;
    let found = changed.get(text);
    if (found === undefined) changed.set(text, (found = dice(TEXTS.has(key) || key === '' ? 3 : 25) ? text : dice(3) ? text + pick(dice, MARKUP) : pick(dice, MARKUP)));
    return found;
  };
  const inside = (value: unknown, key: string): unknown => {
    if (typeof value === 'string') return other(value, key);
    if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
    if (Array.isArray(value)) return value.map((item) => inside(item, key));
    if (value instanceof Grid) {
      return gridOf({ ...value.toJSON(), cells: [...value.cells()].map(([row, column, cell]) => [row, column, inside(cell, 'value') as typeof cell]) });
    }
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [NAMED.has(key) ? changed.get(name) ?? name : name, inside(item, name)]));
  };
  return inside(document, '') as T;
}

// ---- what is written ----

interface Written { readonly what: string; readonly type: string; readonly text: string }

async function* writings({ app, document }: OpenedDocument): AsyncGenerator<Written> {
  const text = new TextDecoder(), page = (what: string, body: string): Written => ({ what, type: 'text/html', text: body });
  if (app === 'word') {
    const word = document as WordDocument;
    yield page('HTML', text.decode(await writeWord(word, 'html', { fonts } as object)));
    yield page('plain HTML', text.decode(await writeWord(word, 'html', { plain: true } as object)));
    yield page('HTML for the clipboard', writeFragment(word));
    yield page('Markdown as HTML', markdownToHtml(text.decode(await writeWord(word, 'md'))));
  }
  if (app === 'sheets') yield page('HTML', text.decode(await writeSheets(document as Workbook, 'html')));
  if (app === 'slides') {
    const content = document as Presentation, scene = { fonts, images: () => undefined };
    yield page('HTML for the clipboard', clipHtml({ kind: 'slides', content }, undefined));
    yield page('HTML with pictures for the clipboard', clipHtml({ kind: 'drawings', content }, scene as unknown as Parameters<typeof clipHtml>[1]));
  }
}

async function* paintings(opened: OpenedDocument): AsyncGenerator<Written> {
  const pages = await layOut(opened, 3, { fileName: '"><script>ran(1)</script>.docx' });
  const images = await picturesOf(opened, pages);
  for (const page of pages) {
    const svg = toSvg(page, { images: await loadImages({}, imagesIn([]), { fonts, decode: decodeImage }), fonts: fontsOfPage(page) });
    yield { what: 'SVG', type: 'image/svg+xml', text: svg };
    yield { what: 'SVG in a page', type: 'text/html', text: `<!DOCTYPE html>${toSvg(page, { images, fonts: fontsOfPage(page) })}` };
  }
  yield { what: 'PDF', type: 'application/pdf', text: new TextDecoder('latin1').decode(pdfOf(pages, images, { properties: opened.document.properties })) };
}

// ---- the browser ----

if (!isBrowser(values.browser)) throw new Error(`There is no browser ${values.browser}`);
const browser = await openBrowser(values.browser), context = await browser.newContext(), tab = await context.newPage();
let shown: Written = { what: '', type: 'text/html', text: '' }, wrong: string[] = [];
await context.exposeFunction('ran', () => { wrong.push('something ran'); });
await context.addInitScript(() => { for (const name of ['alert', 'open'] as const) Object.assign(window, { [name]: () => (window as unknown as { ran: () => void }).ran() }); });
await context.route('**/*', (route) => {
  const url = route.request().url();
  if (url === 'http://page.test/shown') return route.fulfill({ contentType: `${shown.type};charset=utf-8`, body: shown.text });
  // Markdown is text, and keeps where the pictures of a page are.
  const isMeant = url.endsWith('/favicon.ico') || (shown.what === 'Markdown as HTML' && route.request().resourceType() === 'image');
  if (!isMeant) wrong.push(`asked for ${url.slice(0, 80)}`);
  return route.abort();
});
tab.on('dialog', (dialog) => { wrong.push('a dialog'); void dialog.dismiss(); });

// What is there though it has not run: it may wait for a click or the pointer.
const waiting = (): string[] => [...document.querySelectorAll('*')].flatMap((element) => {
  const name = element.localName.toLowerCase(), found = /^(?:script|iframe|object|embed|base|link|form|foreignobject|animate|set|template|frame|noscript)$/.test(name) || (name === 'meta' && element.hasAttribute('http-equiv')) ? [`an element ${name}`] : [];
  for (const { name: attribute, value } of element.attributes) {
    if (/^on|^srcdoc$|^formaction$|^ping$/i.test(attribute)) found.push(`an attribute ${attribute} of ${name}`);
    if (/^(?:xlink:)?href$/i.test(attribute) && /^(?:javascript|data|vbscript|file|blob|ms-[a-z]+)$/.test((/^([^/?#]*?):/.exec(value.replace(/[\0-\x20\x7f-\xa0]/g, ''))?.[1] ?? '').toLowerCase()) && !(name === 'image' && value.startsWith('data:image/'))) found.push(`a link of ${name} to ${value.slice(0, 40)}`);
  }
  return found;
});

async function show(what: Written): Promise<readonly string[]> {
  wrong = [];
  if (what.type === 'application/pdf') return /\/(?:JavaScript|JS|Launch|GoToR|SubmitForm|ImportData|OpenAction|AA)\b/.test(what.text.replace(/\((?:[^()\\]|\\[^])*\)|stream\r?\n[^]*?endstream/g, '')) || /\/URI \(\s*(?:java|data|vbs|file|ms-)/i.test(what.text) ? ['an action'] : [];
  shown = what;
  const answer = await tab.goto('http://page.test/shown', { waitUntil: 'load', timeout: 20_000 });
  if (!answer) wrong.push('no answer');
  wrong.push(...await tab.evaluate(waiting));
  if (what.type === 'image/svg+xml' && await tab.evaluate(() => document.querySelector('parsererror') !== null)) wrong.push('no XML');
  if (what.type === 'text/html') {         // as an application puts it into its own page
    await tab.evaluate((html) => { document.body.replaceChildren(); document.body.innerHTML = html; }, what.text);
    await tab.waitForTimeout(20);
  }
  return [...new Set(wrong)];
}

// ---- all of it ----

// Pages that someone sends, or that are pasted.
const PAGES = MARKUP.map((markup, i) => `<html><body><p title='${markup.replaceAll("'", '&#39;')}'>${markup}<a href="${LINKS[i % LINKS.length]!.replaceAll('"', '&quot;')}">link</a><svg width=9 height=9><script>${RUN}</script><image href="${ELSEWHERE}"/><rect width=9 height=9 onclick="${RUN}"/></svg>`
  + `<img src="${ELSEWHERE}" onerror="${RUN}" alt="x"><span style="background:url(${ELSEWHERE});font-family:&quot;a\n;background:url(${ELSEWHERE})&quot;">y</span><table background="${ELSEWHERE}"><tr><td onclick="${RUN}">z</table><object data="${ELSEWHERE}"></object><math><mi href="javascript:${RUN}">x</mi></math>`);

const FORMATS = ['docx', 'odt', 'rtf', 'doc', 'xlsx', 'ods', 'xls', 'pptx', 'odp', 'ppt'];
const seen = new Map<string, { count: number; first: string }>();

// That nothing was seen says something only if this browser shows what it should not.
const HARMFUL: readonly (readonly [html: string, seen: string])[] = [
  [`<script>${RUN}</script>`, 'something ran'], [`<img src="data:," onerror=${RUN}>`, 'something ran'], [`<svg onload=${RUN}></svg>`, 'something ran'],
  [`<p style="background:url(${ELSEWHERE})">x</p>`, 'asked for http://elsewhere.test'], [`<style>@import "${ELSEWHERE}";</style>`, 'asked for http://elsewhere.test'], [`<a href="javascript:${RUN}">x</a>`, 'a link of a to javascript:'],
];
for (const [html, expected] of HARMFUL) {
  const told = await show({ what: 'control', type: 'text/html', text: `<!DOCTYPE html>${html}` });
  if (!told.some((what) => what.includes(expected))) throw new Error(`${values.browser} does not tell of ${html}, only of: ${told.join(', ') || 'nothing'}`);
}
let documents = 0, shownInAll = 0, withHarm = 0, failed = 0;

async function attempt(opened: OpenedDocument, from: string): Promise<void> {
  documents++;
  for (const all of [writings(opened), paintings(opened)]) {
    try {
      for await (const written of all) {
        shownInAll++;
        if (/ran\(|elsewhere/.test(written.text)) withHarm++;
        for (const what of await show(written)) {
          const key = `${written.what}: ${what}`, known = seen.get(key);
          if (known) known.count++;
          else {
            seen.set(key, { count: 1, first: from });
            console.log(`${key}\n    ${from}`);
          }
        }
      }
    } catch (error) {
      // A document that is not as the model says may be refused, or be too much; `tools/fuzz.ts` is for that.
      if (!(error instanceof DocumentError || error instanceof TypeError || error instanceof RangeError)) throw error;
      failed++;
      if (values.errors) console.log(`cannot be shown: ${(error as Error).stack?.split('\n').slice(0, 4).join(' ').slice(0, 400)}\n    ${from}`);
    }
  }
}

for (const [i, html] of PAGES.entries()) await attempt({ app: 'word', format: 'html', warnings: [], document: await readWord(new TextEncoder().encode(html), { name: 'x.html' }) }, `page ${i}`);
for (const format of FORMATS) {
  const files = (await corpus()).filter((file) => file.format === format && file.size < 60_000 && !file.flags?.includes('encrypted') && file.path.includes(values.files));
  for (let n = 0; n < Number(values.number) && files.length; n++) {
    const file = pick(roll, files), seed = roll(1e9);
    let opened: OpenedDocument;
    try { opened = await openDocument(new Uint8Array(await readFile(join(LAB, 'corpus', file.path))), file.path); } catch { continue; }
    await attempt({ ...opened, document: harmed(opened.document, dice(seed)) }, `${file.path} (${seed})`);
  }
}
await browser.close();
console.log(`${values.browser}: ${documents} documents, shown in ${shownInAll} ways, of which ${withHarm} had something in them, and ${failed} could not be: ${seen.size ? `${seen.size} kinds of harm` : 'nothing ran, nothing was fetched'}`);
process.exitCode = seen.size ? 1 : 0;
