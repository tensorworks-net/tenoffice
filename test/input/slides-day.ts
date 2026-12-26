// A small program for presentations, as somebody would write it with this library: the slides beside each other on the left, the one to
// work on, its notes, and buttons for what has no key. test/slides-day.browser.ts makes whole presentations in it by hand.
import { newChart, setCells, setLegend, tableOf, type ChartSelection } from '@tensorworks-net/tenoffice/core/chart/edit';
import {
  align, distribute, group, insertColumns, insertRows, pictureFrom, reorder, setCellFill, setLook, shape, table, textBox, ungroup, type DrawingSelection,
} from '@tensorworks-net/tenoffice/core/drawing/edit';
import { DIAGRAM_LAYOUTS, insertDiagram } from '@tensorworks-net/tenoffice/core/drawing/edit/diagram';
import { cropping, eraser, highlighter, pen, PointEditing, pointByPoint, scribble } from '@tensorworks-net/tenoffice/core/drawing/edit/pointer/modes';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { showPage } from '@tensorworks-net/tenoffice/core/paint';
import type { Edit } from '@tensorworks-net/tenoffice/core/edit';
import type { Command } from '@tensorworks-net/tenoffice/core/text/edit/input';
import { createPresentation, createTheme, plainText, read, write, type Presentation, type PresentationFormat, type Slide } from '@tensorworks-net/tenoffice/slides';
import {
  addAnimation, addSlide, editPresentation, formatParagraphs, formatText, insertDrawing, insertMedia, insertPictureOn, notesPath, selectSlides, setFooters, setNotes, setSlideSize, setTheme,
  setTransition, resizeText, toggleBullets, toggleText, transitionForAll, type SlideSelection,
} from '@tensorworks-net/tenoffice/slides/edit';
import { EFFECTS } from '@tensorworks-net/tenoffice/slides/edit/effects';
import { onCells, onDrawn, onText, slideInput, type PresentationSelection } from '@tensorworks-net/tenoffice/slides/input';
import { overviewInput } from '@tensorworks-net/tenoffice/slides/input/overview';
import { fitting, loadPainters, needsPainters, paintSlide, type SlideEnvironment } from '@tensorworks-net/tenoffice/slides/layout';

type Do = Command<Presentation, PresentationSelection>;

document.body.insertAdjacentHTML('beforeend', `<style>
  body { margin: 0; font: 13px sans-serif; background: #ddd }
  #bar { position: fixed; inset: 0 0 auto 0; height: 84px; background: white; overflow: hidden }
  #bar button, #bar select { font: 12px sans-serif; height: 22px; margin: 2px 0 2px 2px; padding: 0 4px }
  #list { position: fixed; left: 0; top: 84px; bottom: 0; width: 160px; overflow: auto; background: #eee }
  #list canvas { position: absolute; left: 14px; background: white } #list canvas.chosen { outline: 2px solid #d24726 } #list hr { position: absolute; left: 10px; width: 140px; margin: 0; border: 1px solid #d24726 }
  #stage { position: fixed; left: 180px; top: 94px; background: white } #stage canvas { display: block }
  #caret { position: absolute; width: 1px; background: black }
  textarea { position: fixed; left: 180px; bottom: 8px; width: 700px; height: 60px; box-sizing: border-box }
  #data { position: fixed; right: 8px; top: 94px; background: white; padding: 4px } #data input { width: 74px; box-sizing: border-box }
</style><div id=bar></div><div id=list><div style="position:relative"></div></div><div id=stage><canvas></canvas><i id=caret></i></div><textarea placeholder="Notes"></textarea><div id=data hidden></div>`);
const find = <T extends HTMLElement>(what: string): T => document.querySelector<T>(what)!;
const bar = find('#bar'), list = find('#list'), rows = list.firstElementChild as HTMLElement, stage = find('#stage'), canvas = find<HTMLCanvasElement>('#stage canvas'), mark = find('#caret');
const notes = find<HTMLTextAreaElement>('textarea'), data = find('#data');

