// Presentations as an application has them that draws them itself: the slide to work on, the list of all beside it, and buttons for what
// has no key. test/slides-input.browser.ts clicks, drags and presses the keys.
import { newChart, setLegend } from '@tensorworks-net/tenoffice/core/chart/edit';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { setLook, shape, table, textBox, type DrawingSelection } from '@tensorworks-net/tenoffice/core/drawing/edit';
import { cropping, PointEditing, pointByPoint, scribble } from '@tensorworks-net/tenoffice/core/drawing/edit/pointer/modes';
import { equationIn } from '@tensorworks-net/tenoffice/core/math';
import { toLinear } from '@tensorworks-net/tenoffice/core/math/linear';
import { showPage } from '@tensorworks-net/tenoffice/core/paint';
import { createPresentation, plainText, type Presentation } from '@tensorworks-net/tenoffice/slides';
import { editPresentation, insertDrawing, toggleText } from '@tensorworks-net/tenoffice/slides/edit';
import { areCells, isDrawn, isText, onDrawn, onText, slideInput, type PresentationSelection } from '@tensorworks-net/tenoffice/slides/input';
import { overviewInput } from '@tensorworks-net/tenoffice/slides/input/overview';
import { loadPainters, needsPainters, paintSlide, type SlideEnvironment } from '@tensorworks-net/tenoffice/slides/layout';

const ZOOM = 0.75, HIGH = 40;              // pixels for a point, and how high a slide is in the list
const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!);

document.body.style.margin = '0';
document.body.innerHTML = '<div id=list style="position:absolute;left:0;top:0;width:100px"></div><div id=slide style="position:absolute;left:120px;top:0"><canvas></canvas><i style="position:absolute;width:1px;background:black"></i></div>';
const list = document.querySelector<HTMLElement>('#list')!, all = document.querySelector<HTMLElement>('#slide')!, canvas = all.querySelector('canvas')!, bar = all.querySelector('i')!;

if (location.search === '?tall') document.body.style.height = '2000px';

const first = await loadPainters(createPresentation());
const told: string[] = [];               // what fingers have asked for

function start(presentation: Presentation) {
  const editor = editPresentation<PresentationSelection>(presentation);
  editor.selection = { drawings: [] };
  let index = 0, environment: SlideEnvironment = { fonts, ...first }, loading: Promise<unknown> = Promise.resolve();

  const show = (): void => {
    const { selection } = editor;
    if (selection && 'slides' in selection) index = (selection.slides.at(-1)?.path[1] as number | undefined) ?? 0;
    index = Math.max(0, Math.min(index, editor.document.slides.length - 1));
    const { document: shown } = input.shown, slide = shown.slides[index], caret = input.caret;
    if (needsPainters(shown, environment)) {
      loading = loadPainters(shown).then((painters) => { environment = { ...environment, ...painters }; show(); });
    }
    if (slide) void showPage(canvas, { width: shown.width, height: shown.height, scene: [...paintSlide(shown, slide, environment), ...input.marks()] }, { scale: ZOOM, fonts, media: shown.media });
    bar.hidden = !caret;
    if (caret) {
      const [[x, y], [, bottom]] = [caret.from, caret.to];
      Object.assign(bar.style, { left: `${x * ZOOM}px`, top: `${y * ZOOM}px`, height: `${(bottom - y) * ZOOM}px` });
      input.place(x * ZOOM, y * ZOOM, (bottom - y) * ZOOM);
    }
    const rows = editor.document.slides.map(({ name, id }, i) => `<div style="height:${HIGH}px;box-sizing:border-box;border-top:2px solid ${overview.goal === i ? 'blue' : 'white'};background:${overview.chosen.includes(i) ? 'silver' : 'white'}">${name ?? id}</div>`).join('');
    if (list.dataset['rows'] !== rows) {
      list.dataset['rows'] = rows;
      list.querySelector('#rows')?.remove();
      list.insertAdjacentHTML('afterbegin', `<div id=rows>${rows}</div>`);
    }
  };

  const pointAt = ({ clientX, clientY }: MouseEvent): [number, number] => { const { left, top } = all.getBoundingClientRect(); return [(clientX - left) / ZOOM, (clientY - top) / ZOOM]; };
  const input = slideInput({
    editor, label: 'Slide', zoom: () => ZOOM, changed: () => { show(); },
    sheet: () => (editor.document.slides.length ? ['slides', index] : undefined),
    environment: () => environment,
    pointAt,
    menu: () => { told.push('menu'); },
    pinched({ phase, from, to }) {
      const far = ([a, b]: typeof from): number => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (phase === 'up') told.push(`zoom ${(far(to) / far(from)).toFixed(2)}`);
    },
  });
  const overview = overviewInput({
    editor, label: 'Slides', current: () => index, environment: () => environment, changed: () => { show(); },
    slideAt({ clientX, clientY }) {
      const at = Math.floor(clientY / HIGH);
      return clientX < 100 && at >= 0 && at < editor.document.slides.length ? { index: at, isBehind: clientY % HIGH > HIGH / 2 } : undefined;
    },
  });
  const stops = [input.listen(all), overview.listen(list), editor.on(show)];
  show();
  input.focus();
  return { editor, input, overview, stop: () => { for (const stop of stops) stop(); }, get index() { return index; }, get loading() { return loading; } };
}

