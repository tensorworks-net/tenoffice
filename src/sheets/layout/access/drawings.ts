// What lies over the cells of a sheet, for those who do not see it: charts told from the values that the cells have now, shapes with
// their text, form controls with what they are set to, slicers with their buttons.
import { blockNodes } from '../../../core/access/block.ts';
import { describeDrawing, linked, saysAnything, thingNode, thingOf } from '../../../core/access/describe.ts';
import { ENGLISH, type AccessNode, type AccessWords } from '../../../core/access/index.ts';
import { placed } from '../../../core/access/place.ts';
import { frameInParent, frameMatrix } from '../../../core/drawing/geometry/transform.ts';
import type { Drawing, Frame } from '../../../core/drawing/model.ts';
import type { DrawingEnvironment } from '../../../core/drawing/paint/environment.ts';
import { IDENTITY, multiply, translation, type Matrix, type Rect } from '../../../core/paint/scene.ts';
import { copied } from '../../../core/paint/tags.ts';
import { plainText, type RichText } from '../../../core/text/text.ts';
import type { SheetDrawing, Slicer, Workbook } from '../../model.ts';
import { withCellTexts } from '../cell-text.ts';
import { withCells, type ChartCells } from '../chart-data.ts';
import { controlState, controlValue, type ControlValue } from '../controls/state.ts';
import { drawingEnvironment, formatterFor, type PlacedDrawing } from '../drawings.ts';
import { cellsOf, type SheetEnvironment } from '../environment.ts';
import { geometryOf, type SheetGeometry } from '../geometry.ts';
import { looksOf, type Looks } from '../look.ts';
import { buttonsOf } from '../slicers/buttons.ts';
import { placeButtons } from '../slicers/paint.ts';
import { roomIn } from '../slicers/pane.ts';
import { selectionText } from '../slicers/timeline.ts';
import type { AccessSheetOptions } from './index.ts';

type Place = Pick<AccessNode, 'box' | 'turn' | 'path'>;

export class DrawingReader {
  readonly #workbook: Workbook;
  readonly #index: number;
  readonly #options: AccessSheetOptions;
  readonly #words: AccessWords;
  readonly #by: DrawingEnvironment;
  readonly #cells: ChartCells;
  readonly #looks: Looks;
  readonly #format: ReturnType<typeof formatterFor>;
  readonly #painter: SheetEnvironment['drawings'];

