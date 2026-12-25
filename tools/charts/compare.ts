// The charts of real documents beside LibreOffice's, cut out of the pages and the most different ones first:
// `./dev long node tools/charts/compare.ts slides --sample 60 --format pptx` or `… compare.ts 069fef140890`.
// Where a chart is on the page does not count, for that is not up to the chart.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Chart } from '../../src/core/chart/model.ts';
import type { Drawing } from '../../src/core/drawing/model.ts';
import { intersection, pathBounds, sceneBounds, transformRect } from '../../src/core/paint/bounds.ts';
import { readZip } from '../../src/core/package/zip.ts';
import { IDENTITY, multiply, type Matrix, type Page, type Rect, type Scene } from '../../src/core/paint/scene.ts';
import { layOut, pdfOf, picturesOf, rasterized } from '../compare/ours.ts';
import { overlay, strangeness, type Pixels } from '../compare/pictures.ts';
import { ranInQueue } from '../compare/queue.ts';
import { hasReference, readReference, referencePicture } from '../compare/reference.ts';
import { varied } from '../compare/sample.ts';
import type { CorpusDocument } from '../corpus/index.ts';
import { LAB } from '../corpus/source.ts';
import { renderAll } from '../reference/render.ts';
import { type App, APPS, corpus, readDocument } from '../documents.ts';
import { canvas, newCanvas } from '../environment.ts';

const PAGES = 6, MOST_CHARTS = 3, STEP = 8, MISSING = 0.9;
const fileOf = ({ sha256, path, password }: CorpusDocument) => ({ sha256, password, path: join(LAB, 'corpus', path) });

interface Compared {
  readonly document: CorpusDocument;
  readonly page: number;
  readonly kinds: string;
  readonly strange: number;                // see tools/compare/pictures.ts
  readonly theirs: Pixels;
  readonly ours: Pixels;
}

// What tells without reading a file with an application whether it is worth it: names in a ZIP file, the beginnings of
// streams and the names of programs are not compressed.
const OBJECT = /\x09\x08\x10\0\0\x06\x20\0|M\0S\0G\0r\0a\0p\0h\0\.\0C|E\0x\0c\0e\0l\0\.\0C\0h\0a\0r\0t/;
function mayHaveCharts({ path }: CorpusDocument): boolean {
  const file = readFileSync(join(LAB, 'corpus', path)), text = file.toString('latin1');
  if (text.startsWith('\xd0\xcf')) return OBJECT.test(text);
  if (!text.startsWith('PK')) return /office:chart|drawingml\/2006\/chart/.test(text);
  if (!text.includes('META-INF/manifest.xml')) return /\/chart(Ex)?\d+\.xml/.test(text);
  return Buffer.from(readZip(file).get('META-INF/manifest.xml')?.read() ?? []).includes('opendocument.chart');
}

// Has LibreOffice render those that it has not rendered yet.
async function rendered(documents: readonly CorpusDocument[]): Promise<CorpusDocument[]> {
  const missing = documents.filter(({ sha256 }) => !hasReference(sha256));
  if (missing.length) await renderAll(missing, { corpus: join(LAB, 'corpus'), output: join(LAB, 'reference'), temporary: join(LAB, 'tmp'), jobs: 3, log: () => {} });
  return documents.filter(({ sha256 }) => hasReference(sha256));
}

// Those that are on the page as a whole: what a sheet's page cuts off may be cut off elsewhere in LibreOffice's.
function* chartsOn(scene: Scene, outer: Matrix = IDENTITY, seen?: Rect): Generator<{ readonly chart: Chart; readonly place: Rect }> {
  for (const item of scene) {
    if (item.type !== 'group') continue;
    const matrix = item.transform ? multiply(outer, item.transform) : outer, drawing = item.source as Drawing | undefined;
    const [inner] = item.items;
    if (drawing?.type === 'chart' && inner?.type === 'group' && inner.transform) {
      const { width = 0, height = 0 } = drawing.frame ?? sceneBounds(inner.items.slice(0, 1)) ?? {}; // a sheet's anchor holds it, then its area is first
      const place = transformRect(multiply(matrix, inner.transform), { x: 0, y: 0, width, height }), left = seen ? intersection(seen, place) : place;
      if (left.width > place.width - 3 && left.height > place.height - 3) yield { chart: drawing.chart, place };
    } else {
      const own = item.clip && transformRect(matrix, pathBounds(item.clip));
      yield* chartsOn(item.items, matrix, own && seen ? intersection(own, seen) : own ?? seen);
    }
  }
}

