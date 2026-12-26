// The charts of documents, each beside what somebody else made of it: the picture that Office left with it in the file,
// as it does with embedded objects and with the kinds that older versions do not know, or else LibreOffice's. That gets a
// presentation with all charts that are in ChartML, and one with those of OpenDocument, for this is quick and there they stand
// alone. The others are looked for on its pages. Or LibreOffice draws both, the charts as they are and as this library writes them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import type { Chart } from '../../src/core/chart/model.ts';
import { isNewer, type ChartElement } from '../../src/core/chart/paint/elements.ts';
import { layoutChart } from '../../src/core/chart/paint/paint.ts';
import type { Media, OfficeDocument } from '../../src/core/document/document.ts';
import type { Drawing, ObjectFrame } from '../../src/core/drawing/model.ts';
import { OFFICE_THEME } from '../../src/core/drawing/office-theme.ts';
import type { Theme } from '../../src/core/drawing/theme.ts';
import { intersection, pathBounds, sceneBounds, transformRect } from '../../src/core/paint/bounds.ts';
import { paintScene } from '../../src/core/paint/canvas.ts';
import { loadImages } from '../../src/core/paint/images.ts';
import { IDENTITY, multiply, type Matrix, type Page, type Rect, type Scene } from '../../src/core/paint/scene.ts';
import { layOut, pdfOf, picturesOf, rasterized } from '../compare/ours.ts';
import { likeness, overlay, strangeness, type Pixels } from '../compare/pictures.ts';
import type { Task } from '../compare/pool.ts';
import { hasReference, readReference, referencePicture } from '../compare/reference.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { write } from '../../src/slides/files.ts';
import { openDocument, type OpenedDocument, readDocument } from '../documents.ts';
import { canvas, decodeImage, fonts, newCanvas, paintOptions } from '../environment.ts';
import { drawnDeck, odfChartsIn, odfDeck, type OdfChart } from './decks.ts';
import { chartsIn, type FoundChart } from './find.ts';
import { chartEnvironment, drawChart, presentation, type DrawnChart } from './show.ts';
import { textsIn, type PlacedText } from './texts.ts';

export interface ChartPair {
  readonly sha256: string;
  readonly kinds: string;
  readonly by: 'Office' | 'LibreOffice' | 'nobody';
  readonly strange: number;                // see tools/compare/pictures.ts; more than 1 where nothing was drawn at all
  readonly like: number;
  readonly trouble?: string;
  readonly page?: number;
  readonly part?: string;
  readonly missing?: readonly string[];    // what is written only in Office's picture, or only in ours
  readonly added?: readonly string[];
  readonly picture?: string;               // theirs, ours, and one over the other
}

interface Compared { readonly theirs: Pixels; readonly ours: Pixels }
type Add = (chart: Chart, by: ChartPair['by'], pictures?: Compared, more?: Partial<ChartPair>) => void;

const MOST_PAGES = 40, MOST_CHARTS = 12, LEAST = 40, SCALE = 1.5, STEP = 8, ELSEWHERE = 0.9, WIDEST = 420, GAP = 6;
const IN_CHARTML = /^(doc|dot|xls|xlt|ppt|pot|pps)[xm]$/, IN_ODF = /^o[dt][tsp]$/;
export const isAlone = (format: string): boolean => IN_CHARTML.test(format) || IN_ODF.test(format); // it needs no pages of LibreOffice's

interface Waiting {                        // for LibreOffice's picture
  readonly sha256: string;
  readonly chart: Chart;
  readonly part: string;
  readonly ours: Pixels;
}

