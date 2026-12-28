// What an application does so that those can use it who do not see its canvas: opens a file, shows its pages on canvases with
// the elements of core/access above them. test/access.browser.ts looks at what comes of it.
import { DocumentError, read } from '@tensorworks-net/tenoffice';
import { AccessLayer, Announcer, nodesIn, positionOf, trailTo, type AccessNode } from '@tensorworks-net/tenoffice/core/access';
import { applyAll, type Op } from '@tensorworks-net/tenoffice/core/edit';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { imagesIn, loadImages, paintScene, rectPath, translation, type Item, type Scene } from '@tensorworks-net/tenoffice/core/paint';
import type { Workbook } from '@tensorworks-net/tenoffice/sheets';
import type { Presentation } from '@tensorworks-net/tenoffice/slides';
import type { WordDocument } from '@tensorworks-net/tenoffice/word';

const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!);
const SCALE = 4 / 3;                       // pixels for a point

interface Shown extends Pick<Sheetful, 'node' | 'write'> { readonly canvas: HTMLCanvasElement; readonly layer: AccessLayer }
let shown: Shown[] = [];

// `write` puts letters in the document at a place that the tree gives, and says what the page is then.
interface Sheetful { readonly node: AccessNode; readonly scene: Scene; readonly width: number; readonly height: number; readonly treeTime: number; readonly write: (at: Place, text: string) => AccessNode | undefined }
type Place = ReturnType<typeof positionOf>;
const written = ({ path, offset }: Place, text: string): Op[] => [{ path, delta: [...(offset ? [{ retain: offset }] : []), text ? { insert: text } : { delete: 1 }] }];

const timed = <T>(work: () => T): [T, number] => { const start = performance.now(), result = work(); return [result, performance.now() - start]; };
let lastTree = 0;
const timedTree = <T>(work: () => T): T => { const [node, time] = timed(work); lastTree = time; return node; };

async function word(document: WordDocument, most: number): Promise<Sheetful[]> {
  const [layouts, { accessPage }] = await Promise.all([import('@tensorworks-net/tenoffice/word/layout'), import('@tensorworks-net/tenoffice/word/layout/access')]);
  const layout = layouts.layoutDocument(document, { fonts, ...await layouts.loadPainters(document) }), pages: Sheetful[] = [];
  for (let i = 0; i < most && layout.pageAt(i); i++) {
    const { width, height, scene } = layouts.paintPage(layout.context, layout.pageAt(i)!), [node, treeTime] = timed(() => accessPage(layout, i)!);
    let now = layout;
    pages.push({ node, scene, width, height, treeTime, write: (at, text) => {
      now = now.update(applyAll(now.document, written(at, text)));
      now.pageAt(i);                       // laid out it is anyway
      return timedTree(() => accessPage(now, i));
    } });
  }
  return pages;
}

async function slides(document: Presentation, most: number): Promise<Sheetful[]> {
  const [layouts, { accessSlide }] = await Promise.all([import('@tensorworks-net/tenoffice/slides/layout'), import('@tensorworks-net/tenoffice/slides/layout/access')]);
  const environment = { fonts, ...await layouts.loadPainters(document) }, { width, height } = document;
  return document.slides.slice(0, most).map((slide, i) => {
    const scene = layouts.paintSlide(document, slide, environment), [node, treeTime] = timed(() => accessSlide(document, slide, environment));
    let now = document;
    return { node, scene, width, height, treeTime, write: (at, text) => {
      now = applyAll(now, written(at, text));
      layouts.paintSlide(now, now.slides[i]!, environment); // as somebody sees it who does not listen
      return timedTree(() => accessSlide(now, now.slides[i]!, environment));
    } };
  });
}

