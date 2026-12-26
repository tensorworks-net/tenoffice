// An application as small as it can be, made of nothing but the package's public modules: opens files, shows them on a
// canvas, edits them where one clicks, two people at once, and saves. What this cannot do, no application can.
import { read, write } from '@tensorworks-net/tenoffice';
import { type Editor, type Edit } from '@tensorworks-net/tenoffice/core/edit';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { imagesIn, loadImages, paintScene, type Images, type Scene } from '@tensorworks-net/tenoffice/core/paint';
import type { Presentation } from '@tensorworks-net/tenoffice/slides';
import type { Workbook } from '@tensorworks-net/tenoffice/sheets';
import type { WordDocument } from '@tensorworks-net/tenoffice/word';

const fonts = canvasFonts(new OffscreenCanvas(1, 1).getContext('2d')!);
const times: Record<string, number[]> = {};
async function timed<T>(what: string, work: () => T | Promise<T>): Promise<T> {
  const start = performance.now(), result = await work();
  (times[what] ??= []).push(performance.now() - start);
  return result;
}

const bytes = async (url: string): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(await (await fetch(url)).arrayBuffer());

function canvasOf(name: string, width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.querySelector<HTMLCanvasElement>(`#${name}`) ?? document.body.appendChild(Object.assign(document.createElement('canvas'), { id: name }));
  Object.assign(canvas, { width: Math.round(width * 1.5), height: Math.round(height * 1.5) });
  const context = canvas.getContext('2d')!;
  context.scale(1.5, 1.5);
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  return context;
}

const images = async (media: Parameters<typeof loadImages>[0], scene: Scene): Promise<Images> => loadImages(media, imagesIn(scene), { fonts });

// What a document says, whatever order the properties of its objects have.
const said = (value: unknown): string => JSON.stringify(value, (_, inner: unknown) =>
  (typeof inner === 'object' && inner && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1))) : inner));

// Two people with the same file, whose changes reach each other when `meet` is called.
function pair<D, S>(open: () => Editor<D, S>): { ann: Editor<D, S>; bob: Editor<D, S>; meet: () => void } {
  const ann = open(), bob = open();
  return { ann, bob, meet: () => {
    const [fromAnn, fromBob] = structuredClone([ann.changes(bob.version), bob.changes(ann.version)]); // as if sent
    ann.merge(fromBob!);
    bob.merge(fromAnn!);
  } };
}
const run = <D, S>(editor: Editor<D, S>, command: (document: D, selection: S) => Edit<S>, join?: string): void => {
  const { ops, selection } = command(editor.document, editor.selection!);
  editor.apply(ops, { selection, ...(join !== undefined && { join }) });
};

async function word(url: string): Promise<object> {
  const opened = await timed('word: open', async () => read(await bytes(url), { name: url })) as WordDocument;
  if (opened.kind !== 'word') return { skipped: opened.kind };
  const [layouts, edits] = await timed('word: load', () => Promise.all([import('@tensorworks-net/tenoffice/word/layout'), import('@tensorworks-net/tenoffice/word/edit')]));
  const { insertTable } = await timed('word: load tables', () => import('@tensorworks-net/tenoffice/word/edit/tables'));
  const { ann, bob, meet } = pair(() => edits.editDocument(opened));
  const painters = await layouts.loadPainters(ann.document);
  let layout = await timed('word: lay out', () => layouts.layoutDocument(ann.document, { fonts, ...painters }).finish());

  // A click into the first line of text, and typing there.
  const place = layouts.positionAt(layout, 0, 150, 120)!;
  ann.selection = edits.select(place.path, place.offset);
  const show = async (): Promise<void> => {
    layout = layout.update(ann.document);
    const page = layouts.paintPage(layout.context, layout.pageAt(0)!), { width, height, scene } = page;
    paintScene(canvasOf('word', width, height), scene, { fonts, images: await images(ann.document.media, scene), crisp: true });
  };
  await timed('word: first page', show);
  for (const letter of 'Ann was here. ') {
    await timed('word: a letter', () => { run(ann, (document, selection) => edits.typeText(document, selection, letter), 'typing'); return show(); });
  }
  const caret = layouts.caret(layout, ann.selection!.focus);

  // Bob has another place in mind at the same time, and a table.
  const { focus: last } = edits.selectAll(bob.document, edits.select(['body'], 0));
  bob.selection = edits.select(last.path, last.offset);
  run(bob, (document, selection) => edits.typeText(document, selection, 'Bob was here.'));
  run(bob, (document, selection) => insertTable(document, selection, 2, 3));
  await timed('word: meet', meet);
  const same = said(ann.document.body) === said(bob.document.body);
  await timed('word: after the other', async () => { await show(); layout.finish(); });
  ann.undo();
  await show();
  const undone = !JSON.stringify(ann.document.body).includes('Ann was here'), keepsBob = JSON.stringify(ann.document.body).includes('Bob was here');
  ann.redo();
  await show();
  const saved = await timed('word: save', () => write(ann.document, 'docx')), again = await read(saved) as WordDocument;
  return { pages: layout.pages.length, caret, same, undone, keepsBob, saved: saved.length, kept: JSON.stringify(again.body).includes('Ann was here. ') && JSON.stringify(again.body).includes('Bob was here') };
}