export async function chartPairs({ files, output, written }: Task & { type: 'charts' }): Promise<ChartPair[]> {
  const pairs: ChartPair[] = [], inChartML: (Waiting & { readonly found: FoundChart })[] = [], inOdf: { readonly sha256: string; readonly found: OdfChart }[] = [];
  const adding = (sha256: string): Add => (chart, by, pictures, more = {}) => {
    const picture = join(output, `${sha256.slice(0, 12)}-${pairs.length + 1}.webp`);
    if (pictures) writeFileSync(picture, strip([pictures.theirs, pictures.ours, overlay(pictures.ours, pictures.theirs)]));
    pairs.push({ sha256, kinds: kindsOf(chart), by, strange: pictures ? strangeness(pictures.ours, pictures.theirs) : 0, like: pictures ? likeness(pictures.ours, pictures.theirs) : 0, ...(pictures && { picture }), ...more });
  };
  mkdirSync(output, { recursive: true });
  for (const file of files) {
    const add = adding(file.sha256);
    try {
      const opened = await readDocument(file), done = await aloneIn(opened, add);
      if (IN_CHARTML.test(opened.format)) inChartML.push(...(await foundIn(file.path, add)).map((one) => ({ sha256: file.sha256, chart: one.found.chart, part: one.found.part, ...one })));
      else if (IN_ODF.test(opened.format)) inOdf.push(...odfChartsIn(file.path).filter(({ width, height }) => width >= LEAST && height >= LEAST).slice(0, MOST_CHARTS).map((found) => ({ sha256: file.sha256, found })));
      else if (hasReference(file.sha256)) await alongPages(opened, file.sha256, done, add);
    } catch (error) {
      add(NOTHING, 'nobody', undefined, { strange: 4, trouble: said(error) });
    }
  }
  const compare = (waiting: readonly Waiting[], pictures: readonly (Picture | undefined)[]): void => {
    for (const [i, { sha256, chart, part, ours }] of waiting.entries()) {
      const picture = pictures[i];
      if (picture) adding(sha256)(chart, 'LibreOffice', { theirs: onCanvas(picture, ours, picture), ours }, { part });
      else adding(sha256)(chart, 'nobody', undefined, { part, trouble: 'LibreOffice has no picture of it' });
    }
  };
  const fromChartML = inChartML.map(({ found }) => found), fromOdf = inOdf.map(({ found }) => found);
  compare(await redrawn(inChartML, fromChartML, (some) => written === 'pptx' ? presentation(some, true) : inFormat(presentation(some, false), 'pptx', written), written), await inDecks(fromChartML, (some) => presentation(some, false), 'pptx'));
  if (fromOdf.length) {
    const ours = await oursOf(odfDeck(fromOdf)), waiting = inOdf.map(({ sha256, found: { part } }, i) => ({ sha256, part, chart: ours[i]?.chart ?? NOTHING, ours: ours[i]?.picture ?? BLANK }));
    compare(await redrawn(waiting, fromOdf, (some) => inFormat(odfDeck(some), 'odp', written), written), await inDecks(fromOdf, odfDeck, 'odp'));
  }
  return pairs;
}

const NOTHING: Chart = { plots: [], axes: [], series: [] }, BLANK: Pixels = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
type Written = NonNullable<(Task & { type: 'charts' })['written']>;
type Picture = Awaited<ReturnType<typeof loadImage>>;

// The deck as this library writes it after reading it.
async function inFormat(deck: Uint8Array, from: Written, to: Written = from): Promise<Uint8Array> {
  const { document } = await openDocument(deck, `charts.${from}`);
  return write(document as Presentation, to);
}

// With `written`, instead of our pictures LibreOffice's of what we wrote.
async function redrawn<Found, One extends Waiting>(waiting: readonly One[], found: readonly Found[], deck: (some: readonly Found[]) => Uint8Array | Promise<Uint8Array>, written: Written | undefined): Promise<readonly Waiting[]> {
  if (!written) return waiting;
  const pictures = await inDecks(found, deck, written);
  return waiting.map((one, i) => { const picture = pictures[i]; return { ...one, ours: picture ? onCanvas(picture, one.ours, picture) : { ...one.ours, data: new Uint8ClampedArray(one.ours.data.length).fill(255) } }; });
}

// One that LibreOffice cannot open does not cost the others their pictures.
async function inDecks<Found>(found: readonly Found[], deck: (some: readonly Found[]) => Uint8Array | Promise<Uint8Array>, format: Written): Promise<(Picture | undefined)[]> {
  if (!found.length) return [];
  const all = await drawnDeck(await deck(found), format, found.length, SCALE), half = found.length >> 1;
  return all.some((one) => one) || !half ? all : [...await inDecks(found.slice(0, half), deck, format), ...await inDecks(found.slice(half), deck, format)];
}

// The charts of a deck as we read and draw them.
// The charts of a deck of OpenDocument, one on each page.
export async function chartsOfDeck(deck: Uint8Array): Promise<(DrawnChart | undefined)[]> {
  const { document } = await openDocument(deck, 'charts.odp'), { slides, media = {} } = document as Presentation, theme = themeOf(document);
  return slides.map(({ shapes: [drawing] }) => {
    const { chart, frame } = drawing && isShown(drawing) ? drawing : {};
    return chart && frame && { chart, media, theme, width: frame.width, height: frame.height, transparent: true };
  });
}
const oursOf = async (deck: Uint8Array) => Promise.all((await chartsOfDeck(deck)).map(async (drawn) => drawn && { chart: drawn.chart, picture: pixelsOf(await drawChart(drawn, SCALE)) }));

const said = (error: unknown): string => String((error as Error).stack ?? error).split('\n').slice(0, 3).join(' ');

