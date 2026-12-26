// Large presentations as an application has them that is made with care: one picture for each frame, a list of small slides of which only
// those are drawn that are seen, a few at a time. test/slides-speed.browser.ts works on them; how long it all takes is noted here.
import { editPresentation, insertDrawing } from '@tensorworks-net/tenoffice/slides/edit';
import { shape, type DrawingSelection } from '@tensorworks-net/tenoffice/core/drawing/edit';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { showPage, type Page } from '@tensorworks-net/tenoffice/core/paint';
import { bullets, chart, createPresentation, paragraph, picture, pictureFrom, run, solidFill, table, type NewSlide, type Presentation, type Slide } from '@tensorworks-net/tenoffice/slides';
import { slideInput, type PresentationSelection } from '@tensorworks-net/tenoffice/slides/input';
import { overviewInput } from '@tensorworks-net/tenoffice/slides/input/overview';
import { loadPainters, needsPainters, paintSlide, type SlideEnvironment } from '@tensorworks-net/tenoffice/slides/layout';

const WIDE = 160, HIGH = 100, LEFT = 200;  // a slide in the list with its margin, and where the large one begins
const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!);

// ---- what they are ----

const text = 'The quick brown fox jumps over the lazy dog and runs into the wood';
const photo = async (): Promise<Uint8Array> => {
  const canvas = new OffscreenCanvas(5472, 3648), context = canvas.getContext('2d')!;
  for (let i = 0; i < 4000; i++) {
    context.fillStyle = `hsl(${(i * 37) % 360} 60% ${30 + (i % 40)}%)`;
    context.fillRect((i * 7919) % 5472, (i * 104_729) % 3648, 40 + (i % 300), 40 + (i % 200));
  }
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
};

const DECKS: Readonly<Record<string, () => Presentation | Promise<Presentation>>> = {
  slides: () => createPresentation({
    slideNumber: true, slides: Array.from({ length: 300 }, (_, i): NewSlide => ({
      title: `Slide ${i + 1}`,
      content: i % 3 === 0 ? bullets([text, text, text]) : i % 3 === 1 ? chart('column', [['', 'a', 'b'], ['x', i, 20], ['y', 30, i], ['z', 50, 60]]) : table(Array.from({ length: 6 }, (_, row) => ['a', 'b', 'c'].map((name) => `${name} ${row}`))),
    })),
  }),
  shapes: () => createPresentation({
    slides: [{
      layout: 'Blank', content: Array.from({ length: 2000 }, (_, i) => shape(['rect', 'ellipse', 'star5', 'roundRect'][i % 4]!, { x: 10 + (i % 50) * 18.8, y: 10 + Math.floor(i / 50) * 13, width: 16, height: 11 }, {
        fill: solidFill({ theme: `accent${(i % 6) + 1}` as 'accent1' }), ...(i % 5 === 0 && { text: { blocks: [paragraph(run(String(i % 10), { size: 6 }))] } }),
      })),
    }],
  }),
  photo: async () => createPresentation({ slides: [{ layout: 'Blank', content: [picture(pictureFrom(await photo(), 'image/jpeg'), { frame: { x: 200, y: 100, width: 480 } })] }] }),
  table: () => createPresentation({ slides: [{ layout: 'Blank', content: [table(Array.from({ length: 40 }, (_, row) => Array.from({ length: 12 }, (_, column) => paragraph(run(`cell ${row} ${column}`, { size: 6 })))), { frame: { x: 30, y: 10, width: 900 }, rowHeight: 12 })] }] }),
};

// ---- the application ----

document.body.style.margin = '0';
document.body.innerHTML = `<div id=list style="position:absolute;left:0;top:0;width:${LEFT - 20}px;height:100vh;overflow:auto"><div style="position:relative"></div></div>
<div id=slide style="position:absolute;left:${LEFT}px;top:0"><canvas></canvas><i style="position:absolute;width:1px;background:black"></i></div>`;
const list = document.querySelector<HTMLElement>('#list')!, all = document.querySelector<HTMLElement>('#slide')!, canvas = all.querySelector('canvas')!, bar = all.querySelector('i')!, rows = list.firstElementChild as HTMLElement;

let editor = editPresentation<PresentationSelection>(createPresentation()), index = 0, environment: SlideEnvironment = { fonts, ...await loadPainters(editor.document) }, frame = 0, stop = (): void => {};
const small = new Map<string, { readonly canvas: HTMLCanvasElement; slide?: Slide; top?: number }>();

let page: Page | undefined;
function draw(): void {
  frame = 0;
  const begin = performance.now(), { selection } = editor;
  if (selection && 'slides' in selection) index = (selection.slides.at(-1)?.path[1] as number | undefined) ?? index;
  index = Math.max(0, Math.min(index, editor.document.slides.length - 1));
  const { document: shown } = input.shown, slide = shown.slides[index], caret = input.caret;
  if (needsPainters(shown, environment)) void loadPainters(shown).then((painters) => { environment = { ...environment, ...painters }; soon(); });
  page = slide && { width: shown.width, height: shown.height, scene: [...paintSlide(shown, slide, environment), ...input.marks()] };
  if (page) void showPage(canvas, page, { scale: 1, fonts, media: shown.media });
  bar.hidden = !caret;
  if (caret) {
    const { from: [x, y], to: [, bottom] } = caret;
    Object.assign(bar.style, { left: `${x}px`, top: `${y}px`, height: `${bottom - y}px` });
    input.place(x, y, bottom - y);
  }
  note.drawn.push(performance.now() - begin);
  const waiting = note.waiting;
  note.waiting = undefined;
  if (waiting !== undefined) { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { note.late.push(performance.now() - waiting); port1.close(); }; port2.postMessage(0); }
  overviewSoon();
}
const soon = (): void => { frame ||= requestAnimationFrame(draw); };

