// Whether text measured in Chromium, in a window and in a worker, is as wide as our own reader of font files says:
//
//   ./dev node test/canvas-fonts.browser.ts
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { fontsFor } from '../src/core/fonts/document-fonts.ts';
import type { TextOptions } from '../src/core/fonts/fonts.ts';
import type { Font } from '../src/core/paint/scene.ts';
import { openBrowser } from '../tools/browser.ts';
import { findDocuments, readDocument } from '../tools/documents.ts';
import { index, labFonts, root } from '../tools/lab-fonts.ts';

const FAMILIES = ['Carlito', 'Liberation Serif', 'Gelasio', 'Open Sans', 'Inconsolata', 'Noto Naskh Arabic', 'Noto Sans Devanagari',
  'Noto Sans Thai'];
const WORDS = ['office', 'AVATAR', 'Wolves,', '1,234.56', '“Quoted”', 'Straße', 'naïve', 'Привет', 'السلام', 'क्षत्रिय', 'ภาษาไทย',
  'two words'];
const FEATURES: readonly (readonly string[])[] = [[], ['-kern'], ['-liga', '-clig'], ['-liga', '-clig', '-kern']];

const files = labFonts({ likeOffice: false });
// One file for each style, the first, as our reader takes them.
const faces = FAMILIES.flatMap((family) =>
  [...Map.groupBy(index.families[family]!.faces.filter(({ index: at, stretch }) => !at && stretch === 100),
  ({ weight, style }) => `${weight}${style}`).values()].map(([face]) =>
    ({ family, file: face!.file, weight: face!.weight, italic: face!.style !== 'normal' })));
const jobs: { readonly font: Font; readonly word: string; readonly options: TextOptions; readonly expected: number }[] = [];
for (const family of FAMILIES) {
  for (const word of WORDS) {
    for (const bold of [false, true]) {
      for (const features of FEATURES) {
        // Browsers leave out the kerning of Open Sans, whose table says that it is shorter than it is.
        if (family === 'Open Sans' && !features.includes('-kern')) continue;
        const font = { family, size: 11, bold }, options = { features, rtl: /[\u0600-\u06ff]/.test(word) },
          [run, ...others] = files.shape(word, font, options);
        // what stands in for others is up to the browser
        if (!run || others.length || run.face.names.typographicFamily !== family) continue;
        jobs.push({ font, word, options, expected: files.width(word, font, options) });
      }
    }
  }
}

// Fonts that came with documents, packed by PowerPoint and plain: the browser has to take them as we unpack them.
const documents = (await Promise.all(['BoldonseFontEmbedded.pptx', '729/729601.pptx', 'transformer-msoffice-word/src/test/resources/valid.docx']
  .flatMap(async (name) => Promise.all((await findDocuments(name)).slice(0, 1).map(async (file) => (await readDocument(file)).document))))).flat();
const embedded = documents.map(({ fonts = {}, media }) => {
  const own = Object.fromEntries(Object.entries(fonts).filter(([, info]) => info.embedded));
  const needed = Object.values(own).flatMap((info) => Object.values(info.embedded!));
  const all = fontsFor({ fonts: own, media }, files);
  const font = (family: string, bold: boolean): Font => ({ family, size: 11, bold });
  return {
    fonts: own, media: Object.fromEntries(needed.map((id) => [id, Buffer.from(media[id]!.data).toString('base64')])),
    jobs: Object.keys(own).flatMap((family) => [false, true].filter((bold) => !bold || own[family]!.embedded!.bold).flatMap((bold) => ['office', 'Wolves,', '1,234.56'].map((word) =>
      ({ font: font(family, bold), word, options: { features: ['-liga', '-clig', '-kern'] }, expected: all.width(word, font(family, bold), { features: ['-liga', '-clig', '-kern'] }), family: all.resolve(family) })))),
  };
});

const PAGE = `
import { documentFonts, fontsFor } from ${JSON.stringify(join(import.meta.dirname, '../src/core/fonts/document-fonts.ts'))};
import { canvasFonts } from ${JSON.stringify(join(import.meta.dirname, '../src/core/fonts/canvas-fonts.ts'))};
import { loadExtra } from ${JSON.stringify(join(import.meta.dirname, '../src/core/fonts/extras.ts'))};
globalThis.measure = async (faces, jobs) => {
  const set = globalThis.fonts ?? document.fonts;
  await Promise.all(faces.map(async ({ family, url, weight, italic }) => { const face = new FontFace(family, 'url(' + url + ')', { weight: String(weight), style: italic ? 'italic' : 'normal' }); await face.load(); set.add(face); }));
  const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d'), { likeOffice: false });
  const start = performance.now(), widths = jobs.map(({ font, word, options }) => fonts.width(word, font, options));
  return {
    widths, time: performance.now() - start,
    resolved: ['Calibri', 'Times New Roman', 'Georgia', 'Nothing At All'].map((name) => fonts.resolve(name)),
    metrics: fonts.metrics({ family: 'Carlito', size: 100 }),
  };
};
globalThis.measureEmbedded = async (documents) => {
  const all = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d'), { likeOffice: false }), results = [];
  for (const { fonts, media, jobs } of documents) {
    const opened = {
      fonts,
      media: Object.fromEntries(Object.entries(media).map(([id, data]) => [
        id, { type: '', data: Uint8Array.from(atob(data), (byte) => byte.charCodeAt(0)) },
      ])),
    };
    const refused = [];
    await loadExtra('unpack');           // as addDocumentFonts does
    for (const faces of documentFonts(opened).embedded.values()) for (const { family, data, weight, style } of faces) {
      try { document.fonts.add(await new FontFace(family, data, { weight, style }).load()); } catch (error) { refused.push(family + ' ' + weight + ': ' + error); }
    }
    const own = fontsFor(opened, all);
    results.push({
      refused, widths: jobs.map(({ font, word, options }) => own.width(word, font, options)),
      families: jobs.map(({ font }) => own.resolve(font.family)), same: own === fontsFor(opened, all),
    });
  }
  return results;
};
if (!globalThis.document) {
  globalThis.onmessage = async ({ data }) => {
    try { postMessage(await measure(data.faces, data.jobs)); } catch (error) { postMessage({ error: String(error) }); }
  };
}
`;
const { outputFiles } = await build({ stdin: { contents: PAGE, resolveDir: import.meta.dirname, loader: 'ts' }, bundle: true,
  format: 'esm', write: false });