async function sheets(url: string): Promise<object> {
  const opened = await timed('sheets: open', async () => read(await bytes(url), { name: url })) as Workbook;
  if (opened.kind !== 'sheets') return { skipped: opened.kind };
  const [layouts, edits, { Calculation }] = await timed('sheets: load', () => Promise.all([
    import('@tensorworks-net/tenoffice/sheets/layout'), import('@tensorworks-net/tenoffice/sheets/edit'), import('@tensorworks-net/tenoffice/sheets/formula')]));
  const { ann, bob, meet } = pair(() => edits.editWorkbook<import('@tensorworks-net/tenoffice/sheets/edit').SheetSelection>(opened));
  const painters = await layouts.loadPainters(ann.document), calculation = await timed('sheets: calculate', async () => { const all = new Calculation(ann.document); await all.finish(); return all; });
  ann.on(({ document, ops }) => { calculation.update(document, ops); });
  const environment = { fonts, ...painters, cells: calculation }, tiles = new layouts.SheetTiles(), size = { width: 900, height: 560 };
  const show = async (): Promise<void> => {
    await calculation.finish();
    tiles.refresh();
    const document = ann.document, window = layouts.windowOf(document, 0, { row: 0, column: 0 }, size, environment), { geometry } = window, context = canvasOf('sheets', size.width, size.height);
    for (const { cells, rect } of window.panes) {
      const drawings = layouts.paintDrawings(document, 0, layouts.drawingsIn(document.sheets[0]!, geometry, { x: 0, y: 0, width: rect.width, height: rect.height }), geometry, environment);
      const scene = [...tiles.tiles(document, 0, cells, geometry, environment).flatMap((tile) => tile.scene), ...drawings];
      context.save();
      context.translate(rect.x, rect.y);
      paintScene(context, scene, { fonts, images: await images(document.media, scene), crisp: true });
      context.restore();
    }
  };
  await timed('sheets: first screen', show);
  const at = (row: number, column: number) => edits.select(0, { top: row, left: column, bottom: row, right: column });
  ann.selection = at(1, 6);
  for (const [i, text] of ['1200', '34.5%', '=G2*2', '=SUM(G2:G4)', '12/25/2026'].entries()) {
    ann.selection = at(1 + i, 6);
    await timed('sheets: a cell', () => { run(ann, (document, selection) => edits.enterText(document, selection, text, { calculation })); return show(); });
  }
  // Bob puts a row in above at the same time, so all of Ann's cells and formulas are one row further down.
  bob.selection = at(0, 0);
  run(bob, (document, selection) => edits.insertLines(document, selection, 'rows'));
  await timed('sheets: meet', meet);
  await timed('sheets: after the other', show);
  const cell = (row: number, column: number) => ({ ...ann.document.sheets[0]!.grid.cell(row, column), shown: calculation.value(0, row, column) });
  const saved = await timed('sheets: save', () => write(ann.document, 'xlsx')), again = await read(saved) as Workbook;
  return { product: cell(4, 6), sum: cell(5, 6), date: cell(6, 6), same: said(cellsOf(ann.document)) === said(cellsOf(bob.document)), saved: saved.length, kept: again.sheets[0]!.grid.cell(4, 6)?.formula };
}
const cellsOf = ({ sheets }: Workbook): unknown => sheets.map(({ grid }) => Array.from({ length: 20 }, (_, row) => Array.from({ length: 10 }, (_, column) => grid.cell(row, column) ?? null)));

