// What an application does so that those can use it who do not see its canvas: opens a file, shows its pages on canvases with
// the elements of core/access above them. test/access.browser.ts looks at what comes of it.
import { read } from '@tensorworks-net/tenoffice';
import { AccessLayer, nodesIn, positionOf, trailTo, type AccessNode } from '@tensorworks-net/tenoffice/core/access';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { imagesIn, loadImages, paintScene, rectPath, translation, type Item, type Scene } from '@tensorworks-net/tenoffice/core/paint';
import type { Workbook } from '@tensorworks-net/tenoffice/sheets';
import type { Presentation } from '@tensorworks-net/tenoffice/slides';
import type { WordDocument } from '@tensorworks-net/tenoffice/word';

const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!);
const SCALE = 4 / 3;                       // pixels for a point

interface Shown { readonly canvas: HTMLCanvasElement; readonly layer: AccessLayer; readonly node: AccessNode }
let shown: Shown[] = [];

interface Sheetful { readonly node: AccessNode; readonly scene: Scene; readonly width: number; readonly height: number; readonly treeTime: number }

const timed = <T>(work: () => T): [T, number] => { const start = performance.now(), result = work(); return [result, performance.now() - start]; };

async function word(document: WordDocument, most: number): Promise<Sheetful[]> {
  const [layouts, { accessPage }] = await Promise.all([import('@tensorworks-net/tenoffice/word/layout'), import('@tensorworks-net/tenoffice/word/layout/access')]);
  const layout = layouts.layoutDocument(document, { fonts, ...await layouts.loadPainters(document) }), pages: Sheetful[] = [];
  for (let i = 0; i < most && layout.pageAt(i); i++) {
    const { width, height, scene } = layouts.paintPage(layout.context, layout.pageAt(i)!), [node, treeTime] = timed(() => accessPage(layout, i)!);
    pages.push({ node, scene, width, height, treeTime });
  }
  return pages;
}

async function slides(document: Presentation, most: number): Promise<Sheetful[]> {
  const [layouts, { accessSlide }] = await Promise.all([import('@tensorworks-net/tenoffice/slides/layout'), import('@tensorworks-net/tenoffice/slides/layout/access')]);
  const environment = { fonts, ...await layouts.loadPainters(document) }, { width, height } = document;
  return document.slides.slice(0, most).map((slide) => {
    const scene = layouts.paintSlide(document, slide, environment), [node, treeTime] = timed(() => accessSlide(document, slide, environment));
    return { node, scene, width, height, treeTime };
  });
}

// The upper left of each sheet, as in the window of an application.
async function sheets(document: Workbook, most: number): Promise<Sheetful[]> {
  const [layouts, { accessSheet, accessChartSheet }] = await Promise.all([import('@tensorworks-net/tenoffice/sheets/layout'), import('@tensorworks-net/tenoffice/sheets/layout/access')]);
  const environment = await layouts.prepare(document, { fonts, ...await layouts.loadPainters(document) }), size = { width: 750, height: 500 }, start = { row: 0, column: 0 };
  return document.sheets.flatMap((sheet, i): Sheetful[] => {
    if (i >= most) return [];
    if (layouts.isChartSheet(sheet)) {
      const window = layouts.chartWindowOf(sheet, size), { rect: { x, y }, zoom } = window, items = layouts.paintChartSheet(document, i, window, environment);
      const [node, treeTime] = timed(() => accessChartSheet(document, i, window, environment));
      return [{ node, scene: [{ type: 'group', items, transform: [zoom, 0, 0, zoom, x, y] }], ...size, treeTime }];
    }
    const window = layouts.windowOf(document, i, start, size, environment), { geometry, panes, cells: room } = window;
    const scene = panes.map(({ rect, scroll, cells }): Item => {
      const area = { ...scroll, width: rect.width, height: rect.height }, drawings = layouts.drawingsIn(sheet, geometry, area);
      return { type: 'group', clip: rectPath(rect), items: [{ type: 'group', transform: translation(rect.x - scroll.x, rect.y - scroll.y),
        items: [...layouts.paintCells(document, i, cells, environment, {}, geometry), ...layouts.paintDrawings(document, i, drawings, geometry, environment)] }] };
    });
    const [node, treeTime] = timed(() => accessSheet(document, i, window, environment));
    return [{ node, scene, width: room.x + room.width, height: room.y + room.height, treeTime }];
  });
}

