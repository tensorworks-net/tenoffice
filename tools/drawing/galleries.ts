// Everything that the galleries of core/drawing/edit/gallery offer, each applied by its command, on the slides of a presentation:
// to be looked at (tools/gallery.ts draws them), or opened in PowerPoint.
//
//   ./dev light node tools/drawing/galleries.ts [~/tenoffice/tmp/galleries.pptx]
import { writeFileSync } from 'node:fs';
import { paintBorderArt } from '../../src/core/drawing/border-art/index.ts';
import { DIAGRAM_STYLES, insertDiagram, pointsOfText, type DiagramChoice } from '../../src/core/drawing/edit/diagram/index.ts';
import { table } from '../../src/core/drawing/edit/index.ts';
import { changeEffects, type EffectChange, type Finished } from '../../src/core/drawing/edit/effects.ts';
import {
  ARTISTIC, BACKGROUND_STYLES, borderChoices, BRIGHTNESSES, COLOR_SCHEMES, FONT_SCHEMES, LETTER_STYLES, LINE_STYLES, PICTURE_STYLES, RECOLORS, SATURATIONS, setLetterStyle, setPictureStyle, setShapeStyle,
  SHAPE_STYLES, SHARPNESSES, tableStyles, TEMPERATURES,
} from '../../src/core/drawing/edit/gallery/index.ts';
import { insert, line, shape, textBox, type NewDrawing } from '../../src/core/drawing/edit/insert.ts';
import { setTableStyle } from '../../src/core/drawing/edit/table.ts';
import type { DrawingSelection } from '../../src/core/drawing/edit/places.ts';
import { recolorPicture } from '../../src/core/drawing/edit/picture.ts';
import type { Frame } from '../../src/core/drawing/model.ts';
import { applyAll, type Edit } from '../../src/core/document/op.ts';
import { paintScene } from '../../src/core/paint/canvas.ts';
import { setBackgroundStyle } from '../../src/slides/edit/design.ts';
import { bullets, createPresentation, paragraph, run, write, type Presentation } from '../../src/slides/index.ts';
import { canvas, paintOptions } from '../environment.ts';

const WIDTH = 960, HEIGHT = 540, MARGIN = 20;

// A hill with the sun over it.
function photograph(): Uint8Array {
  const { canvas: sheet, context } = canvas(480, 360), sky = context.createLinearGradient(0, 0, 0, 260);
  for (const [at, color] of [[0, '#2f6fb3'], [0.7, '#bcd9ee'], [1, '#f7e6c4']] as const) sky.addColorStop(at, color);
  const area = (fill: string | CanvasGradient, path: () => void): void => { context.fillStyle = fill; context.beginPath(); path(); context.fill(); };
  area(sky, () => { context.rect(0, 0, 480, 360); });
  area('#fff3c9', () => { context.arc(355, 95, 34, 0, 7); });
  area('#6d8f73', () => { context.moveTo(0, 230); context.bezierCurveTo(120, 120, 230, 190, 480, 250); context.lineTo(480, 360); context.lineTo(0, 360); });
  area('#3c6b44', () => { context.moveTo(0, 300); context.bezierCurveTo(160, 230, 300, 330, 480, 270); context.lineTo(480, 360); context.lineTo(0, 360); });
  return new Uint8Array(sheet.toBuffer('image/png'));
}

type Command = (document: Presentation, selection: DrawingSelection) => Edit<unknown>;
interface Sample {
  readonly drawing?: NewDrawing | ((frame: Frame) => NewDrawing);
  readonly diagram?: DiagramChoice;        // instead
  readonly name?: string;
  readonly command?: Command;
  readonly effects?: EffectChange;         // computed into it
}

// Samples in rows, each with its name below.
async function sheet(document: Presentation, slide: number, samples: readonly Sample[], across: number, { room = 14, gap = 14, size = 6 } = {}): Promise<Presentation> {
  const rows = Math.ceil(samples.length / across), width = (WIDTH - 2 * MARGIN + gap) / across - gap, height = (HEIGHT - 2 * MARGIN + gap) / rows - gap - room;
  let now = document;
  const list = ['slides', slide, 'shapes'], put = (drawing: NewDrawing): DrawingSelection => {
    const { ops, selection } = insert(now, list, [drawing]);
    now = applyAll(now, ops);
    return selection;
  };
  for (const [i, { drawing, diagram, name, command, effects }] of samples.entries()) {
    const frame = { x: MARGIN + (i % across) * (width + gap), y: MARGIN + Math.floor(i / across) * (height + room + gap), width, height };
    if (diagram) now = applyAll(now, insertDiagram(now, list, frame, diagram, pointsOfText({ blocks: ['One', 'Two', 'Three'].map((text) => paragraph(text)) })).ops);
    const selection = drawing && put(typeof drawing === 'function' ? drawing(frame) : drawing);
    if (selection && command) now = applyAll(now, command(now, selection).ops);
    const finished: Finished | undefined = selection && effects && await changeEffects(now, selection, effects);
    if (finished) now = applyAll(now, finished(now).ops);
    if (name) put(textBox({ ...frame, y: frame.y + height + 1, height: room }, [paragraph(run(name, { size }), { align: 'center' })], { body: { wrap: true, insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0, fit: { type: 'none' } } }));
  }
  return now;
}