  constructor(workbook: Workbook, index: number, geometry: SheetGeometry | undefined, environment: SheetEnvironment, options: AccessSheetOptions) {
    const { fonts, locale } = environment;
    this.#workbook = workbook;
    this.#index = index;
    this.#options = options;
    this.#words = options.words ?? ENGLISH;
    this.#by = drawingEnvironment(workbook, environment);
    this.#looks = looksOf(workbook, fonts);
    this.#format = formatterFor(locale);
    this.#painter = environment.drawings;
    this.#cells = {
      workbook, sheet: index, cells: cellsOf(workbook, environment), ...(locale && { locale }),
      geometry: (sheet) => (sheet === index && geometry ? geometry : geometryOf(workbook, workbook.sheets[sheet]!, fonts)),
    };
  }

  // `area` is what is shown of the sheet: places count from its corner.
  read({ item, frame }: PlacedDrawing, area: Rect): AccessNode | undefined {
    const { drawings = [] } = this.#workbook.sheets[this.#index]!, around = translation(area.x, area.y);
    const path = ['drawings', drawings.indexOf(item), 'drawing'], place: Place = { path, ...placed(frameMatrix(frame), frame, around) };
    if (item.slicer) return this.#slicer(item.slicer, item.drawing, frame, place);
    const now = withCellTexts(item.drawing, this.#cells, []);
    return item.control === undefined ? this.#drawing(now, frame, place, around) : this.#control(item, now, frame, place);
  }

  #drawing(drawing: Drawing, frame: Frame, at: Place, around: Matrix): AccessNode | undefined {
    const words = this.#words, name = drawing.description?.trim() || drawing.title?.trim();
    if (drawing.hidden) return undefined;
    if (drawing.type === 'chart') return thingNode(copied({ ...drawing, chart: withCells(drawing.chart, this.#cells) }, drawing), at, words, this.#format);
    if (drawing.type === 'group' && !drawing.decorative) {
      const matrix = frameMatrix(frame), children = drawing.children.flatMap((child, i) => {
        const own = child.frame && frameInParent(child.frame, { frame, inner: drawing.inner });
        return (own && this.#drawing(child, own, { path: ['children', i], ...placed(frameMatrix(own), own, matrix) }, matrix)) ?? [];
      });
      // A group that is described is one picture, unless there is text in it.
      if (children.length && (!name || children.some(saysAnything))) return linked(drawing, { role: 'group', ...describeDrawing(drawing, words, this.#format), ...at, children });
    }
    const layout = drawing.type === 'shape' && drawing.text ? this.#painter?.textLayout(drawing, this.#by, frame) : undefined;
    if (!layout) return thingNode(drawing, at, words, this.#format);
    const { block, matrix, room } = layout, { transform = IDENTITY } = block, isTurned = transform !== IDENTITY, { mathWords } = this.#options;
    const size = isTurned ? { width: room.height, height: room.width } : { width: Math.max(room.width, block.width), height: Math.max(room.height, block.height) };
    const text: AccessNode = {
      role: 'group', path: ['text'], ...placed(multiply(matrix, transform), size, multiply(around, this.#matrixOf(at))),
      children: blockNodes((drawing as { readonly text: RichText }).text, block, { words, ...(mathWords && { mathWords }) }),
    };
    if (!saysAnything(text)) return thingNode(drawing, at, words, this.#format);
    return linked(drawing, { role: 'group', name: name || words.things[thingOf(drawing)], ...at, children: [text] });
  }

  #matrixOf({ box, turn: [a, b, c, d] = [1, 0, 0, 1] }: Place): Matrix {
    return [a, b, c, d, box!.x, box!.y];
  }

  // ---- what filters and what is set ----

  #slicer(slicer: Slicer, { name = '' }: Drawing, frame: Frame, at: Place): AccessNode {
    const words = this.#words, { caption = name, items } = slicer;
    if (items.from === 'dates') return { role: 'picture', name: words.unnamed(caption, selectionText(items)), ...at };
    const buttons = buttonsOf(slicer, this.#cells), { boxes } = placeButtons(slicer, buttons.length, roomIn(slicer.caption, { ...frame, x: 0, y: 0 }, this.#looks));
    return {
      role: 'group', name: caption, ...at,
      children: boxes.map((box, i): AccessNode => ({ role: 'button', name: buttons[i]!.text, checked: buttons[i]!.chosen === true, ...(buttons[i]!.empty && { description: words.grid.none }), box })),
    };
  }

  #control(item: SheetDrawing, drawing: Drawing, frame: Frame, at: Place): AccessNode {
    const said = drawing.type === 'shape' && drawing.text ? plainText(drawing.text).trim() : '', words = this.#words;
    const { kind, checked, value } = controlValue(controlState(item, frame.height, this.#looks, this.#cells));
    const name = said || drawing.description?.trim() || drawing.title?.trim() || drawing.name?.trim() || words.things.control, isPlain = kind === 'text' || kind === 'value';
    return {
      role: ROLES[kind], name, ...at, ...(checked !== undefined && { checked }), ...(value && isPlain && { description: value }),
      ...(value && !isPlain && { children: [{ role: 'text', text: value }] }),
    };
  }
}

const ROLES: Readonly<Record<ControlValue['kind'], AccessNode['role']>> = {
  checkbox: 'checkbox', radio: 'radio', button: 'button', choice: 'choice', field: 'field', value: 'picture', text: 'picture',
};