// The upper left of each sheet, as in the window of an application.
async function sheets(document: Workbook, most: number): Promise<Sheetful[]> {
  const [layouts, { accessSheet, accessChartSheet }, { enterText, select }] = await Promise.all([
    import('@tensorworks-net/tenoffice/sheets/layout'), import('@tensorworks-net/tenoffice/sheets/layout/access'), import('@tensorworks-net/tenoffice/sheets/edit')]);
  const environment = await layouts.prepare(document, { fonts, ...await layouts.loadPainters(document) }), size = { width: 750, height: 500 }, start = { row: 0, column: 0 };
  return document.sheets.flatMap((sheet, i): Sheetful[] => {
    if (i >= most) return [];
    if (layouts.isChartSheet(sheet)) {
      const window = layouts.chartWindowOf(sheet, size), { rect: { x, y }, zoom } = window, items = layouts.paintChartSheet(document, i, window, environment);
      const [node, treeTime] = timed(() => accessChartSheet(document, i, window, environment));
      return [{ node, scene: [{ type: 'group', items, transform: [zoom, 0, 0, zoom, x, y] }], ...size, treeTime, write: () => undefined }];
    }
    const window = layouts.windowOf(document, i, start, size, environment), { geometry, panes, cells: room } = window;
    const scene = panes.map(({ rect, scroll, cells }): Item => {
      const area = { ...scroll, width: rect.width, height: rect.height }, drawings = layouts.drawingsIn(sheet, geometry, area);
      return { type: 'group', clip: rectPath(rect), items: [{ type: 'group', transform: translation(rect.x - scroll.x, rect.y - scroll.y),
        items: [...layouts.paintCells(document, i, cells, environment, {}, geometry), ...layouts.paintDrawings(document, i, drawings, geometry, environment)] }] };
    });
    const [node, treeTime] = timed(() => accessSheet(document, i, window, environment));
    let now = document;
    return [{ node, scene, width: room.x + room.width, height: room.y + room.height, treeTime, write: ({ path: [, , , row, column] }, text) => {
      const at = { row: row as number, column: column as number };
      now = applyAll(now, enterText(now, select(i, { top: at.row, bottom: at.row, left: at.column, right: at.column }), text).ops);
      const window = layouts.windowOf(now, i, start, size, environment);
      for (const { cells } of window.panes) layouts.paintCells(now, i, cells, environment, {}, window.geometry);
      return timedTree(() => accessSheet(now, i, window, environment));
    } }];
  });
}

// Opens a file and says what it took, in milliseconds, page by page: for the tree, for its elements, and to paint it.
async function open(url: string, most: number, password?: string): Promise<object> {
  for (const { layer } of shown) layer.close();
  shown = [];
  document.body.replaceChildren();
  document.title = 'A document';
  document.documentElement.lang = 'en';
  const opened = await read(new Uint8Array(await (await fetch(url)).arrayBuffer()), { name: url, password }).catch((error: unknown) => {
    if (error instanceof DocumentError && error.reason === 'password') return undefined;
    throw error;
  });
  if (!opened) return { skipped: 'nobody knows its password' };
  const main = document.body.appendChild(document.createElement('main')), times: object[] = [];
  if (opened.kind === 'visio') return { skipped: 'nothing is said about drawings yet' };
  const pages = opened.kind === 'word' ? await word(opened, most) : opened.kind === 'slides' ? await slides(opened, most) : await sheets(opened, most);
  for (const { node, scene, width, height, treeTime, write } of pages) {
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
    shown.push({ canvas, layer, node, write });
    // Once more, when the browser has compiled it all, as it is from the third page on.
    const again = Array.from({ length: 9 }, () => timed(() => { new AccessLayer({ fonts }).show(node, SCALE); })[1]).sort((a, b) => a - b)[4];
    times.push({ nodes: [...nodesIn(node)].length, tree: treeTime, layer: layerTime, again, style: styleTime, paint: paintTime });
  }
  return { pages: times };
}