const HIGH = 88, SMALL = 128;              // pixels: a slide in the list with its margin, and how wide it is there
const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!);
let editor = editPresentation<PresentationSelection>(createPresentation()), index = 0, isTheList = false;
let environment: SlideEnvironment = { fonts, ...await loadPainters(editor.document) }, frame = 0, loading: Promise<void> | undefined, stop = (): void => {};
let input = slideInput(options()), overview = overviewInput(listOptions());

// ---- what is seen ----

// On the slide to work on empty places say what they are for.
let prompted: { readonly of: SlideEnvironment; readonly environment: SlideEnvironment } | undefined;
function prompting(): SlideEnvironment {
  if (prompted?.of !== environment) prompted = { of: environment, environment: { ...environment, prompts: true } };
  return prompted.environment;
}

const zoom = (): number => { const { width, height } = editor.document; return Math.min((innerWidth - 200) / width, (innerHeight - 180) / height); };
const later = (): void => { frame ||= requestAnimationFrame(show); };

function show(): void {
  frame = 0;
  follow();
  index = Math.max(0, Math.min(index, editor.document.slides.length - 1));
  const { document: shown } = input.shown, slide = shown.slides[index], scale = zoom(), { caret } = input;
  if (!loading && needsPainters(shown, environment)) {
    loading = loadPainters(shown).then((painters) => { environment = { ...environment, ...painters }; loading = undefined; later(); });
  }
  if (slide) void showPage(canvas, { width: shown.width, height: shown.height, scene: [...paintSlide(shown, slide, prompting()), ...input.marks()] }, { scale, fonts, media: shown.media });
  mark.hidden = !caret;
  if (caret) {
    const { from: [x, y], to: [right, bottom] } = caret;
    Object.assign(mark.style, { left: `${x * scale}px`, top: `${y * scale}px`, height: `${Math.hypot(right - x, bottom - y) * scale}px` });
    input.place(x * scale, y * scale, (bottom - y) * scale);
  }
  showList();
  if (document.activeElement !== notes) notes.value = notesOf(index);
  showData();
}

// The one to work on is the last that was chosen.
function follow(): void {
  const { selection } = editor;
  if (selection && 'slides' in selection) index = (selection.slides.at(-1)?.path[1] as number | undefined) ?? index;
}

const small = new Map<string, { readonly canvas: HTMLCanvasElement; of?: readonly unknown[] }>(), line = rows.appendChild(document.createElement('hr'));
let seen = 0;                              // the one that the list was last scrolled to
function showList(): void {
  const { document: shown } = editor, { slides, masters, layouts, themes } = shown, gone = new Set(small.keys()), { chosen, goal } = overview;
  rows.style.height = `${slides.length * HIGH}px`;
  slides.forEach((slide: Slide, i) => {
    gone.delete(slide.id);
    let own = small.get(slide.id);
    if (!own) small.set(slide.id, own = { canvas: rows.appendChild(document.createElement('canvas')) });
    own.canvas.style.top = `${i * HIGH + 8}px`;
    own.canvas.className = i === index || chosen.includes(i) ? 'chosen' : '';
    const of = [slide, masters, layouts, themes, environment, i, shown.width];
    if (i === index && seen !== index) own.canvas.scrollIntoView({ block: 'nearest' });
    if (own.of?.every((one, j) => one === of[j])) return;
    own.of = of;
    void showPage(own.canvas, { width: shown.width, height: shown.height, scene: paintSlide(shown, slide, environment) }, { scale: Math.min(SMALL / shown.width, (HIGH - 16) / shown.height), fonts, media: shown.media });
  });
  seen = index;
  for (const id of gone) { small.get(id)!.canvas.remove(); small.delete(id); }
  line.hidden = goal === undefined;
  line.style.top = `${(goal ?? 0) * HIGH}px`;
}

const notesOf = (at: number): string => {
  const path = notesPath(editor.document, at), shapes = editor.document.slides[at]?.notes?.shapes, holder = path && shapes?.[path[4] as number];
  return holder?.type === 'shape' && holder.text ? plainText(holder.text).replace(/\n$/, '') : '';
};
notes.addEventListener('input', () => { editor.apply(setNotes(editor.document, undefined, index, notes.value).ops, { join: 'notes' }); });

