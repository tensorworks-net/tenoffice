// Prints documents in browsers, as `print` of the library does it, into PDFs, and compares these with our own PDF of the same document:
// how many pages and how large, their words, and what they look like.
//
//   xvfb-run -a node test/print.browser.ts [--browser firefox] <file or name…>     on the server, for Chromium prints only with a window
//
// Chromium and Firefox print without asking here. For Safari there is its engine in GTK, which prints the pages, but not as Safari asks.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { type BrowserContext, chromium, firefox } from 'playwright';
import { webFonts } from '../src/core/fonts/web/index.ts';
import { printable } from '../src/core/paint/print/index.ts';
import { pagesOf, read } from '../src/index.ts';
import { imagesOn, pagesToPrint } from '../src/printed.ts';
import { writePdf } from '../src/write-pdf.ts';
import { type Pixels, strangeness } from '../tools/compare/pictures.ts';
import { findDocuments } from '../tools/documents.ts';
import { canvas, decodeImage, newCanvas } from '../tools/environment.ts';

const { values, positionals: names } = parseArgs({ allowPositionals: true, options: { browser: { type: 'string', multiple: true, default: ['chromium', 'firefox', 'webkit'] }, keep: { type: 'string' } } });
const PACK = join(homedir(), 'tenoffice/font-pack'), LAB = join(homedir(), 'tenoffice'), room = values.keep ?? mkdtempSync(join(LAB, 'tmp/print-')), NOW = Date.UTC(2026, 0, 1), TITLE = 'What is printed';
mkdirSync(room, { recursive: true });

// ---- the page that prints ----

const { outputFiles } = await build({ stdin: { contents: `
  import { pagesOf, print, read } from ${JSON.stringify(join(import.meta.dirname, '../src/index.ts'))};
  import { webFonts } from ${JSON.stringify(join(import.meta.dirname, '../src/core/fonts/web/index.ts'))};
  globalThis.printFile = async (name) => {
    const file = await read(new Uint8Array(await (await fetch('/file')).arrayBuffer()), { name }), web = await webFonts('/fonts/', { faces: false }), now = new Date(${NOW});
    do for (const page of await pagesOf(file, { fonts: web.fonts, now })); while (await web.load());
    await print(file, { fonts: web.fonts, title: '${TITLE}', now });
    return { title: document.title, frames: document.querySelectorAll('iframe').length };
  };`, resolveDir: import.meta.dirname, loader: 'ts' }, bundle: true, splitting: true, format: 'esm', outdir: '/', write: false });
let file: Uint8Array = new Uint8Array();
const server = createServer(({ url = '/' }, response) => {
  const script = outputFiles.find(({ path }) => path === decodeURI(url));
  if (script) response.setHeader('content-type', 'text/javascript').end(script.contents);
  else if (url === '/file') response.end(file);
  else if (url.startsWith('/fonts/')) response.end(readFileSync(join(PACK, decodeURIComponent(url.slice(7)))));
  else response.setHeader('content-type', 'text/html').end('<!DOCTYPE html><title>The application</title><p>THE APPLICATION ITSELF<script type="module" src="/stdin.js"></script>');
}).listen(0);
await new Promise((resolve) => { server.on('listening', resolve); });
const address = `http://localhost:${(server.address() as AddressInfo).port}/`;

// ---- the browsers ----

const env = { ...process.env, FONTCONFIG_FILE: join(LAB, 'fonts.conf') };
function open(name: 'chromium' | 'firefox', profile: string, out: string): Promise<BrowserContext> {
  if (name === 'firefox') {
    const to = 'print.printer_Mozilla_Save_to_PDF';
    return firefox.launchPersistentContext(profile, { headless: true, env, firefoxUserPrefs: {
      'print.always_print_silent': true, print_printer: 'Mozilla Save to PDF', [`${to}.print_to_file`]: true, [`${to}.print_to_filename`]: out,
      [`${to}.print_paper_id`]: 'iso_a4', [`${to}.print_paper_width`]: '8.267', [`${to}.print_paper_height`]: '11.693', [`${to}.print_paper_size_unit`]: 0,
    } });
  }
  mkdirSync(join(profile, 'Default'), { recursive: true });
  // Headers would be there if we did not leave them out.
  const state = { version: 2, recentDestinations: [{ id: 'Save as PDF', origin: 'local', account: '' }], selectedDestinationId: 'Save as PDF', isHeaderFooterEnabled: true };
  writeFileSync(join(profile, 'Default/Preferences'), JSON.stringify({ printing: { print_preview_sticky_settings: { appState: JSON.stringify(state) } }, savefile: { default_directory: room } }));
  return chromium.launchPersistentContext(profile, { headless: false, env, args: ['--kiosk-printing', '--font-render-hinting=none'], ignoreDefaultArgs: ['--disable-extensions', '--disable-component-extensions-with-background-pages'] });
}