// Where the browser puts the baseline of an element's letters: something without a height stands on it.
function baselineOf(element: Element): number {
  const probe = document.createElement('span');
  probe.style.cssText = 'display:inline-block;width:0;height:0';
  element.prepend(probe);
  const { bottom } = probe.getBoundingClientRect();
  probe.remove();
  return bottom;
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
          const { left, right } = range.getBoundingClientRect(), base = baselineOf(element) - origin.top, wanted = own.y + one.box.y + one.baseline!;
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

// The elements and what they have, however they came to it.
const said = (node: Node): string => (!(node instanceof Element) ? node.nodeValue ?? '' : `<${node.localName} ${
  [...node.attributes].map(({ name, value }) => (name === 'class' && !value ? '' : `${name}=${value} `)).sort().join('')}>${[...node.childNodes].map(said).join('')}</>`);
const plain = ({ element }: AccessLayer): string => [...element.childNodes].map(said).join('').replace(/id=access\d+-active\d+ |access\d+-/g, ''); // once followed, one keeps its id

// Writes in the middle of each page, letter by letter, and takes it out again. The elements have to be the same then as if they had been
// made for that tree, and only those touched in which something has changed.
function edits(): object[] {
  return shown.flatMap(({ layer, node, write }, page) => {
    const places = [...layer.element.querySelectorAll(node.role === 'sheet' ? '[role=gridcell]' : 'p > span, h1 > span, h2 > span, li > p > span')].flatMap((element) => {
      const trail = layer.trailOf(element), at = positionOf(trail);
      return node.role === 'sheet' ? (at.path[2] === 'grid' ? [at] : []) : at.offset === undefined || !trail.at(-1)!.text?.trim() ? [] : [at];
    });
    const at = places[Math.floor(places.length / 2)];
    if (!at) return [];
    const count = layer.element.querySelectorAll('*').length, steps: object[] = [];
    for (const text of ['x', 'yz ', ...(node.role === 'sheet' ? [''] : ['', '', '', ''])]) {
      const observer = new MutationObserver(() => undefined);
      observer.observe(layer.element, { subtree: true, childList: true, characterData: true, attributes: true });
      const next = write(at, text), [, layerTime] = timed(() => { layer.show(next, SCALE); }), records = observer.takeRecords();
      observer.disconnect();
      const [, styleTime] = timed(() => layer.element.getBoundingClientRect().height + layer.element.offsetHeight), fresh = new AccessLayer({ fonts });
      fresh.show(next, SCALE);
      const [is, wanted] = [plain(layer), plain(fresh)];
      const from = is === wanted ? 0 : Math.max(0, [...wanted].findIndex((letter, i) => letter !== is[i]) - 60);
      steps.push({ page, count, come: records.reduce((sum, { addedNodes }) => sum + addedNodes.length, 0), gone: records.reduce((sum, { removedNodes }) => sum + removedNodes.length, 0),
        touched: new Set(records.filter(({ type }) => type !== 'childList').map(({ target }) => target)).size, tree: lastTree, layer: layerTime, style: styleTime,
        ...(is !== wanted && { wrong: `${is.slice(from, from + 160)} instead of ${wanted.slice(from, from + 160)}` }) });
    }
    return steps;
  });
}

// Shows each page where the one before was, as an application does that keeps its elements while somebody turns the pages.
function turned(): string[] {
  const layer = new AccessLayer({ fonts }), nodes = shown.map(({ node }) => node);
  return [...nodes, ...nodes.toReversed()].flatMap((node, i) => {
    const fresh = new AccessLayer({ fonts });
    layer.show(node, SCALE);
    fresh.show(node, SCALE);
    return plain(layer) === plain(fresh) ? [] : [`${i}: ${node.name}`];
  });
}

// Whether the browser's own search finds a word of each page, there and nowhere else (Chromium's finds nothing with two
// spaces in it), and whether the field with the focus can speak
// for the last thing on a page. What the announcer says has to be there to be heard, and to be another when it is said again.
async function reached(): Promise<string[]> {
  const wrong: string[] = [], selection = getSelection()!, field = document.body.appendChild(document.createElement('textarea'));
  field.setAttribute('aria-label', 'Document');
  for (const { layer } of shown) {
    const words = [...layer.element.querySelectorAll('span')].map((element) => element.childElementCount ? '' : element.textContent.trim().split(/\s{2}/)[0]!), word = words.toSorted((a, b) => b.length - a.length)[0];
    if (word) {
      selection.removeAllRanges();
      const { find } = globalThis as unknown as { find(text: string, exact: boolean, back: boolean, around: boolean): boolean };
      if (!find(word, true, false, true) || !selection.toString().includes(word) || !document.querySelector('main')!.contains(selection.anchorNode)) wrong.push(`not found: ${word}`);
    }
    const last = [...layer.element.querySelectorAll('*')].at(-1), position = last && positionOf(layer.trailOf(last)), target = position && layer.elementAt(position);
    if (!target) continue;
    layer.follow(field, position);
    if (field.getAttribute('aria-activedescendant') !== target.id || !document.getElementById(target.id)) wrong.push(`not followed: ${JSON.stringify(position)}`);
    layer.follow(field, undefined);
    if (field.hasAttribute('aria-activedescendant')) wrong.push('still followed');
  }
  const announcer = new Announcer(), heard: string[] = [], region = announcer.element, observer = new MutationObserver(() => { if (region.textContent) heard.push(region.textContent); });
  document.body.append(region);
  observer.observe(region, { subtree: true, childList: true, characterData: true });
  for (const text of ['Table with 2 rows', 'Table with 2 rows']) { announcer.say(text); await new Promise((done) => setTimeout(done, 300)); }
  if ([...region.children].some((one) => one.getAttribute('aria-live') !== 'polite') || heard.length < 2 || !heard.every((text) => text.trim() === 'Table with 2 rows')) wrong.push(`heard: ${JSON.stringify(heard)}`);
  observer.disconnect();
  region.remove();
  field.remove();
  return wrong;
}

// The elements made visible on the page, to see how they lie on the letters.
function reveal(): void {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('.tenoffice-access.tenoffice-access * { color: rgba(255, 0, 0, 0.6) !important } .tenoffice-access.tenoffice-access :is([role=img], [role=math], [role=cell], [role=columnheader], [role=rowheader], [role=gridcell]) { outline: 1px solid blue }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}

const app = { open, places, lost, edits, turned, reached, reveal };
export type AccessApp = typeof app;
Object.assign(globalThis, { app });
