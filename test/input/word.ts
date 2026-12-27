// Drawings in a Word document, as an application has them that draws its pages itself, with buttons for what has no key: the same tools
// as on slides (test/input/slides.ts). test/word-input.browser.ts clicks, drags and presses the keys.
import { newChart, setLegend } from '@tensorworks-net/tenoffice/core/chart/edit';
import { shape, textBox, type NewDrawing } from '@tensorworks-net/tenoffice/core/drawing/edit';
import { cropping, eraser, pen, PointEditing, pointByPoint, scribble } from '@tensorworks-net/tenoffice/core/drawing/edit/pointer/modes';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { equationIn } from '@tensorworks-net/tenoffice/core/math';
import { toLinear } from '@tensorworks-net/tenoffice/core/math/linear';
import { showPage } from '@tensorworks-net/tenoffice/core/paint';
import { createDocument, plainText, type WordDocument } from '@tensorworks-net/tenoffice/word';
import { editDocument, select } from '@tensorworks-net/tenoffice/word/edit';
import { insertDrawing } from '@tensorworks-net/tenoffice/word/edit/objects';
import { isDrawn, placeOf, wordInput, type WordSelection } from '@tensorworks-net/tenoffice/word/input';
import { layoutDocument, loadPainters, needsPainters, paintPage, type Painters } from '@tensorworks-net/tenoffice/word/layout';

document.body.style.margin = '0';
document.body.innerHTML = '<div id=page style="position:relative"><canvas></canvas><i style="position:absolute;width:1px;background:black"></i></div>';
const all = document.querySelector<HTMLElement>('#page')!, canvas = all.querySelector('canvas')!, bar = all.querySelector('i')!;
const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!);

const asked: string[] = [], DOT = Uint8Array.from(atob('R0lGODlhBAACAIAAAP8AAAAA/ywAAAAABAACAAACAwRuBQA7'), (letter) => letter.charCodeAt(0));

// The first page of a document, with a pixel for a point.
async function start(document: WordDocument) {
  const editor = editDocument<WordSelection>(document);
  editor.selection = select(['body'], 0);
  let painters: Painters = await loadPainters(document), layout = layoutDocument(document, { fonts, ...painters }), loading: Promise<unknown> = Promise.resolve();
  const show = (): void => {
    const { document: shown, selection } = input.shown;
    if (shown !== layout.document) layout = layout.update(shown);
    if (needsPainters(shown, painters)) {
      loading = loadPainters(shown).then((more) => { painters = { ...painters, ...more }; layout = layout.withOptions({ fonts, ...painters }); show(); });
    }
    const page = layout.pageAt(0);
    if (page) {
      const painted = paintPage(layout.context, page);
      void showPage(canvas, { ...painted, scene: [...painted.scene, ...input.marks(0)] }, { scale: 1, fonts, media: shown.media });
    }
    const at = placeOf(layout, selection);
    bar.hidden = !at || isDrawn(selection);
    if (!at) return;
    Object.assign(bar.style, { left: `${at.x}px`, top: `${at.y}px`, height: `${at.height}px` });
    input.place(at.x, at.y, at.height);
  };
  const input = wordInput({
    editor, label: 'Document', layout: () => layout, zoom: () => 1, changed: show,
    picture: (url) => { asked.push(url); return Promise.resolve(new Blob([DOT], { type: 'image/gif' })); },
    pointAt({ clientX, clientY }) { const { left, top } = all.getBoundingClientRect(); return { page: 0, x: clientX - left, y: clientY - top }; },
  });
  const stops = [input.listen(all), editor.on(show)];
  show();
  input.focus();
  return { editor, input, stop: () => { for (const stop of stops) stop(); }, get loading() { return loading; } };
}

function* drawingsIn(value: unknown): Generator<NewDrawing & { readonly frame?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } }> {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return;
  if ('drawing' in value) yield value.drawing as NewDrawing;
  else for (const inner of Object.values(value)) yield* drawingsIn(inner);
}

let now = await start(createDocument('some text'));
const drawings = () => [...drawingsIn(now.editor.document.body)], tools = async () => await now.input.drawings();
const app = {
  async open(...made: readonly ('box' | 'chart')[]): Promise<void> {
    now.stop();
    let document = createDocument(['some text', 'and more below']);
    for (const what of made) {
      const frame = { x: 0, y: 0, width: 300, height: 200 }, chart: NewDrawing = { type: 'chart', frame, chart: newChart('column', undefined, { title: 'Sales' }) };
      const editor = editDocument(document), edit = insertDrawing(document, select(['body'], 0), what === 'chart' ? chart : shape('rect', { ...frame, width: 120, height: 80 }), {
        x: { relativeTo: 'page', offset: 100 }, y: { relativeTo: 'page', offset: 150 }, wrap: 'none',
      });
      editor.apply(edit.ops);
      ({ document } = editor);
    }
    now = await start(document);
    await tools();                         // which is loaded by the time somebody has seen the page
  },
  draw: async (): Promise<void> => { (await tools()).draw({ make: (frame) => textBox(frame) }); },
  pointByPoint: async (): Promise<void> => { (await tools()).draw(pointByPoint()); },
  scribble: async (): Promise<void> => { (await tools()).draw(scribble()); },
  pen: async (): Promise<void> => { (await tools()).draw(pen()); },
  eraser: async (): Promise<void> => { (await tools()).draw(eraser()); },
  points: async (): Promise<void> => { (await tools()).edit(new PointEditing()); },
  crop: async (): Promise<void> => { (await tools()).edit(cropping); },
  legendOnTop(): void { now.input.run(now.input.onChart((document, chart) => setLegend(document, chart, { position: 'top' }))); },
  // Something of another program, as its clipboard has it. The input takes it from the event.
  paste(types: Readonly<Record<string, string>>): void {
    const event = new ClipboardEvent('paste', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    // Firefox creates an empty clipboard of its own for a synthetic paste.
    for (const [type, text] of Object.entries(types)) event.clipboardData!.setData(type, text);
    document.activeElement!.dispatchEvent(event);
  },
  asked: () => asked,                      // the pictures that were fetched
  part: () => now.input.chart?.element ?? null,
  charts: () => drawings().flatMap((drawing) => (drawing.type === 'chart' ? [[drawing.chart.title?.text ? plainText(drawing.chart.title.text) : null, drawing.chart.legend?.position ?? null]] : [])),
  // The kinds of the drawings with how large they are, and their text.
  drawings: () => drawings().map((drawing) => {
    const text = drawing.type === 'shape' && drawing.text ? plainText(drawing.text).trimEnd() : '', { width = 0, height = 0 } = drawing.frame ?? {};
    return `${drawing.name?.replace(/ \d+$/, '')} ${Math.round(width / 5) * 5} ${Math.round(height / 5) * 5}${text && `: ${text}`}`;
  }),
  isCustom: () => drawings().map((drawing) => drawing.type === 'shape' && typeof drawing.geometry === 'object' && 'custom' in drawing.geometry),
  words: () => plainText(now.editor.document.body, (embed) => (embed.type === 'math' ? toLinear(equationIn(embed as unknown as { omml: string })) : '')),
  isDrawn: () => isDrawn(now.editor.selection!),
  dragged: () => now.input.shown.document !== now.editor.document,
  loading: () => now.loading,
};
Object.assign(globalThis, { app });
