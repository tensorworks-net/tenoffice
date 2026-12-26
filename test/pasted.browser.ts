// What becomes of a paste, to look at: each page as Chromium shows it, and beside it what is in a document, a sheet and a
// slide of ours after it has been pasted there.
//
//   ./dev light node test/pasted.browser.ts <directory or files …> [--out <directory>] [--only <pattern>] [--dark] [--each]
//
// A file `x.html` is the 'text/html' on the clipboard, with `x.rtf` and `x.txt` beside it if they are there. --dark shows the page on
// a dark one, and pastes into a document with a dark page, --each makes a picture of each and not one of all; what is found is printed as well (outline.ts). Scripts do not run, nothing is fetched.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { encodePng } from '../src/core/image/png.ts';
import type { Clipboard } from '../src/core/text/edit/input/index.ts';
import { openBrowser } from '../tools/browser.ts';
import { layOut, painted, picturesOf } from '../tools/compare/ours.ts';
import type { OpenedDocument } from '../tools/documents.ts';
import { outlineOfSheet, outlineOfSlide, outlineOfWord } from './pasted/outline.ts';
import { createDocument } from '../src/word/create.ts';
import type { WordDocument } from '../src/word/model.ts';
import { clipboardOf } from './pasted/samples.ts';
import { intoSheet, intoSlide, intoWord } from './pasted/paste.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  out: { type: 'string', default: join(homedir(), 'tenoffice/tmp/text/pasted') }, only: { type: 'string', default: '' }, dark: { type: 'boolean' }, each: { type: 'boolean' }, quiet: { type: 'boolean' },
} });
mkdirSync(values.out, { recursive: true });
const files = positionals.flatMap((path) => (statSync(path).isDirectory() ? readdirSync(path).sort().map((name) => join(path, name)) : [path])).filter((path) => /\.html?$/.test(path) && new RegExp(values.only).test(basename(path)));

async function pictureOf(app: OpenedDocument['app'], document: OpenedDocument['document'], dpi: number): Promise<string> {
  const opened = { app, document, format: 'new', warnings: [] }, [page] = await layOut(opened, 1);
  if (!page) return '';
  const { width, height, data } = painted(page, await picturesOf(opened, [page]), dpi);
  return `<img src="data:image/png;base64,${Buffer.from(encodePng({ width, height, data: new Uint8Array(data) })).toString('base64')}">`;
}
const DARK: WordDocument = { ...createDocument(''), background: { rgb: '1E1E1E' }, settings: { ...createDocument('').settings, showBackground: true } };
const escaped = (text: string): string => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);
// The upper left of each page, where what has been pasted is.
const LOOK = 'body{margin:0;font:11px sans-serif;background:#888}section{display:flex;gap:6px;margin:0 0 6px}h2{margin:2px;font-size:13px}iframe,section>div{width:480px;height:420px;border:0;background:#fff;overflow:hidden}';

const browser = await openBrowser(), context = await browser.newContext({ javaScriptEnabled: false, offline: true, viewport: { width: 1940, height: 446 } }), tab = await context.newPage(), all: string[] = [];
await context.route('**/*', (route) => (/^(?:data|about):/.test(route.request().url()) ? route.continue() : route.abort()));
const shot = async (content: string, fullPage = false): Promise<Buffer> => {
  await tab.setContent(`<meta charset="utf-8"><style>${LOOK}</style>${content}`);
  return tab.screenshot({ fullPage, type: 'jpeg', quality: 72 });
};
for (const path of files) {
  const name = basename(path).replace(/\.html?$/, ''), clipboard = clipboardOf(path.replace(/\.html?$/, ''));
  try {
    const word = await intoWord(clipboard, values.dark ? DARK : createDocument('')), sheet = await intoSheet(clipboard), slide = await intoSlide(clipboard);
    if (!values.quiet) console.log(`======== ${name}\n-- document\n${outlineOfWord(word)}\n-- sheet\n${outlineOfSheet(sheet)}\n-- slide\n${outlineOfSlide(slide)}`);
    const ground = values.dark ? '<style>html{background:#1e1e1e;color:#ddd}</style>' : '';
    const ours = [await pictureOf('word', word, 72), await pictureOf('sheets', sheet, 72), await pictureOf('slides', slide, 36)].map((picture) => `<div>${picture}</div>`);
    const picture = await shot(`<h2>${escaped(name)}</h2><section><iframe sandbox srcdoc="${escaped(ground + (clipboard['text/html'] ?? ''))}"></iframe>${ours.join('')}</section>`);
    if (values.each) writeFileSync(join(values.out, `${name}.jpg`), picture);
    else all.push(`<img src="data:image/jpeg;base64,${picture.toString('base64')}">`);
  } catch (error) {
    console.log(`======== ${name} FAILED ${(error as Error).stack?.split('\n').slice(0, 6).join('\n')}`);
  }
}
const AT_ONCE = 5;
for (let i = 0; i < all.length; i += AT_ONCE) writeFileSync(join(values.out, `all-${i / AT_ONCE + 1}.jpg`), await shot(all.slice(i, i + AT_ONCE).join(''), true));
await browser.close();