async function printed(name: 'chromium' | 'firefox', document: string, out: string): Promise<string> {
  const profile = join(room, `profile-${name}`), context = await open(name, profile, out), errors: string[] = [];
  try {
    const tab = await context.newPage();
    tab.on('pageerror', ({ message }) => { errors.push(message); });
    await tab.goto(address);
    await tab.waitForFunction(() => 'printFile' in globalThis);
    const { title, frames } = await tab.evaluate((name) => (globalThis as unknown as { printFile(name: string): Promise<{ title: string; frames: number }> }).printFile(name), document);
    if (title !== 'The application' || frames) errors.push(`LEFT BEHIND: ${frames} frames, "${title}"`);
    // Chromium names the file after the title.
    const made = name === 'chromium' ? join(room, `${TITLE}.pdf`) : out;
    for (let i = 0; i < 100 && !(existsSync(made) && readFileSync(made).subarray(-10).includes('%%EOF')); i++) await tab.waitForTimeout(100);
    if (made !== out && existsSync(made)) renameSync(made, out);
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
  return errors.join('; ');
}

// ---- what has come out ----

const run = (command: string, ...given: string[]): string => execFileSync(command, given, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
const sizesOf = (pdf: string): number[][] => [...run('pdfinfo', '-l', '9999', pdf).matchAll(/size: +([\d.]+) x ([\d.]+)/g)].map(([, width, height]) => [Number(width), Number(height)]);
const wordsOf = (pdf: string): string => run('pdftotext', '-raw', pdf, '-').normalize('NFKC').replace(/[\s\u00ad]+/g, '');
async function picturesOf(pdf: string, most = 4): Promise<Pixels[]> {
  const folder = mkdtempSync(join(room, 'pages-'));
  run('pdftoppm', '-r', '72', '-l', String(most), '-png', pdf, join(folder, 'page'));
  return Promise.all(readdirSync(folder).sort().map(async (name) => {
    const image = await decodeImage(new Uint8Array(readFileSync(join(folder, name))), 'image/png') as unknown as { readonly width: number; readonly height: number }, { canvas: { width, height }, context } = canvas(image.width, image.height);
    context.drawImage(image as never, 0, 0);
    return { width, height, data: new Uint8ClampedArray(context.getImageData(0, 0, width, height).data) };
  }));
}

async function compared(theirs: string, ours: string, isOneSize: boolean): Promise<string> {
  if (!existsSync(theirs)) return 'NOTHING was printed';
  const [printed, exact] = [sizesOf(theirs), sizesOf(ours)], [some, all] = [wordsOf(theirs), wordsOf(ours)], [left, right] = [await picturesOf(theirs), await picturesOf(ours)], said: string[] = [];
  const isAlike = (i: number): boolean => printed[i]!.every((length, side) => Math.abs(length - exact[i]![side]!) < 1.5);
  if (printed.length !== exact.length) return `${printed.length} PAGES instead of ${exact.length}`;
  const others = printed.flatMap((size, i) => (isAlike(i) ? [] : [`${i + 1}: ${size.join(' × ')} for ${exact[i]!.join(' × ')}`]));
  if (others.length) said.push(`${isOneSize ? '' : 'OTHER '}sizes: ${others.slice(0, 3).join(', ')}`);
  if (some !== all) said.push(`${some.length === all.length ? 'the same letters in another order' : `${some.length} letters for ${all.length}`}`);
  said.push(`strange: ${left.map((page, i) => (isAlike(i) ? `${(strangeness(page, right[i]!) * 100).toFixed(1)}%` : '-')).join(' ')}`);
  return `${printed.length} pages, ${said.join('; ')}, ${Math.ceil(readFileSync(theirs).length / 1024)} KB for ${Math.ceil(readFileSync(ours).length / 1024)}`;
}

try {
  for (const name of names) {
    const [found] = await findDocuments(name);
    if (!found) { console.log(`There is no ${name}`); continue; }
    file = new Uint8Array(readFileSync(found.path));
    const document = await read(file, { name: found.path }), web = await webFonts(async (path) => new Uint8Array(readFileSync(join(PACK, path))), { faces: false }), now = new Date(NOW), ours = join(room, 'ours.pdf');
    do for (const _ of await pagesOf(document, { fonts: web.fonts, now })); while (await web.load());
    const { fonts } = web, given = { fonts, now, decode: decodeImage, createCanvas: newCanvas };
    writeFileSync(ours, await writePdf(document, given));
    console.log(`== ${basename(found.path)}`);
    for (const browser of values.browser) {
      const out = join(room, `${browser}.pdf`);
      rmSync(out, { force: true });
      let wrong = '';
      if (browser === 'webkit') {
        const pages = await pagesToPrint(document, given), images = await imagesOn(pages, document, given), html = join(room, 'printable.html');
        writeFileSync(html, printable(pages, { images, fonts, isOneSize: true, title: TITLE, createCanvas: newCanvas }));
        try { execFileSync('/usr/bin/python3', ['-I', join(import.meta.dirname, '../tools/webkit-print.py'), html, out], { env, stdio: 'ignore', timeout: 90_000 }); } catch (error) { wrong = String(error).slice(0, 200); }
      } else wrong = await printed(browser as 'chromium' | 'firefox', basename(found.path), out);
      console.log(`${browser.padEnd(9)}${wrong && `${wrong}; `}${await compared(out, ours, browser !== 'chromium')}`);
    }
  }
} finally {
  server.close();
  if (!values.keep) rmSync(room, { recursive: true, force: true });
}
