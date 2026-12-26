// A sheet, a text and a slide beside each other, in the views of examples/together: test/sheets-input.browser.ts writes in the shapes of
// the sheet and carries drawings from one to the others.
import { newChart } from '@tensorworks-net/tenoffice/core/chart/edit';
import { shape, textBox, type NewDrawing } from '@tensorworks-net/tenoffice/core/drawing/edit';
import { applyAll } from '@tensorworks-net/tenoffice/core/document';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { PIXELS_PER_POINT } from '@tensorworks-net/tenoffice/core/paint';
import { editPresentation } from '@tensorworks-net/tenoffice/slides/edit';
import type { PresentationSelection } from '@tensorworks-net/tenoffice/slides/input';
import { editWorkbook, insertDrawings } from '@tensorworks-net/tenoffice/sheets/edit';
import type { WorkbookSelection } from '@tensorworks-net/tenoffice/sheets/input';
import { windowOf } from '@tensorworks-net/tenoffice/sheets/layout';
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
  { type: 'chart', frame: at(20, 180, 200, 120), chart: newChart('column', { Sales: { a: 3, b: 5 } }) },
];

const start = sheets.begin(), book = editWorkbook<WorkbookSelection>(applyAll(start, insertDrawings(start, 0, DRAWN, canvasFonts()).ops));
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

const app = {
  drawings: {
    sheet: () => book.document.sheets.flatMap(({ drawings = [] }) => [...drawingsIn(drawings)]), word: () => [...drawingsIn(text.document.body)],
    slide: () => show.document.slides.map(({ shapes }) => [...drawingsIn(shapes)]),
  },
  text: () => plainText(text.document.body),
  selected: () => JSON.stringify(book.selection),
  // Where a point of the sheet is in the window of the browser.
  place(x: number, y: number): readonly [number, number] {
    const { left, top } = document.querySelector('#sheet canvas')!.getBoundingClientRect(), { cells } = windowOf(book.document, 0, { row: 0, column: 0 }, { width: 400, height: 400 }, { fonts: canvasFonts() });
    return [left + (cells.x + x) * PIXELS_PER_POINT, top + (cells.y + y) * PIXELS_PER_POINT];
  },
};
Object.assign(globalThis, { app });