// The borders of pages that are made of little pictures, around small pages with their names.
export function borderSheet(scale: number): Buffer {
  const choices = borderChoices(), across = 15, width = 104, height = 80, { canvas: sheet, context } = canvas(across * width * scale, Math.ceil(choices.length / across) * height * scale);
  context.scale(scale, scale);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, sheet.width, sheet.height);
  for (const [i, { name, style }] of choices.entries()) {
    const side = { style, size: 16, color: [0, 0, 0, 1] as const }, x = (i % across) * width + 4, y = Math.floor(i / across) * height + 4;
    paintScene(context, paintBorderArt({ top: side, left: side, right: side, bottom: side }, { x, y, width: width - 10, height: height - 16 }), paintOptions);
    context.fillStyle = '#000';
    context.font = '6px sans-serif';
    context.fillText(name, x + 18, y + 34);
  }
  return sheet.toBuffer('image/png');
}

const photo = (frame: Frame): NewDrawing => ({ type: 'picture', image: { type: 'image', media: 'photo' }, frame });
const NAMES = ['shape-styles', 'line-styles', 'picture-styles', 'corrections', 'recolors', 'artistic-effects', 'letter-styles', 'table-styles', 'diagram-styles', 'colors', 'fonts'] as const;

export async function galleries(): Promise<{ readonly presentation: Presentation; readonly names: readonly string[] }> {
  const media = { photo: { type: 'image/png', data: photograph() } }, blank = { layout: 'Blank' };
  let now = createPresentation({ media, slides: [...NAMES.map(() => blank), ...BACKGROUND_STYLES.map(({ name }) => ({ layout: 'Title and Content', title: name, content: bullets(['Text on it', 'and more']) }))] });
  const contents: Readonly<Record<(typeof NAMES)[number], readonly [across: number, samples: readonly Sample[], how?: Parameters<typeof sheet>[4]]>> = {
    'shape-styles': [7, SHAPE_STYLES.map((choice) => ({ name: choice.name, drawing: (frame) => shape('roundRect', frame, { text: 'Abc' }), command: (document, selection) => setShapeStyle(document, selection, choice) }))],
    'line-styles': [7, LINE_STYLES.map((choice) => ({
      name: choice.name, drawing: ({ x, y, width, height }) => line([x, y + height * 0.7], [x + width, y + height * 0.3], { arrow: 'end' }), command: (document, selection) => setShapeStyle(document, selection, choice),
    }))],
    'picture-styles': [7, PICTURE_STYLES.map((choice) => ({
      name: choice.name, command: (document, selection) => setPictureStyle(document, selection, choice),
      drawing: ({ x, y, width }) => ({ type: 'picture', image: { type: 'image', media: 'photo' }, frame: { x: x + 38, y: y + 32, width: width - 76, height: (width - 76) * 0.75 } }), // room for a line of 35 points
    }))],
    corrections: [9, [...SHARPNESSES, ...SATURATIONS, ...TEMPERATURES, ...BRIGHTNESSES].map(({ name, change }) => ({ name, effects: change, drawing: photo }))],
    recolors: [7, RECOLORS.map(({ name, changes }) => ({ name, drawing: photo, command: (document, selection) => recolorPicture(document, selection, changes) }))],
    'artistic-effects': [6, ARTISTIC.map(({ name, change }) => ({ name, effects: change, drawing: photo }))],
    'letter-styles': [5, LETTER_STYLES.map((choice) => ({
      name: choice.name, command: (document, selection) => setLetterStyle(document, selection, choice),
      drawing: (frame) => textBox(frame, [paragraph(run('Abc', { size: 54 }), { align: 'center' })], { body: { wrap: true, anchor: 'center', fit: { type: 'none' } } }),
    }))],
    'table-styles': [12, tableStyles().map(({ id, name }) => ({
      name, drawing: ({ x, y, width, height }) => {
        const made = table(5, 5, { x, y, width }), cell = { body: { insetLeft: 1, insetTop: 0, insetRight: 1, insetBottom: 0 }, text: { blocks: [paragraph(run('Ab', { size: 4 }))] } };
        return { ...made, frame: { x, y, width, height }, table: { ...made.table, rows: made.table.rows.map((row) => ({ ...row, height: height / 5, cells: row.cells.map(() => cell) })) } };
      },
      command: (document, { drawings: [first] }) => setTableStyle(document, first!, { style: id }),
    })), { size: 4, room: 10, gap: 10 }],
    'diagram-styles': [4, DIAGRAM_STYLES.map(({ id, title }) => ({ name: title, diagram: { layout: 'pyramid2', style: id, colors: 'colorful1' } })), { size: 8 }],
    colors: [4, COLOR_SCHEMES.map(({ name, change: { colors } }) => ({
      name, drawing: ({ x, y, width, height }) => ({
        type: 'group', frame: { x, y, width, height }, inner: { x, y, width, height },
        children: Object.values(colors).map((color, i) => ({ ...shape('rect', { x: x + (i * width) / 12, y, width: width / 12, height }), id: `${9000 + i}`, style: undefined, fill: { type: 'solid', color } })),
      } as NewDrawing),
    })), { size: 9 }],
    fonts: [4, FONT_SCHEMES.map(({ name, change: { major, minor } }) => ({
      name, drawing: (frame) => textBox(frame, [paragraph(run('Heading', { size: 20, font: { latin: major.latin } })), paragraph(run('and what stands under it', { size: 11, font: { latin: minor.latin } }))]),
    })), { size: 8 }],
  };
  for (const [i, name] of NAMES.entries()) {
    const [across, samples, how] = contents[name];
    now = await sheet(now, i, samples, across, how);
  }
  for (const [i, choice] of BACKGROUND_STYLES.entries()) now = applyAll(now, setBackgroundStyle(now, { slides: [{ path: ['slides', NAMES.length + i] }] }, choice).ops);
  return { presentation: now, names: [...NAMES, ...BACKGROUND_STYLES.map((_, i) => `background-${i + 1}`)] };
}

if (import.meta.filename === process.argv[1] && process.argv[2]) writeFileSync(process.argv[2], await write((await galleries()).presentation));