// The cells of a chart, to be typed into.
let isData = false;
function showData(): void {
  const { chart } = input, frame = chart && editor.document.slides[index]?.shapes[chart.path[3] as number];
  data.hidden = !isData || !chart || (frame?.type !== 'chart');
  if (data.hidden || frame?.type !== 'chart' || !chart) { isData &&= chart !== undefined; return; }
  const { columns, rows } = tableOf(frame.chart), at = (row: number, column: number) => (row ? columns[column]?.cells[row - 1] : columns[column]?.name) ?? '';
  const inputs = [...data.querySelectorAll('input')], cells = Array.from({ length: (rows + 2) * (columns.length + 1) }, (_, i) => [Math.floor(i / (columns.length + 1)), i % (columns.length + 1)] as const);
  if (inputs.length !== cells.length) {
    data.innerHTML = Array.from({ length: rows + 2 }, () => `<div>${'<input>'.repeat(columns.length + 1)}</div>`).join('');
    [...data.querySelectorAll('input')].forEach((cell, i) => { cell.addEventListener('change', () => { setCell(chart, ...cells[i]!, cell.value); }); });
    if (inputs.includes(document.activeElement as HTMLInputElement)) (data.querySelectorAll('input')[0] as HTMLInputElement).focus();
  }
  [...data.querySelectorAll('input')].forEach((cell, i) => { if (cell !== document.activeElement) cell.value = String(at(...cells[i]!)); });
}
const setCell = (chart: ChartSelection, row: number, column: number, value: string): void => {
  editor.apply(setCells(editor.document, chart, row, column, [[value.trim() === '' ? null : Number.isFinite(Number(value)) ? Number(value) : value]]).ops);
};

// ---- what is done ----

function options(): Parameters<typeof slideInput>[0] {
  return {
    editor, label: 'Slide', zoom, changed: later,
    sheet: () => (editor.document.slides.length ? ['slides', index] : undefined),
    environment: prompting,
    pointAt: ({ clientX, clientY }) => { const { left, top } = stage.getBoundingClientRect(), scale = zoom(); return [(clientX - left) / scale, (clientY - top) / scale]; },
  };
}
function listOptions(): Parameters<typeof overviewInput>[0] {
  return {
    editor, label: 'Slides', current: () => index, environment: () => environment, changed: later,
    slideAt({ clientX, clientY }) {
      const y = clientY - list.getBoundingClientRect().top + list.scrollTop, at = Math.floor(y / HIGH);
      return clientX < 160 && at >= 0 && at < editor.document.slides.length ? { index: at, isBehind: y % HIGH > HIGH / 2 } : undefined;
    },
  };
}

function start(presentation: Presentation): void {
  stop();
  editor = editPresentation<PresentationSelection>(presentation);
  [input, overview, index] = [slideInput(options()), overviewInput(listOptions()), 0];
  for (const { canvas } of small.values()) canvas.remove();
  small.clear();
  const stops = [input.listen(stage), overview.listen(list), editor.on(later)];
  stop = () => { for (const one of stops) one(); };
  show();
  input.focus();
}
stage.addEventListener('pointermove', ({ clientX, clientY }) => { const { left, top } = stage.getBoundingClientRect(), scale = zoom(); stage.style.cursor = input.cursor([(clientX - left) / scale, (clientY - top) / scale]) ?? ''; });
list.addEventListener('focusin', () => { isTheList = true; });
stage.addEventListener('focusin', () => { isTheList = false; });

const run = (command: Do): void => { (isTheList ? overview : input).run(command); };
const list_ = (): readonly ['slides', number, 'shapes'] => ['slides', index, 'shapes'];
// What is done to slides is done to those that are chosen in the list, or to the one that is seen. What is selected on it stays so.
const onSlide = (command: (document: Presentation, selection: SlideSelection) => Edit<SlideSelection>): Do => (document, selection) => {
  const isOwn = selection !== undefined && 'slides' in selection, edit = command(document, isOwn ? selection : selectSlides(index));
  return { ops: edit.ops, selection: isOwn ? edit.selection : selection! };
};
const chooseFile = (accept: string): Promise<File> => new Promise((done) => {
  const field = Object.assign(document.createElement('input'), { type: 'file', accept });
  field.addEventListener('change', () => { done(field.files![0]!); });
  field.click();
});
const mediaOf = async (file: Blob, name?: string) => pictureFrom(new Uint8Array(await file.arrayBuffer()), file.type, name);

