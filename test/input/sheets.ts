// A sheet, a text and a slide beside each other, in the views of examples/together: test/sheets-input.browser.ts writes in the shapes of
// the sheet and carries drawings from one to the others.
import { newChart } from '@tensorworks-net/tenoffice/core/chart/edit';
import { shape, textBox, type NewDrawing } from '@tensorworks-net/tenoffice/core/drawing/edit';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { PIXELS_PER_POINT } from '@tensorworks-net/tenoffice/core/paint';
import { editPresentation } from '@tensorworks-net/tenoffice/slides/edit';
import type { PresentationSelection } from '@tensorworks-net/tenoffice/slides/input';
import { editWorkbook, insertDrawings } from '@tensorworks-net/tenoffice/sheets/edit';
import type { WorkbookSelection } from '@tensorworks-net/tenoffice/sheets/input';
import { frameOfDrawing, geometryOf, windowOf } from '@tensorworks-net/tenoffice/sheets/layout';
import type { SheetDrawing } from '@tensorworks-net/tenoffice/sheets';
import { plainText } from '@tensorworks-net/tenoffice/word';
import { editDocument } from '@tensorworks-net/tenoffice/word/edit';
import type { WordSelection } from '@tensorworks-net/tenoffice/word/input';
import { sheets } from '../../examples/together/sheets.ts';
import { slides } from '../../examples/together/slides.ts';
import { word } from '../../examples/together/word.ts';
import { showSheets } from '../../examples/together/view/sheets.ts';
import { showSlides } from '../../examples/together/view/slides.ts';
import { showWord } from '../../examples/together/view/word.ts';

document.body.innerHTML = '<section id=sheet></section><section id=word></section><section id=slide></section>';
const section = (id: string): HTMLElement => document.getElementById(id)!;

// The drawings that the application makes, in points on the sheet.
const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const DRAWN: readonly NewDrawing[] = [
  shape('roundRect', at(20, 120, 90, 40), { text: 'in a shape' }), textBox(at(130, 120, 100, 40)),
  { type: 'chart', frame: at(20, 180, 200, 120), chart: newChart('column', undefined, { title: 'Sales' }) },
];

const book = editWorkbook<WorkbookSelection>(sheets.begin());
book.apply(insertDrawings(book.document, 0, DRAWN, canvasFonts()).ops);
// And form controls, as they come in files.
const control = (id: string, settings: string, anchor: ReturnType<typeof at>): SheetDrawing =>
  ({ anchor, control: `<x14:formControlPr ${settings}/>`, drawing: { type: 'shape', id, name: id, hidden: true, geometry: { preset: 'rect' } } });
book.apply([{ path: ['sheets', 0, 'drawings'], at: DRAWN.length, remove: 0, insert: [
  control('box', 'objectType="CheckBox" fmlaLink="$Z$1"', at(250, 120, 60, 18)),
  control('spinner', 'objectType="Spin" min="0" max="100" val="10" fmlaLink="$Z$2"', at(250, 145, 18, 36)),
] }]);
const text = editDocument<WordSelection>(word.begin()), show = editPresentation<PresentationSelection>(slides.begin());
await Promise.all([
  showSheets(section('sheet'), book, undefined), showWord(section('word'), text, undefined),
  showSlides(section('slide'), show, undefined),
]);

// Every drawing in a document, wherever it is, by its kind, what is written in it and how large it is.
function* drawingsIn(value: unknown): Generator<string> {
  if (Array.isArray(value)) for (const item of value) yield* drawingsIn(item);
  else if (typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)) {
    const { type, frame, text, geometry } = value as { type?: string; frame?: { width: number; height: number }; text?: Parameters<typeof plainText>[0]; geometry?: { preset?: string } };
    if (frame && type && type !== 'group') yield `${geometry?.preset ?? type} ${Math.round(frame.width)}x${Math.round(frame.height)}${text ? `: ${plainText(text)}` : ''}`;
    for (const item of Object.values(value)) yield* drawingsIn(item);
  }
}

const geometry = () => geometryOf(book.document, book.document.sheets[0]!, canvasFonts());
const app = {
  drawings: {
    sheet: () => book.document.sheets.flatMap(({ drawings = [] }) => [...drawingsIn(drawings)]), word: () => [...drawingsIn(text.document.body)],
    slide: () => show.document.slides.map(({ shapes }) => [...drawingsIn(shapes)]),
  },
  text: () => plainText(text.document.body),
  titles: () => book.document.sheets[0]!.drawings!.flatMap(({ drawing }) => (drawing.type === 'chart' ? [plainText(drawing.chart.title?.text ?? { blocks: [] })] : [])),
  places: () => book.document.sheets[0]!.drawings!.map((item) => { const { x, y } = frameOfDrawing(item, geometry()); return `${Math.round(x)} ${Math.round(y)}`; }),
  linked: () => [0, 1].map((row) => book.document.sheets[0]!.grid.cell(row, 25)?.value ?? null),
  cell: () => [geometry().columns.size(0), geometry().rows.size(0)],
  selected: () => JSON.stringify(book.selection),
  keyboard: () => (document.activeElement as HTMLElement | null)?.inputMode,
  scrolled: () => document.querySelector('#sheet .window')!.scrollTop > 50,
  // Where a point of the sheet is in the window of the browser.
  place(x: number, y: number): readonly [number, number] {
    const { left, top } = document.querySelector('#sheet canvas')!.getBoundingClientRect(), { cells } = windowOf(book.document, 0, { row: 0, column: 0 }, { width: 400, height: 400 }, { fonts: canvasFonts() });
    return [left + (cells.x + x) * PIXELS_PER_POINT, top + (cells.y + y) * PIXELS_PER_POINT];
  },
};
Object.assign(globalThis, { app });
