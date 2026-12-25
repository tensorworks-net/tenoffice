// The page that server.ts serves: opens a document and shows a page of it at a time. `?file=` names one of the corpus,
// `?page=` the page to begin with; `?scenes` shows those of test/scenes.ts, with `&worker` painted in one. What became of it is in
// `document.body.dataset`, for test/viewer.browser.ts.
import type { Format, OfficeDocument } from '../../src/core/document/document.ts';
import { canvasFonts } from '../../src/core/fonts/canvas-fonts.ts';
import { documentFonts, fontsFor } from '../../src/core/fonts/document-fonts.ts';
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { paintScene } from '../../src/core/paint/canvas.ts';
import { type Images, imagesIn, loadImages } from '../../src/core/paint/images.ts';
import type { Page, Scene } from '../../src/core/paint/scene.ts';
import type { FontIndex } from '../reference/fonts.ts';
import { layOutWith } from '../lay-out.ts';
import { substitutesOf } from '../substitutes.ts';
// Made by server.ts of the readers and layouts there are: how to load each.
import { layouts, readers } from 'tenoffice:applications';

declare global {
  interface FontFaceSet { add(face: FontFace): this }
}

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = element<HTMLCanvasElement>('page');
const state = document.body.dataset;
const say = (text: string) => { element('status').textContent = text; };

// ---- fonts ----

const index: FontIndex = await (await fetch('/fonts.json')).json();
const families = new Map(Object.keys(index.families).map((name) => [name.toLowerCase(), name]));
const used = new Set<string>(), loaded = new Set<string>();

// New ones when more are loaded, for what they have measured is remembered.
const measuring = (): Fonts => canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!, {
  substitutes: substitutesOf(index), likeOffice: false,
  isThere(name) {
    const family = families.get(name.toLowerCase());
    if (family) used.add(family);
    return family !== undefined;
  },
});
let fonts = measuring();

// The fonts that were asked for and are not there yet. Whether there were any.
async function loadFonts(): Promise<boolean> {
  const wanted = [...used].filter((family) => !loaded.has(family));
  await Promise.all(wanted.flatMap((family) => {
    loaded.add(family);
    return (index.families[family]?.faces ?? []).filter(({ index }) => !index).map(async ({ file, weight, style }) => {
      const face = new FontFace(family, `url(/fonts/${file})`, { weight: String(weight), style: style === 'normal' ? style : 'italic' });
      // Firefox is stricter about what is in a font than others.
      await face.load().then(() => document.fonts.add(face), () => { console.warn(`${file} is refused`); });
    });
  }));
  if (wanted.length) fonts = measuring();
  return wanted.length > 0;
}

// Those in the document's file have to be there before anything is measured.
async function loadOwnFonts(opened: OfficeDocument): Promise<void> {
  const faces = [...documentFonts(opened)?.embedded.values() ?? []].flat();
  await Promise.all(faces.map(async ({ family, data, weight, style }) => {
    try {
      document.fonts.add(await new FontFace(family, data, { weight, style }).load());
    } catch { /* The browser refuses it: another stands in. */ }
  }));
}

// ---- documents ----

let own = fonts;                            // with what the document says about them
let pages: Page[] = [];
let imagesOf: (page: Page) => Promise<Images>;
let current = 0;

async function open(data: Uint8Array, name: string, page = 0): Promise<void> {
  state.status = 'opening';
  try {
    const { app, read } = readers[name.split('.').at(-1)!.toLowerCase()] ?? {};
    const layout = app && layouts[app];
    if (!read || !layout) throw new Error(`Nothing reads or lays out ${name} yet`);
    const format = Object.values(await read()).find((value): value is Format<OfficeDocument> => typeof (value as Format<OfficeDocument>)?.read === 'function')!;
    const opened = await format.read!(data);
    const module = await layout();
    imagesOf = ({ scene }) => loadImages(opened.media, imagesIn(scene), { fonts: own });
    await loadOwnFonts(opened);
    // Which fonts it takes is known when it is laid out, and with them it is laid out again.
    do {
      own = fontsFor(opened, fonts);
      pages = [...await layOutWith(module, opened, { fonts: own }) ?? []];
    } while (await loadFonts());
    if (!pages.length) throw new Error(`${name} has no pages`);
    await show(Math.min(page, pages.length - 1));
  } catch (error) {
    fail(String(error));
    throw error;
  }
}
const fail = (why: string): void => { state.status = 'failed'; say(why); };

async function show(number: number): Promise<void> {
  const page = pages[number];
  if (!page) return;
  current = number;
  const images = await imagesOf(page);
  const scale = (96 / 72) * devicePixelRatio;
  canvas.width = Math.round(page.width * scale);
  canvas.height = Math.round(page.height * scale);
  canvas.style.width = `${canvas.width / devicePixelRatio}px`;
  const context = canvas.getContext('2d')!;
  context.scale(scale, scale);
  const start = performance.now();
  paintScene(context, page.scene, { images, fonts: own, crisp: true });
  say(`Page ${number + 1} of ${pages.length}, painted in ${(performance.now() - start).toFixed(1)} ms`);
  Object.assign(state, { status: 'ready', page: number + 1, pages: pages.length });
}

// The scenes of test/scenes.ts, each a page.
async function openScenes(): Promise<void> {
  const { SCENES, sceneImages } = await import('../../test/scenes.ts');
  const images = await sceneImages();
  imagesOf = async () => images;
  pages = Object.values(SCENES);
  for (const { scene } of pages) for (const family of familiesIn(scene)) fonts.resolve(family);
  await loadFonts();
  own = fonts;
  const number = Number(query.get('page') ?? 1) - 1;
  await (query.has('worker') ? showFromWorker(number) : show(number));
}

async function showFromWorker(number: number): Promise<void> {
  const worker = new Worker('/app/worker.js', { type: 'module' });
  const picture = await new Promise<ImageBitmap>((resolve, reject) => {
    worker.onmessage = ({ data }) => resolve(data);
    worker.onerror = ({ message }) => reject(new Error(message));
    worker.postMessage({ number, scale: (96 / 72) * devicePixelRatio });
  });
  [canvas.width, canvas.height] = [picture.width, picture.height];
  canvas.getContext('2d')!.drawImage(picture, 0, 0);
  say('Painted in a worker');
  state.status = 'ready';
}
const familiesIn = (scene: Scene): string[] => scene.flatMap((item) => (item.type === 'text' ? item.font.family : item.type === 'group' ? familiesIn(item.items) : []));

const openFile = async (file: File | undefined) => file && open(new Uint8Array(await file.arrayBuffer()), file.name);
element<HTMLInputElement>('file').onchange = (event) => openFile((event.target as HTMLInputElement).files?.[0]);
element('previous').onclick = () => show(current - 1);
element('next').onclick = () => show(current + 1);
document.ondragover = (event) => event.preventDefault();
document.ondrop = (event) => { event.preventDefault(); void openFile(event.dataTransfer?.files[0]); };

const query = new URLSearchParams(location.search), wanted = query.get('file');
if (query.has('scenes')) await openScenes();
else if (wanted) {
  const answer = await fetch(`/file?name=${encodeURIComponent(wanted)}`);
  if (answer.ok) await open(new Uint8Array(await answer.arrayBuffer()), decodeURIComponent(answer.headers.get('x-name')!), Number(query.get('page') ?? 1) - 1);
  else fail(await answer.text());
} else state.status = 'waiting';