async function firstImageOf(file: File): Promise<Blob> {
  const video = Object.assign(document.createElement('video'), { src: URL.createObjectURL(file), muted: true });
  await new Promise((done, fail) => { video.onseeked = done; video.onerror = fail; video.currentTime = 0.05; }); // before that some browsers have nothing to draw
  const picture = new OffscreenCanvas(video.videoWidth, video.videoHeight);
  picture.getContext('2d')!.drawImage(video, 0, 0);
  return picture.convertToBlob({ type: 'image/png' });
}

const THEMES = {
  Office: undefined,
  Harbor: createTheme({ name: 'Harbor', headings: 'Georgia', text: 'Verdana', colors: { dk2: '12344A', lt2: 'EAF1F4', accent1: '1F6F8B', accent2: 'E07A3F', accent3: '7A9E7E', accent4: 'F2B544', accent5: '5B4B8A', accent6: 'B5443C' } }),
  School: createTheme({ name: 'School', headings: 'Trebuchet MS', text: 'Trebuchet MS', colors: { dk2: '2D3A2E', lt2: 'F3F6EC', accent1: '4C7D3A', accent2: 'C5872B', accent3: '2F6690', accent4: 'A23E48', accent5: '6C5B7B', accent6: '3A7D7C' } }),
};
const COLORS = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'bg1', 'bg2', 'tx1', 'tx2'] as const;
const SHAPES = ['rect', 'roundRect', 'ellipse', 'diamond', 'hexagon', 'rightArrow', 'star5', 'cloud', 'wedgeRoundRectCallout', 'flowChartDocument'];
const solid = (theme: (typeof COLORS)[number]) => ({ type: 'solid', color: { theme } }) as const;
const draw = (tool: Parameters<ReturnType<typeof input.drawings>['draw']>[0]): void => { input.drawings().draw(tool); input.focus(); };
const layoutNamed = (name: string): string | undefined => Object.keys(editor.document.layouts).find((id) => editor.document.layouts[id]!.name === name);

const save = async (format: PresentationFormat): Promise<void> => {
  const lost: unknown[] = [], bytes = await write(editor.document, format, { onWarning: (warning) => { lost.push(warning); } });
  Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>])), download: `deck.${format}` }).click();
  app.lost = lost;
};