function cut({ width, height, data }: Pixels, x: number, y: number, across: number, down: number): Pixels {
  const result = new Uint8ClampedArray(across * down * 4).fill(255);
  const from = Math.max(0, -x), to = Math.min(across, width - x);
  for (let row = Math.max(0, -y); row < Math.min(down, height - y); row++) {
    if (to > from) result.set(data.subarray(((y + row) * width + x + from) * 4, ((y + row) * width + x + to) * 4), (row * across + from) * 4);
  }
  return { width: across, height: down, data: result };
}

// In gray, and as many times smaller.
function smaller({ width, height, data }: Pixels, times: number): Gray {
  const across = Math.floor(width / times), down = Math.floor(height / times), result = new Float32Array(across * down);
  for (let y = 0; y < down * times; y++) {
    for (let x = 0; x < across * times; x++) {
      const at = (y * width + x) * 4;
      result[Math.floor(y / times) * across + Math.floor(x / times)]! += (data[at]! + data[at + 1]! + data[at + 2]!) / (3 * times * times);
    }
  }
  return { width: across, height: down, data: result };
}
interface Gray { readonly width: number; readonly height: number; readonly data: Float32Array }

// How different the picture is from the page there, as a part of all that is on either: 0 is the same and 1 nothing in
// common. So paper without anything on it is no better a place than one with something else.
function difference(picture: Gray, page: Gray, left: number, top: number, step: number): number {
  let sum = 0, all = 1;
  for (let y = 0; y < picture.height; y += step) {
    for (let x = 0; x < picture.width; x += step) {
      const px = left + x, py = top + y, here = 255 - picture.data[y * picture.width + x]!;
      const there = px >= 0 && py >= 0 && px < page.width && py < page.height ? 255 - page.data[py * page.width + px]! : 0;
      sum += Math.abs(here - there);
      all += here + there;
    }
  }
  return sum / all;
}

// Where on the page the picture is most likely to be: looked for in small ones of both, and then closer around the best
// place. How much is different there comes with it.
function find(picture: Pixels, page: Pixels, x: number, y: number): readonly [number, number, number] {
  const small = smaller(picture, STEP), all = smaller(page, STEP), expected = [Math.round(x / STEP), Math.round(y / STEP)] as const;
  // Where it should be, unless another place is clearly better.
  let best: [number, number, number] = [...expected, difference(small, all, ...expected, 1) * 0.8];
  for (let top = -2; top + small.height <= all.height + 2; top++) {
    for (let left = -2; left + small.width <= all.width + 2; left++) {
      const found = difference(small, all, left, top, 1);
      if (found < best[2]) best = [left, top, found];
    }
  }
  const [aroundX, aroundY] = best, fine = smaller(picture, 1), around = smaller(page, 1);
  best = [aroundX * STEP, aroundY * STEP, Infinity];
  for (let top = aroundY * STEP - STEP; top <= aroundY * STEP + STEP; top++) {
    for (let left = aroundX * STEP - STEP; left <= aroundX * STEP + STEP; left++) {
      const found = difference(fine, around, left, top, 3);
      if (found < best[2]) best = [left, top, found];
    }
  }
  return best;
}

const kindsOf = (chart: Chart): string => [...new Set(chart.plots.map(({ type }) => (chart.view ? `${type} 3-D` : type)))].join(', ');

async function compared(document: CorpusDocument): Promise<Compared[]> {
  const opened = await readDocument(fileOf(document)), { meta } = await readReference(document.sha256), dpi = meta.dpi ?? 96, scale = dpi / 72;
  const pages: readonly Page[] = await layOut(opened, PAGES, { now: new Date(meta.rendered) });
  const result: Compared[] = [], different = new Set<Chart>();
  for (const [number, page] of pages.entries()) {
    const charts = [...chartsOn(page.scene)].filter(({ chart, place }) => place.width > 40 && place.height > 40 && !different.has(chart));
    if (!charts.length || result.length >= MOST_CHARTS) continue;
    const [picture] = await rasterized(pdfOf([page], await picturesOf(opened, [page]), { createCanvas: newCanvas }), dpi);
    if (!picture) continue;
    for (const { chart, place } of charts.slice(0, MOST_CHARTS - result.length)) {
      different.add(chart);
      const x = Math.round(place.x * scale), y = Math.round(place.y * scale), width = Math.round(place.width * scale), height = Math.round(place.height * scale);
      const ours = cut(picture, x, y, width, height);
      let best: { left: number; top: number; off: number; page: Pixels } | undefined;
      // In text it is where the lines before it leave it, on a sheet the rows, and there is something to look for.
      for (const other of document.app === 'slides' ? [number] : [number, number - 1, number + 1]) {
        const theirs = other >= 0 ? await referencePicture(document.sha256, other) : undefined;
        if (!theirs || Math.abs(theirs.width / theirs.height - page.width / page.height) > 0.05) continue; // LibreOffice prints sheets that are charts upright
        const [left, top, off] = document.app !== 'slides' ? find(ours, theirs, x, y) : [x, y, 0];
        if (!best || off < best.off * 0.7) best = { left, top, off, page: theirs };
      }
      if (!best || best.off > MISSING) {
        console.log(`${document.sha256.slice(0, 12)} p${number + 1} ${kindsOf(chart)}: not found in LibreOffice's (${best?.off.toFixed(2) ?? 'no such page'})`);
        continue;
      }
      const theirs = cut(best.page, best.left, best.top, width, height);
      result.push({ document, page: number, kinds: kindsOf(chart), strange: strangeness(ours, theirs), theirs, ours });
    }
  }
  return result;
}