// The slides that are seen in the list, and for as long as there is time in this frame.
let later = 0;
function drawList(): void {
  later = 0;
  const begin = performance.now(), { slides, width, height } = editor.document, first = Math.floor(list.scrollTop / HIGH), seen = slides.slice(first, first + Math.ceil(list.clientHeight / HIGH) + 1);
  rows.style.height = `${slides.length * HIGH}px`;
  const ids = new Set(seen.map(({ id }) => id));
  for (const [id, { canvas }] of small) if (!ids.has(id)) { canvas.remove(); small.delete(id); }
  for (const [i, slide] of seen.entries()) {
    let own = small.get(slide.id);
    if (!own) {
      own = { canvas: rows.appendChild(document.createElement('canvas')) };
      own.canvas.style.cssText = `position:absolute;left:10px;width:${WIDE}px;height:${HIGH - 10}px;background:silver`;
      small.set(slide.id, own);
    }
    if (own.top !== first + i) { own.top = first + i; own.canvas.style.top = `${own.top * HIGH + 5}px`; }
    if (own.slide === slide) continue;
    if (performance.now() - begin > 6) return overviewSoon();
    own.slide = slide;
    void showPage(own.canvas, { width, height, scene: paintSlide(editor.document, slide, environment) }, { scale: WIDE / width, fonts, media: editor.document.media });
  }
  note.listed.push(performance.now() - begin);
}
const overviewSoon = (): void => { later ||= requestAnimationFrame(drawList); };
list.addEventListener('scroll', overviewSoon);

const pointAt = ({ clientX, clientY }: MouseEvent): [number, number] => { const { left, top } = all.getBoundingClientRect(); return [clientX - left, clientY - top]; };
const start = () => slideInput({ editor, label: 'Slide', zoom: () => 1, changed: soon, sheet: () => ['slides', index], environment: () => environment, pointAt });
let input = start();

// ---- how long it takes ----

const note = { waiting: undefined as number | undefined, handled: [] as number[], drawn: [] as number[], late: [] as number[], listed: [] as number[], frames: [] as number[] };
let began = 0, last = 0;
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup', 'keydown', 'beforeinput', 'input']) {
  window.addEventListener(type, (event) => { began = performance.now(); note.waiting ??= event.timeStamp; }, { capture: true });
  window.addEventListener(type, () => { note.handled.push(performance.now() - began); });
}
const tick = (now: number): void => { if (last) note.frames.push(now - last); last = now; requestAnimationFrame(tick); };
requestAnimationFrame(tick);

const app = {
  async open(name: string): Promise<number> {
    const presentation = await DECKS[name]!(), painters = await loadPainters(presentation), begin = performance.now();
    stop();
    small.clear();
    rows.replaceChildren();
    editor = editPresentation<PresentationSelection>(presentation);
    editor.selection = { drawings: [] };
    index = 0;
    environment = { fonts, ...painters };
    input = start();
    const overview = overviewInput({
      editor, label: 'Slides', current: () => index, environment: () => environment, changed: soon,
      slideAt({ clientX, clientY }) {
        const at = Math.floor((clientY + list.scrollTop) / HIGH);
        return clientX < LEFT - 20 && at < editor.document.slides.length ? { index: at, isBehind: (clientY + list.scrollTop) % HIGH > HIGH / 2 } : undefined;
      },
    });
    const over = (event: MouseEvent): void => { if (input.drawings().over(pointAt(event))) soon(); };
    all.addEventListener('mousemove', over);
    const stops = [() => { all.removeEventListener('mousemove', over); }, input.listen(all), overview.listen(list), editor.on(soon)];
    stop = () => { for (const one of stops) one(); };
    draw();
    return performance.now() - begin;
  },
  select(count: number): void { editor.selection = { drawings: Array.from({ length: count }, (_, i) => ({ path: ['slides', index, 'shapes', i] })) } satisfies DrawingSelection; soon(); },
  add(): void { input.run((document) => insertDrawing(document, ['slides', index, 'shapes'], shape('rect', { x: 50, y: 50, width: 300, height: 80 }))); },
  frame(at: number) { const { x = 0, y = 0, width = 0, height = 0, rotation = 0 } = editor.document.slides[index]!.shapes[at]?.frame ?? {}; return [x, y, width, height, rotation].map(Math.round); },
  scroll(to: number): void { list.scrollTop = to; },
  // How many pixels are not as they would be if all were drawn afresh, and by how much at most, of 255.
  async differs(): Promise<readonly [count: number, most: number]> {
    const fresh = new OffscreenCanvas(1, 1), pixels = (of: HTMLCanvasElement | OffscreenCanvas): Uint8ClampedArray => (of.getContext('2d') as OffscreenCanvasRenderingContext2D).getImageData(0, 0, of.width, of.height).data;
    await showPage(fresh, page!, { scale: 1, fonts, media: editor.document.media });
    const [is, meant] = [pixels(canvas), pixels(fresh)];
    let count = 0, most = 0;
    for (let i = 0; i < meant.length; i += 4) {
      const by = Math.max(...[0, 1, 2].map((part) => Math.abs(is[i + part]! - meant[i + part]!)));
      if (by > 24) count++;                // less comes of rounding, where edges lie over each other
      most = Math.max(most, by);
    }
    return [count, most];
  },
  order: () => editor.document.slides.slice(0, 5).map(({ id }) => id),
  undo(): void { editor.undo(); },
  // What was noted since it was asked for last.
  noted() {
    const { waiting: _, ...noted } = { ...note };
    Object.assign(note, { waiting: undefined, handled: [], drawn: [], late: [], listed: [], frames: [] });
    return noted;
  },
};
export type SpeedApp = typeof app;
Object.assign(globalThis, { app });