async function slides(url: string): Promise<object> {
  const opened = await timed('slides: open', async () => read(await bytes(url), { name: url })) as Presentation;
  if (opened.kind !== 'slides' || !opened.slides.length) return { skipped: `${opened.kind} without slides` };
  const [layouts, edits, text, { sheetOf }] = await timed('slides: load', () => Promise.all([import('@tensorworks-net/tenoffice/slides/layout'), import('@tensorworks-net/tenoffice/slides/edit'), import('@tensorworks-net/tenoffice/core/text/edit'), import('@tensorworks-net/tenoffice/slides/resolve')]));
  type Selection = import('@tensorworks-net/tenoffice/core/text/edit').TextSelection;
  const { ann, bob, meet } = pair(() => edits.editPresentation<Selection>(opened)), environment = { fonts, ...await layouts.loadPainters(opened) }, fitting = layouts.fitting(environment);
  const show = async (): Promise<void> => {
    const { slides, width, height, media } = ann.document, scene = layouts.paintSlide(ann.document, slides[0]!, environment);
    paintScene(canvasOf('slides', width, height), scene, { fonts, images: await images(media, scene), crisp: true });
  };
  await timed('slides: first slide', show);
  const { width, height } = opened, sheet = sheetOf(opened, opened.slides[0]!);
  const hits = Array.from({ length: 400 }, (_, i) => layouts.hitTest(sheet, ((i % 20) + 0.5) * width / 20, (Math.floor(i / 20) + 0.5) * height / 20, environment));
  const hit = hits.find((one) => one && edits.openText(opened, one.path));
  if (!hit) return { problem: 'nothing with text in it', hits: hits.filter(Boolean).length };
  ann.selection = edits.openText(ann.document, hit.path)!.selection;
  for (const letter of 'Ann was here. ') {
    await timed('slides: a letter', () => { run(ann, (document, selection) => edits.settled(document, text.typeText(document, selection, letter), fitting), 'typing'); return show(); });
  }
  const { ops } = edits.duplicateSlides(bob.document, edits.selectSlides(0));
  bob.apply(ops);
  await timed('slides: meet', meet);
  const saved = await timed('slides: save', () => write(ann.document, 'pptx')), again = await read(saved) as Presentation;
  return { slides: ann.document.slides.length, same: said(ann.document.slides) === said(bob.document.slides), saved: saved.length, kept: JSON.stringify(again.slides[0]).includes('Ann was here'), all: again.slides.length };
}

async function pdf(url: string): Promise<object> {
  const document = await read(await bytes(url), { name: url });
  if (document.kind !== 'word') return {};
  const [{ pages, loadPainters }, { toPdf }] = await Promise.all([import('@tensorworks-net/tenoffice/word/layout'), import('@tensorworks-net/tenoffice/core/paint/pdf')]);
  const all = [...pages(document, { fonts, ...await loadPainters(document) })];
  const file = await timed('pdf', async () => toPdf(all, { fonts, images: await images(document.media, all.flatMap(({ scene }) => scene)) }));
  return { start: new TextDecoder().decode(file.subarray(0, 8)), size: file.length };
}

Object.assign(globalThis, { app: { word, sheets, slides, pdf, times } });