// Each in a row: LibreOffice's, ours, and one over the other.
function drawn(some: readonly Compared[], widest: number): Buffer {
  const rows = some.map((one) => ({ one, scale: Math.min(1, widest / one.ours.width) }));
  const { canvas: sheet, context } = canvas((widest + 6) * 3, rows.reduce((sum, { one, scale }) => sum + one.ours.height * scale + 18, 0), '#ddd');
  let y = 0;
  for (const { one, scale } of rows) {
    context.fillStyle = '#a00';
    context.font = '11px "Liberation Sans"';
    context.fillText(`${(one.strange * 100).toFixed(0)}  ${one.document.sha256.slice(0, 12)} p${one.page + 1}  ${one.kinds}  ${one.document.path}`, 2, y + 11);
    for (const [i, picture] of [one.theirs, one.ours, overlay(one.ours, one.theirs)].entries()) {
      const { canvas: own, context: inner } = canvas(picture.width, picture.height);
      const data = inner.createImageData(picture.width, picture.height);
      data.data.set(picture.data);
      inner.putImageData(data, 0, 0);
      sheet.getContext('2d').drawImage(own, i * (widest + 6), y + 14, picture.width * scale, picture.height * scale);
    }
    y += one.ours.height * scale + 18;
  }
  return sheet.toBuffer('image/png');
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { sample: { type: 'string', default: '60' }, format: { type: 'string', multiple: true }, each: { type: 'string', default: '8' }, sheets: { type: 'string', default: '4' }, width: { type: 'string', default: '420' }, name: { type: 'string' } },
});
const app = APPS.find((one) => one === positionals[0]), wanted = positionals.filter((one) => one !== app);
if (wanted.length <= 5 && !app || !await ranInQueue()) {
  const all = await corpus(), found: Compared[] = [], size = Number(values.sample);
  let documents = all.filter((document) => wanted.some((part) => document.sha256.startsWith(part) || document.path.includes(part)));
  if (!wanted.length) {
    documents = [];
    for (const document of varied(all.filter((one) => one.app === (app as App) && one.flags.length === 0 && (!values.format || values.format.includes(one.format))))) {
      if (documents.length >= size) break;
      try { if (mayHaveCharts(document)) documents.push(document); } catch { /* a damaged file */ }
    }
  }
  documents = await rendered(documents);
  for (const document of documents) {
    try {
      found.push(...await compared(document));
    } catch (error) {
      console.log(`${document.sha256.slice(0, 12)} ${document.path}: ${String(error).split('\n')[0]}`);
    }
  }
  found.sort((a, b) => b.strange - a.strange);
  const directory = join(LAB, 'tmp/charts/compare'), name = values.name ?? app ?? 'some', each = Number(values.each);
  mkdirSync(directory, { recursive: true });
  for (const { strange, document, page, kinds } of found) console.log(`${(strange * 100).toFixed(1).padStart(5)} ${document.sha256.slice(0, 12)} p${page + 1} ${kinds.padEnd(16)} ${document.path}`);
  for (let sheet = 0; sheet < Number(values.sheets) && sheet * each < found.length; sheet++) {
    writeFileSync(join(directory, `${name}-${sheet + 1}.png`), drawn(found.slice(sheet * each, (sheet + 1) * each), Number(values.width)));
  }
  const mean = found.reduce((sum, { strange }) => sum + strange, 0) / found.length;
  console.log(`${documents.length} documents, ${new Set(found.map(({ document }) => document)).size} with charts, ${found.length} charts, mean ${(mean * 100).toFixed(1)}; ${directory}/${name}-1.png`);
}