// A button does something; a list does it with what is chosen there.
const BUTTONS: Readonly<Record<string, () => unknown>> = {
  Undo: () => editor.undo(), Redo: () => editor.redo(),
  'Text box': () => { draw({ make: (frame) => textBox(frame) }); }, Line: () => { draw({ line: {} }); },
  Connector: () => { draw({ line: { preset: 'bentConnector3', arrow: 'end' }, stays: true }); },
  Hand: () => { draw(scribble()); }, Polygon: () => { draw(pointByPoint()); }, Pen: () => { draw(pen({ color: { rgb: 'C00000' }, width: 3 })); }, Highlighter: () => { draw(highlighter()); }, Eraser: () => { draw(eraser()); },
  Pointer: () => { draw(undefined); }, Points: () => { input.drawings().edit(new PointEditing()); later(); }, Crop: () => { input.drawings().edit(cropping); later(); },
  Table: () => { input.run((document) => insertDrawing(document, list_(), { ...table(4, 3, { x: 0, y: 0, width: 780 }), frame: undefined } as never)); },
  Picture: async () => { const media = await mediaOf(await chooseFile('image/*')); input.run((document) => insertPictureOn(document, list_(), media)); },
  Video: async () => { const file = await chooseFile('video/*'), [own, poster] = await Promise.all([mediaOf(file, file.name), firstImageOf(file).then((blob) => mediaOf(blob))]); input.run((document) => insertMedia(document, list_(), own, poster)); },
  Equation: () => { input.run(input.newEquation); },
  Data: () => { isData = !isData; later(); }, 'No legend': () => { input.run(input.onChart((document, chart) => setLegend(document, chart, null))); },
  Bold: () => { run(onText((document, selection, context) => toggleText(document, selection, 'bold', context))); }, Italic: () => { run(onText((document, selection, context) => toggleText(document, selection, 'italic', context))); },
  'A+': () => { run(onText((document, selection, context) => resizeText(document, selection, 1, context))); }, 'A-': () => { run(onText((document, selection, context) => resizeText(document, selection, -1, context))); },
  Left: () => { run(onText((document, selection) => formatParagraphs(document, selection, { align: 'left' }))); }, Middle: () => { run(onText((document, selection) => formatParagraphs(document, selection, { align: 'center' }))); },
  Right: () => { run(onText((document, selection) => formatParagraphs(document, selection, { align: 'right' }))); },
  Bullets: () => { run(onText((document, selection, context) => toggleBullets(document, selection, undefined, context))); },
  'Row below': () => { run(onCells((document, selection) => insertRows(document, selection, 'below'))); }, 'Column right': () => { run(onCells((document, selection) => insertColumns(document, selection, 'after'))); },
  Front: () => { run(onDrawn((document, selection) => reorder(document, selection, 'front'))); }, Back: () => { run(onDrawn((document, selection) => reorder(document, selection, 'back'))); },
  Group: () => { run(onDrawn((document, selection) => group(document, selection))); }, Ungroup: () => { run(onDrawn((document, selection) => ungroup(document, selection))); },
  Numbers: () => { run(onSlide((document, slides) => setFooters(document, slides, { slideNumber: true }, { all: true, notOnTitle: true }))); },
  'To all': () => { run(onSlide((document, slides) => transitionForAll(document, slides))); },
  Poster: () => { run(onSlide((document, slides) => setSlideSize(document, slides, { width: 1684, height: 1191 }))); },
  Open: async () => { const file = await chooseFile('.pptx,.odp,.ppt'); start(await read(new Uint8Array(await file.arrayBuffer()))); app.opened++; },
};
const CHOICES: Readonly<Record<string, { readonly all: readonly string[]; readonly does: (what: string) => unknown }>> = {
  'New slide': { all: Object.values(editor.document.layouts).map(({ name = '' }) => name), does: (name) => { run((document) => addSlide(document, selectSlides(index), { ...(layoutNamed(name) && { layout: layoutNamed(name)! }) })); follow(); input.run(() => ({ ops: [], selection: { drawings: [] } })); input.focus(); } },
  Design: { all: Object.keys(THEMES), does: (name) => { const theme = THEMES[name as 'Harbor']; if (theme) run(onSlide((document, slides) => setTheme(document, slides, theme))); } },
  Shape: { all: SHAPES, does: (preset) => { draw({ make: (frame) => shape(preset, frame) }); } },
  Shapes: { all: SHAPES, does: (preset) => { draw({ make: (frame) => shape(preset, frame), stays: true }); } },
  Chart: { all: ['column', 'bar', 'line', 'pie', 'doughnut', 'scatter'], does: (kind) => { input.run((document) => insertDrawing(document, list_(), { type: 'chart', name: 'Chart', chart: newChart(kind as 'column', undefined, { onSlide: true }) } as never)); } },
  SmartArt: { all: DIAGRAM_LAYOUTS.map(({ title }) => title), does: (title) => {
    const { width, height } = editor.document, frame = { x: width * 0.07, y: height * 0.27, width: width * 0.86, height: height * 0.63 }, { id } = DIAGRAM_LAYOUTS.find((one) => one.title === title)!;
    input.run((document) => { const { ops, selection: { diagram } } = insertDiagram(document, list_(), frame, { layout: id }); return { ops, selection: { drawings: [diagram] } }; });
  } },
  Fill: { all: ['none', ...COLORS], does: (color) => {
    const fill = color === 'none' ? { type: 'none' } as const : solid(color as 'accent1');
    run((document, selection) => onCells((document, cells) => setCellFill(document, cells, fill))(document, selection) ?? onDrawn((document, drawings: DrawingSelection) => setLook(document, drawings, { fill }))(document, selection));
  } },
  Outline: { all: ['none', ...COLORS], does: (color) => { run(onDrawn((document, selection: DrawingSelection) => setLook(document, selection, { line: { fill: color === 'none' ? { type: 'none' } : solid(color as 'accent1') } }))); } },
  Letters: { all: COLORS, does: (color) => { run(onText((document, selection, context) => formatText(document, selection, { color: { theme: color as 'accent1' } }, context))); } },
  Align: { all: ['left', 'center', 'right', 'top', 'middle', 'bottom'], does: (to) => { run(onDrawn((document, selection) => align(document, selection, to as 'left'))); } },
  Distribute: { all: ['horizontal', 'vertical'], does: (way) => { run(onDrawn((document, selection) => distribute(document, selection, way as 'horizontal'))); } },
  Transition: { all: ['none', 'fade', 'push', 'wipe', 'morph'], does: (type) => { run(onSlide((document, slides) => setTransition(document, slides, type === 'none' ? null : { type, duration: 0.7 }))); } },
  Animation: { all: ['appear', 'fade', 'flyIn', 'wipe', 'zoom'], does: (name) => {
    const effect = Object.entries(EFFECTS.entrance).find(([key]) => key.toLowerCase() === name.toLowerCase())![1];
    run(onDrawn((document, selection) => ({ ops: addAnimation(document, selection, { effect, ...(hasBullets(document, selection) && { pieces: { by: 'paragraph' } }) }, fitting(environment)).ops, selection })));
  } },
  Save: { all: ['pptx', 'odp', 'ppt'], does: (format) => save(format as 'pptx') },
};
const hasBullets = (document: Presentation, { drawings: [first] }: DrawingSelection): boolean => {
  const drawing = first && document.slides[first.path[1] as number]?.shapes[first.path[3] as number];
  return drawing?.type === 'shape' && drawing.placeholder?.type === 'body' && (drawing.text?.blocks.length ?? 0) > 1;
};