const script = outputFiles[0]!.text;

const server = createServer(({ url = '/' }, response) => {
  if (url === '/script.js') response.setHeader('content-type', 'text/javascript').end(script);
  else if (url.startsWith('/font/')) response.end(readFileSync(join(root, faces[Number(url.slice(6))]!.file)));
  else response.setHeader('content-type', 'text/html').end('<!doctype html><script type="module" src="/script.js"></script>');
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
// Not as `openBrowser` has it, for in the lab every name of a font leads to some font.
const browser = await chromium.launch(), tab = await browser.newPage();
await tab.goto(address);
await tab.waitForFunction(() => 'measure' in globalThis);

interface Answer { readonly widths: readonly number[]; readonly time: number; readonly resolved: readonly string[];
  readonly metrics: { readonly ascent: number; readonly descent: number }; readonly error?: string }
const input = { faces: faces.map(({ family, weight, italic }, i) => ({ family, weight, italic, url: `${address}/font/${i}` })),
  jobs: jobs.map(({ font, word, options }) => ({ font, word, options })) };
const answers: Readonly<Record<string, Answer>> = {
  window: await tab.evaluate((data) =>
    (globalThis as unknown as { measure(faces: unknown, jobs: unknown): Promise<Answer> }).measure(data.faces, data.jobs), input),
  worker: await tab.evaluate((data) =>
    new Promise<Answer>((resolve) => { const worker = new Worker('/script.js', { type: 'module' });
    worker.onmessage = (event) => resolve(event.data as Answer); worker.postMessage(data); }), input),
};
let failed = false;
for (const [where, { widths, time, resolved, metrics, error }] of Object.entries(answers)) {
  if (error) { console.log(`${where}: ${error}`); failed = true; continue; }
  const bad = jobs.flatMap(({ font, word, options, expected }, i) =>
    (Math.abs(widths[i]! - expected) < 0.02 ? []
    : [`${font.family}${font.bold ? ' bold' : ''} ${options.features?.join() ?? ''} ${word}: ${widths[i]!.toFixed(3)}, not ${expected.toFixed(3)}`]));
  console.log(`${where}: ${jobs.length - bad.length} of ${jobs.length} the same to 0.02 pt, in ${time.toFixed(0)} ms; Calibri, Times New Roman, Georgia, Nothing At All → ${resolved.join(', ')}; Carlito ${metrics.ascent.toFixed(1)}/${metrics.descent.toFixed(1)}`);
  if (bad.length) console.log(`   ${bad.slice(0, 20).join('\n   ')}`);
  failed ||= bad.length > 0 || resolved[2] !== 'Gelasio' || resolved[3] === 'Nothing At All';
}
interface Brought {
  readonly refused: readonly string[]; readonly widths: readonly number[]; readonly families: readonly string[]; readonly same: boolean,
}
const brought = await tab.evaluate(
  (data) => (globalThis as unknown as { measureEmbedded(data: unknown): Promise<Brought[]> }).measureEmbedded(data), embedded,
);
for (const [i, { refused, widths, families, same }] of brought.entries()) {
  const bad = embedded[i]!.jobs.filter(({ expected, family }, k) => Math.abs(widths[k]! - expected) >= 0.02 || families[k] !== family);
  console.log(`a document with ${Object.keys(embedded[i]!.fonts).length} fonts: ${widths.length - bad.length} of ${widths.length} widths the same, ${refused.length} fonts refused`);
  for (const { font, word, expected, family } of bad.slice(0, 10)) {
    console.log(`   ${family}${font.bold ? ' bold' : ''} ${word}, not ${expected.toFixed(3)}`);
  }
  if (refused.length) console.log(`   ${refused.join('\n   ')}`);
  failed ||= bad.length > 0 || refused.length > 0 || !same || !widths.length;
}
await browser.close();
server.close();

// Whether the browsers of the lab have the lab's fonts at all.
const TEXT = 'Wolves 0123', MEASURED = ['Carlito', 'Liberation Serif', 'Noto Sans'];
for (const name of ['chromium', 'firefox', 'webkit'] as const) {
  const lab = await openBrowser(name), page = await lab.newPage();
  const widths = await page.evaluate(({ text, families }) => families.map((family) => {
    const context = new OffscreenCanvas(1, 1).getContext('2d')!;
    context.font = `1000px "${family}", monospace`;
    return context.measureText(text).width;
  }), { text: TEXT, families: MEASURED });
  const bad = MEASURED.flatMap((family, i) => {
    const expected = files.width(TEXT, { family, size: 1000 });
    return Math.abs(widths[i]! - expected) < 2 ? [] : [`${family}: ${widths[i]!.toFixed(0)}, not ${expected.toFixed(0)}`];
  });
  console.log(`${name} of the lab: ${bad.length ? bad.join('; ') : 'has its fonts'}`);
  failed ||= bad.length > 0;
  await lab.close();
}
if (failed) process.exitCode = 1;