// Each by itself, so that one that fails or has nothing on it is known wherever it is in the document, and embedded ones beside
// their pictures. Gives those that need no other.
async function aloneIn({ app, document }: OpenedDocument, add: Add): Promise<Set<Chart>> {
  const done = new Set<Chart>(), theme = themeOf(document), { media = {} } = document as { readonly media?: Readonly<Record<string, Media>> };
  for (const { chart, frame, image } of objectsIn({ ...document, media: undefined })) {
    if (done.has(chart) || done.size >= MOST_CHARTS) continue;
    const { width = 360, height = 216 } = frame ?? {}, drawn: DrawnChart = { chart, width, height, media, theme, transparent: app !== 'sheets' };
    try {
      const { scene } = layoutChart(chart, width, height, await chartEnvironment(drawn));
      if (hasValues(chart) && !isDrawn(scene)) add(chart, 'nobody', undefined, { strange: 2, trouble: 'nothing of its series is drawn' });
      else if (image?.media !== undefined && width >= LEAST && height >= LEAST) {
        const images = await loadImages(media, [image.media], { decode: decodeImage, fonts }), saved = images.get(image.media);
        if (!saved) continue;
        const theirs = saved.scene ? [...textsIn(saved.scene, [width / saved.width, 0, 0, height / saved.height, 0, 0])] : [], ours = theirs.length ? [...textsIn(scene)] : [];
        const picture = await drawChart(drawn, SCALE), { canvas: office, context } = canvas(picture.width, picture.height);
        paintScene(context, [{ type: 'image', image: image.media, bounds: { x: 0, y: 0, width: office.width, height: office.height } }], { ...paintOptions, crisp: true, images });
        add(chart, 'Office', { theirs: pixelsOf(office), ours: pixelsOf(picture) }, { missing: onlyIn(theirs, ours), added: onlyIn(ours, theirs) });
      } else continue;
    } catch (error) {
      add(chart, 'nobody', undefined, { strange: 3, trouble: said(error) });
    }
    done.add(chart);
  }
  return done;
}

// Those in ChartML, as files have them. The newer kinds have a picture for older versions, and LibreOffice draws few of them.
async function foundIn(path: string, add: Add): Promise<{ readonly found: FoundChart; readonly ours: Pixels }[]> {
  const waiting: { found: FoundChart; ours: Pixels }[] = [];
  for (const found of chartsIn(path).slice(0, MOST_CHARTS)) {
    const { chart, saved, part, width, height } = found;
    if (width < LEAST || height < LEAST) continue;
    try {
      const ours = pixelsOf(await drawChart(found, SCALE));
      if (saved) add(chart, 'Office', { theirs: onCanvas(await loadImage(saved), ours), ours }, { part });
      else if (!chart.plots.some(isNewer)) waiting.push({ found, ours });
    } catch (error) {
      add(chart, 'nobody', undefined, { part, strange: 3, trouble: said(error) });
    }
  }
  return waiting;
}

// As large as ours, or from its top left corner what is as large.
function onCanvas(image: Picture, { width, height }: Pixels, from?: unknown): Pixels {
  const { canvas: copy } = canvas(width, height), context = copy.getContext('2d');
  if (from) context.drawImage(image, 0, 0); else context.drawImage(image, 0, 0, width, height);
  return pixelsOf(copy);
}

// ---- in the document ----

type Shown = Pick<ObjectFrame, 'image' | 'frame'> & { readonly chart: Chart };
const isShown = (value: object): value is Shown => 'type' in value && (value.type === 'object' || value.type === 'chart') && 'chart' in value;

function* objectsIn(value: unknown, seen = new Set<unknown>()): Generator<Shown> {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value) || seen.has(value)) return;
  seen.add(value);
  if (isShown(value)) yield value;
  else for (const inner of Object.values(value)) yield* objectsIn(inner, seen);
}

// The first master says which color of the theme is that of text.
type ColorMap = Partial<Record<'tx1' | 'bg1' | 'tx2' | 'bg2', string>>;
function themeOf(document: OfficeDocument): Theme {
  const { theme, themes = {}, masters = {} } = document as { readonly theme?: Theme; readonly themes?: Readonly<Record<string, Theme>>; readonly masters?: Readonly<Record<string, { readonly colorMap?: ColorMap }>> };
  const own = theme ?? Object.values(themes)[0] ?? OFFICE_THEME, { tx1 = 'dk1', bg1 = 'lt1', tx2 = 'dk2', bg2 = 'lt2' }: ColorMap = Object.values(masters)[0]?.colorMap ?? {};
  const colorOf = (name: string): Theme['colors']['dk1'] => own.colors[name as 'dk1'] ?? own.colors.dk1;
  return { ...own, colors: { ...own.colors, dk1: colorOf(tx1), lt1: colorOf(bg1), dk2: colorOf(tx2), lt2: colorOf(bg2) } };
}