// Opens a file and says what it took, in milliseconds, page by page: for the tree, for its elements, and to paint it.
async function open(url: string, most: number): Promise<object> {
  for (const { layer } of shown) layer.close();
  shown = [];
  document.body.replaceChildren();
  document.title = 'A document';
  document.documentElement.lang = 'en';
  const opened = await read(new Uint8Array(await (await fetch(url)).arrayBuffer()), { name: url });
  const main = document.body.appendChild(document.createElement('main')), times: object[] = [];
  const pages = opened.kind === 'word' ? await word(opened, most) : opened.kind === 'slides' ? await slides(opened, most) : await sheets(opened, most);
  for (const { node, scene, width, height, treeTime } of pages) {
    const frame = main.appendChild(document.createElement('div')), canvas = frame.appendChild(document.createElement('canvas')), layer = new AccessLayer({ fonts });
    frame.style.cssText = `position:relative;margin:10px;width:${width * SCALE}px;height:${height * SCALE}px`;
    Object.assign(canvas, { width: Math.round(width * SCALE), height: Math.round(height * SCALE) });
    canvas.setAttribute('aria-hidden', 'true');
    const context = canvas.getContext('2d')!, images = await loadImages(opened.media, imagesIn(scene), { fonts });
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.scale(SCALE, SCALE);
    const [, paintTime] = timed(() => { paintScene(context, scene, { fonts, images, crisp: true }); });
    frame.append(layer.element);
    const [, layerTime] = timed(() => { layer.show(node, SCALE); }), [, styleTime] = timed(() => layer.element.getBoundingClientRect().height + layer.element.offsetHeight);
    shown.push({ canvas, layer, node });
    times.push({ nodes: [...nodesIn(node)].length, tree: treeTime, layer: layerTime, style: styleTime, paint: paintTime });
  }
  return { pages: times };
}

const pen = new OffscreenCanvas(1, 1).getContext('2d')!;
pen.textRendering = 'geometricPrecision'; // as the elements have it: other letters are a pixel higher or lower
function ascentOf(element: Element): number {
  const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(element); // `font` is empty where there is more to say than it can
  pen.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
  return Math.round(pen.measureText('x').fontBoundingBoxAscent);
}

// How far the letters of the elements are from where they are on the page, in points: only what stands upright.
function places(): object {
  const off: { text: string; page: number; left: number; top: number; right: number }[] = [];
  let count = 0;
  for (const [page, { layer, node }] of shown.entries()) {
    const origin = layer.element.getBoundingClientRect();
    const visit = (one: AccessNode, x: number, y: number): void => {
      if (one.turn || one.unseen) return;
      const own = one.box && one.role !== 'text' ? { x: x + one.box.x, y: y + one.box.y } : { x, y };
      if (one.role === 'text' && one.look && one.box && one.text!.trim()) {
        const element = elementOf(layer, one);
        if (element) {
          const range = document.createRange();
          range.selectNodeContents(element);
          const { left, right, top } = range.getBoundingClientRect(), base = top + ascentOf(element) * SCALE - origin.top, wanted = own.y + one.box.y + one.baseline!;
          count++;
          off.push({ text: one.text!.slice(0, 40), page, left: (left - origin.left) / SCALE - own.x - one.box.x, top: base / SCALE - wanted,
            right: (right - origin.left) / SCALE - own.x - one.box.x - one.box.width });
        }
      }
      for (const child of one.children ?? []) visit(child, own.x, own.y);
    };
    visit(node, 0, 0);
  }
  const by = (key: 'left' | 'top' | 'right'): number[] => off.map((one) => Math.abs(one[key])).sort((a, b) => a - b), share = (all: number[], part: number): number => Math.round((all[Math.floor(all.length * part)] ?? 0) * 100) / 100;
  return { count, left: [share(by('left'), 0.5), share(by('left'), 0.95)], top: [share(by('top'), 0.5), share(by('top'), 0.95)], right: [share(by('right'), 0.5), share(by('right'), 0.95)],
    worst: off.toSorted((a, b) => Math.max(Math.abs(b.left), Math.abs(b.top)) - Math.max(Math.abs(a.left), Math.abs(a.top))).slice(0, 5) };
}

const elements = new WeakMap<AccessLayer, Map<AccessNode, Element>>();
function elementOf(layer: AccessLayer, node: AccessNode): Element | undefined {
  let all = elements.get(layer);
  if (!all) {
    elements.set(layer, (all = new Map()));
    for (const element of layer.element.querySelectorAll('*')) all.set(layer.trailOf(element).at(-1)!, element);
  }
  return all.get(node);
}

// Whether each node is found again from its position in the document. Labels and what stands for something else are not letters there.
function lost(): string[] {
  const wrong: string[] = [];
  for (const { layer, node } of shown) {
    for (const element of layer.element.querySelectorAll('span,p,h1,h2,h3,h4,h5,h6')) {
      const trail = layer.trailOf(element), own = trail.at(-1)!;
      if (own.start === undefined && !own.path) continue;
      const position = positionOf(trail), found = trailTo(node, position);
      if (!found) wrong.push(`${own.role} ${own.text ?? ''} at ${JSON.stringify(position)}`);
    }
  }
  return wrong;
}

// The elements made visible on the page, to see how they lie on the letters.
function reveal(): void {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('.tenoffice-access.tenoffice-access * { color: rgba(255, 0, 0, 0.6) !important } .tenoffice-access.tenoffice-access :is([role=img], [role=math], [role=cell], [role=columnheader], [role=rowheader], [role=gridcell]) { outline: 1px solid blue }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}

const app = { open, places, lost, reveal };
export type AccessApp = typeof app;
Object.assign(globalThis, { app });