let now = start(createPresentation());
const shapes = () => now.editor.document.slides[now.index]?.shapes ?? [];
const app = {
  open(what: 'blank' | 'shapes' | 'chart' | 'slides'): void {
    now.stop();
    const blank = createPresentation(), named = (name: string): string => Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === name)!, slide = (id: string, name: string) => ({ id, name, layout: named('Blank'), shapes: [] });
    const at = (x: number, y: number, width = 200, height = 100) => ({ x, y, width, height }), fill = { type: 'solid', color: { theme: 'accent1' } } as const;
    now = start({
      ...blank, slides: what === 'slides' ? ['a', 'b', 'c', 'd'].map((name, i) => slide(String(300 + i), name)) : [{
        ...slide('300', 'a'), shapes: what === 'blank' ? [] : what === 'chart' ? [{ type: 'chart', id: '2', frame: at(100, 50, 400, 300), chart: { ...newChart('column'), title: { text: { blocks: [{ type: 'paragraph', content: [{ text: 'Sales', props: {} }], props: {} }] } } } }] : [
          { ...shape('rect', at(100, 100), { fill }), id: '2' }, { ...textBox(at(400, 100, 200, 40), 'one two three'), id: '3' }, { ...table(2, 2, at(100, 300, 300, 80)), id: '4' },
        ],
      }],
    });
  },
  draw(preset?: string): void { now.input.drawings().draw({ make: (frame) => (preset ? shape(preset, frame) : textBox(frame)) }); },
  scribble(): void { now.input.drawings().draw(scribble()); },
  polygon(): void { now.input.drawings().draw(pointByPoint()); },
  points(): void { now.input.drawings().edit(new PointEditing()); },
  crop(): void { now.input.drawings().edit(cropping); },
  bold(): void { now.input.run(onText((document, selection, context) => toggleText(document, selection, { bold: true }, context))); },
  red(): void { now.input.run(onDrawn((document, selection: DrawingSelection) => setLook(document, selection, { fill: { type: 'solid', color: { rgb: 'FF0000' } } }))); },
  insertTable(): void { now.input.run((document) => insertDrawing(document, ['slides', now.index, 'shapes'], table(2, 2, { x: 50, y: 50, width: 300, height: 80 }))); },
  legendOnTop(): void { now.input.run(now.input.onChart((document, chart) => setLegend(document, chart, { position: 'top' }))); },
  part: () => now.input.chart?.element ?? null,
  // What is written in the first shape, equations as one types them.
  words(): string {
    const [first] = shapes();
    return first?.type === 'shape' && first.text ? plainText(first.text, (embed) => (embed.type === 'math' ? toLinear(equationIn(embed as unknown as { omml: string })) : '')).trimEnd() : '';
  },
  title(): unknown { const [chart] = shapes(); return (chart?.type === 'chart' && chart.chart.title?.text && plainText(chart.chart.title.text)) || null; },
  legend(): unknown { const [chart] = shapes(); return (chart?.type === 'chart' && chart.chart.legend?.position) || null; },
  // The kinds of the drawings with where they are, and their text.
  shapes: () => shapes().map((drawing) => {
    const { x = 0, y = 0, width = 0, height = 0, rotation } = drawing.frame ?? {}, text = drawing.type === 'shape' && drawing.text ? plainText(drawing.text).trimEnd() : '';
    return `${drawing.type} ${[x, y, width, height].map(Math.round).join(' ')}${rotation ? ` @${Math.round(rotation)}` : ''}${text && `: ${text}`}`;
  }),
  cells: () => shapes().flatMap((drawing) => (drawing.type === 'table' ? drawing.table.rows.map(({ cells }) => cells.map(({ text }) => plainText(text).trimEnd()).join('|')) : [])),
  selected(): string {
    const { selection } = now.editor;
    if (!selection) return 'nothing';
    if ('slides' in selection) return `slides ${now.overview.chosen.join(' ')}`;
    if (isDrawn(selection)) return `drawings ${selection.drawings.map(({ path }) => path.slice(3).join('.')).join(' ')}`.trim();
    const { anchor, focus } = selection;
    return isText(selection) && areCells(selection) ? 'cells' : `text ${focus.path.slice(3, 4).join('.')} ${anchor.offset === focus.offset ? focus.offset : `${anchor.offset}-${focus.offset}`}`;
  },
  order: () => now.editor.document.slides.map(({ name = '-' }) => name).join(''),
  cursor: (x: number, y: number) => now.input.cursor([x, y]),
  dragged: () => now.input.shown.document !== now.editor.document,
  field: () => document.activeElement?.textContent,
  focus(): void { now.input.focus(); },
  steps(): number { let count = 0; while (now.editor.canUndo) { now.editor.undo(); count++; } return count; },
  loading: () => now.loading,
  told: () => told.splice(0),
};
export type SlidesApp = typeof app;
Object.assign(globalThis, { app });