for (const [name, does] of Object.entries(BUTTONS)) {
  const button = Object.assign(document.createElement('button'), { textContent: name });
  button.addEventListener('mousedown', (event) => { event.preventDefault(); }); // the keys stay with the slide
  button.addEventListener('click', () => { does(); });
  bar.append(button);
}
for (const [name, { all, does }] of Object.entries(CHOICES)) {
  const select = Object.assign(document.createElement('select'), { name });
  select.append(...[name, ...all].map((one) => Object.assign(document.createElement('option'), { textContent: one })));
  select.addEventListener('change', () => { const what = select.value; select.selectedIndex = 0; (isTheList ? overview : input).focus(); does(what); });
  bar.append(select);
}

// ---- for the test: what a person sees, and how long it took ----

const slow: { readonly what: string; readonly ms: number; readonly own: number }[] = []; // until it was seen, and how much of it was ours
new PerformanceObserver((entries) => {
  for (const { name, duration, processingStart, processingEnd } of entries.getEntries() as PerformanceEventTiming[]) if (!/^(?:pointer|mouse)(?:enter|over|out|leave)$/.test(name)) slow.push({ what: name, ms: Math.round(duration), own: Math.round(processingEnd - processingStart) });
}).observe({ type: 'event', durationThreshold: 100 } as PerformanceObserverInit);

const app = {
  lost: [] as unknown[], opened: 0,
  get document(): Presentation { return editor.document; },
  get selection(): unknown { return editor.selection; },
  get index(): number { return index; },
  part: (): unknown => input.chart?.element,
  get isReady(): boolean { return !frame && !loading && !needsPainters(editor.document, environment); },
  zoom, start: (): void => { start(createPresentation()); },
  // The frames of what is on the slide with its name and text, on the page.
  seen: () => (editor.document.slides[index]?.shapes ?? []).map((drawing) => {
    const { x = 0, y = 0, width = 0, height = 0 } = drawing.frame ?? {};
    return { type: drawing.type, name: drawing.name, x, y, width, height, text: drawing.type === 'shape' && drawing.text ? plainText(drawing.text).trimEnd() : '' };
  }),
  slow: () => slow.splice(0),
};
export type Day = typeof app;
Object.assign(globalThis, { app });
app.start();