const kindsOf = (chart: Chart): string => [...new Set(chart.plots.map(({ type, horizontal }) => `${horizontal ? 'lying ' : ''}${type}${chart.view ? ' 3-D' : ''}`))].join(', ');
const hasValues = ({ series }: Chart): boolean => series.some(({ hidden, values }) => !hidden && values?.values.some((value) => typeof value === 'number' && value !== 0));
const isDrawn = (scene: Scene): boolean => scene.some((item) => (item.source as ChartElement | undefined)?.element === 'series' || (item.type === 'group' && isDrawn(item.items)));

// Lines may break elsewhere: only what no line of the other has in it counts.
function onlyIn(some: readonly PlacedText[], others: readonly PlacedText[]): string[] {
  const all = others.map(({ text }) => text).join(' ');
  return others.length ? [...new Set(some.filter(({ text }) => text && !all.includes(text)).map(({ text }) => text))] : [];
}

// ---- on LibreOffice's pages ----

// Where a chart is on the page does not count, for that is not up to the chart.
async function alongPages(opened: OpenedDocument, sha256: string, done: Set<Chart>, add: Add): Promise<void> {
  const { meta } = await readReference(sha256), dpi = meta.dpi ?? 96, scale = dpi / 72;
  const pages: readonly Page[] = await layOut(opened, MOST_PAGES, { now: new Date(meta.rendered), likeLibreOffice: true });
  let count = 0;
  for (const [number, page] of pages.entries()) {
    const charts = [...chartsOn(page.scene)].filter(({ chart, place }) => place.width >= LEAST && place.height >= LEAST && !done.has(chart) && !chart.plots.some(isNewer));
    if (!charts.length || count >= MOST_CHARTS) continue;
    const [picture] = await rasterized(pdfOf([page], await picturesOf(opened, [page]), { createCanvas: newCanvas }), dpi);
    if (!picture) continue;
    for (const { chart, place } of charts) {
      done.add(chart);
      if (++count > MOST_CHARTS) break;
      const x = Math.round(place.x * scale), y = Math.round(place.y * scale), width = Math.round(place.width * scale), height = Math.round(place.height * scale);
      const ours = cut(picture, x, y, width, height);
      let best: { left: number; top: number; off: number; page: Pixels } | undefined;
      // In text it is where the lines before it leave it, on a sheet the rows, and there is something to look for.
      for (const other of opened.app === 'slides' ? [number] : [number, number - 1, number + 1]) {
        const theirs = other >= 0 ? await referencePicture(sha256, other) : undefined;
        if (!theirs || Math.abs(theirs.width / theirs.height - page.width / page.height) > 0.05) continue; // LibreOffice prints sheets that are charts upright
        const [left, top, off] = opened.app !== 'slides' ? find(ours, theirs, x, y) : [x, y, 0];
        if (!best || off < best.off * 0.7) best = { left, top, off, page: theirs };
      }
      if (!best || best.off > ELSEWHERE) add(chart, 'nobody', undefined, { page: number + 1, trouble: `not found on LibreOffice's page` });
      else add(chart, 'LibreOffice', { theirs: cut(best.page, best.left, best.top, width, height), ours }, { page: number + 1 });
    }
  }
}

// Those that are on the page as a whole: what a sheet's page cuts off may be cut off elsewhere in LibreOffice's.
function* chartsOn(scene: Scene, outer: Matrix = IDENTITY, seen?: Rect): Generator<{ readonly chart: Chart; readonly place: Rect }> {
  for (const item of scene) {
    if (item.type !== 'group') continue;
    const matrix = item.transform ? multiply(outer, item.transform) : outer, drawing = item.source as Drawing | undefined, [inner] = item.items;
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

// ---- pictures ----

const pixelsOf = (one: Awaited<ReturnType<typeof drawChart>>): Pixels => one.getContext('2d').getImageData(0, 0, one.width, one.height);

// Beside each other, each no wider than WIDEST
function strip(pictures: readonly Pixels[]): Buffer {
  const scale = Math.min(1, WIDEST / Math.max(...pictures.map(({ width }) => width))), height = Math.max(...pictures.map((one) => one.height));
  const { canvas: sheet } = canvas((WIDEST + GAP) * pictures.length, height * scale, '#ddd'), context = sheet.getContext('2d');
  context.imageSmoothingQuality = 'high';
  for (const [i, { width, height, data }] of pictures.entries()) {
    const { canvas: own, context: inner } = canvas(width, height), copy = inner.createImageData(width, height);
    copy.data.set(data);
    inner.putImageData(copy, 0, 0);
    context.drawImage(own, i * (WIDEST + GAP), 0, width * scale, height * scale);
  }
  return sheet.toBuffer('image/webp', 90);
}
