// Pictures, shapes and charts over the cells. They are held by cells, and so move and grow with them.
import { sizeOf } from '../../core/drawing/edit/media.ts';
import type { ColorContext } from '../../core/color.ts';
import type { Chart } from '../../core/chart/model.ts';
import type { Drawing, Frame, ImageFill } from '../../core/drawing/model.ts';
import { paintDrawing } from '../../core/drawing/paint/drawing.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { paintingWith } from '../../core/drawing/paint/load.ts';
import { asListStyle, shapeParagraphs } from '../../core/drawing/paint/paragraphs.ts';
import { entryOf } from '../../core/entries.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { type Rect, type Scene } from '../../core/paint/scene.ts';
import type { Sheet, SheetAnchor, SheetDrawing, Workbook } from '../model.ts';
import { formatValue } from '../number/index.ts';
import { parseCell } from '../refs.ts';
import { withCellTexts } from './cell-text.ts';
import { type ChartCells, withCells } from './chart-data.ts';
import { controlState, paintControl } from './controls.ts';
import { cellsOf, type SheetEnvironment } from './environment.ts';
import { geometryOf, type SheetGeometry } from './geometry.ts';
import { looksOf } from './look.ts';
import { SCREEN } from './sizes.ts';
import { buttonsOf } from './slicers/buttons.ts';
import { paintSlicer } from './slicers/paint.ts';
import { memoize } from './memo.ts';

export interface PlacedDrawing {
  readonly item: SheetDrawing;
  readonly frame: Frame;                   // on the sheet
}

// Where an anchor is on the sheet. A place in a cell is never beyond the cell's end. On paper Excel stretches drawings with
// the cells, whatever holds them.
export function anchorRect(anchor: SheetAnchor, geometry: SheetGeometry): Rect {
  const { rows, columns, rtl, paper: { rows: down, columns: across } = SCREEN } = geometry;
  const pointOf = ({ cell, dx, dy }: { readonly cell: string; readonly dx: number; readonly dy: number }): readonly [number, number] => {
    const { row, column } = parseCell(cell) ?? { row: 0, column: 0 };
    return [columns.start(column) + Math.min(dx * across, columns.size(column)), rows.start(row) + Math.min(dy * down, rows.size(row))];
  };
  const [x, y] = 'from' in anchor ? pointOf(anchor.from) : [anchor.x * across, anchor.y * down];
  const [right, bottom] = 'to' in anchor ? pointOf(anchor.to) : [x + anchor.width * across, y + anchor.height * down];
  const width = Math.max(0, right - x), height = Math.max(0, bottom - y);
  return { x: rtl ? -x - width : x, y, width, height };
}

// A quarter turn leaves a drawing's anchor around it as it was before it was turned, or as Excel says: around it as it is
// seen when it is turned by more than 45 degrees.
export function frameOfDrawing({ anchor, drawing }: SheetDrawing, geometry: SheetGeometry): Frame {
  const { x, y, width, height } = anchorRect(anchor, geometry), { rotation = 0, flipH, flipV } = drawing.frame ?? {};
  const quarter = (((rotation % 180) + 180) % 180), lies = 'to' in anchor && quarter >= 45 && quarter < 135;
  const box = lies ? { x: x + (width - height) / 2, y: y + (height - width) / 2, width: height, height: width } : { x, y, width, height };
  return { ...box, ...(rotation && { rotation }), ...(flipH && { flipH }), ...(flipV && { flipV }) };
}

// Those that can be seen, from the lowest to the highest. The shapes of form controls say that they are hidden: programs that
// do not know controls are not to show them.
export const placedDrawings = (
  { drawings = [] }: Pick<Sheet, 'drawings'>, geometry: SheetGeometry,
): PlacedDrawing[] => drawings.flatMap((item): PlacedDrawing[] => {
  if (item.drawing.hidden && !item.control && !item.image) return [];
  const frame = frameOfDrawing(item, geometry);
  return frame.width > 0 || frame.height > 0 ? [{ item, frame }] : [];
});

// Those of them that are in a part of the sheet, or reach into it.
export const drawingsIn = (
  sheet: Pick<Sheet, 'drawings'>, geometry: SheetGeometry, area: Rect,
): PlacedDrawing[] => placedDrawings(sheet, geometry).filter(({ frame }) => {
  const reach = frame.rotation ? Math.abs(frame.width - frame.height) / 2 + 1 : 1; // lines may be thicker than nothing
  return frame.x - reach <= area.x + area.width && frame.x + frame.width + reach >= area.x
    && frame.y - reach <= area.y + area.height && frame.y + frame.height + reach >= area.y;
});

// For a sheet that is a chart: it fills the page.
export const drawingsRect = ({ drawings = [] }: Sheet, box: Rect): PlacedDrawing[] => drawings.map((item) => ({ item, frame: box }));

// ---- painting ----

const USUAL: CharacterProps = { font: { latin: '+mn-lt', eastAsian: '+mn-ea', complex: '+mn-cs' }, size: 11, color: { theme: 'dk1' } };
const FORMAT_TEXTS = asListStyle(USUAL);

export const drawingEnvironment = (workbook: Workbook, environment: SheetEnvironment): DrawingEnvironment =>
  makeEnvironment(workbook.theme, workbook.media, looksOf(workbook, environment.fonts).colors, environment);

const makeEnvironment = memoize((
  theme: Workbook['theme'], media: Workbook['media'], colors: ColorContext, environment: SheetEnvironment,
): DrawingEnvironment => {
  const { fonts, images = (id: string) => sizeOf(entryOf(media, id)) } = environment;
  const own: DrawingEnvironment = {
    fonts, theme, colors, images, ...paintingWith(environment, media),
    paragraphs: (text, { defaults, box, width, colors }) => shapeParagraphs(text,
      { styles: [FORMAT_TEXTS, asListStyle(defaults)], box, ...(width !== undefined && { width }) }, colors ? { ...own, colors } : own),
  };
  return own;
});

interface Painted {
  readonly by: DrawingEnvironment;
  readonly charts: readonly Chart[];
  readonly state: string;                  // of what else it takes from cells
  readonly frame: Frame;
  readonly scene: Scene;
}
const painted = new WeakMap<Drawing, Painted>();
const sameFrame = (a: Frame, b: Frame): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

const chartsIn = (drawing: Drawing): Chart[] =>
  (drawing.type === 'chart' ? [drawing.chart] : drawing.type === 'group' ? drawing.children.flatMap(chartsIn) : []);

// How something looked that only the program knows that made it.
const pictureOf = ({ id, frame }: Drawing, image: ImageFill): Drawing => ({ type: 'picture', id, ...(frame && { frame }), image });

// How charts show numbers. For a locale always the same function: that is how they know that they still look the same.
type FormatNumber = (value: number, code: string, date1904?: boolean) => string;
const formatters = new Map<string | undefined, FormatNumber>();

function formatterFor(locale: string | undefined): FormatNumber {
  let format = formatters.get(locale);
  if (!format) formatters.set(locale, format = (value, code, date1904) => formatValue(value, code, { ...(locale && { locale }), ...(date1904 && { date1904 }) }).text);
  return format;
}

// The same scene as before if nothing has changed. `geometry` tells which rows and columns charts leave out.
export function paintDrawings(
  workbook: Workbook, index: number, drawings: readonly PlacedDrawing[], geometry: SheetGeometry | undefined, environment: SheetEnvironment,
): Scene {
  const by = drawingEnvironment(workbook, environment), locale = environment.locale && { locale: environment.locale };
  const context: ChartCells = {
    workbook, sheet: index, cells: cellsOf(workbook, environment), ...locale,
    geometry: (sheet) => (sheet === index && geometry ? geometry : geometryOf(workbook, workbook.sheets[sheet]!, environment.fonts)),
  };
  const formatNumber = formatterFor(environment.locale);
  const looks = looksOf(workbook, environment.fonts);
  return drawings.flatMap(({ item, frame }) => {
    const { drawing } = item, charts = chartsIn(drawing).map((chart) => withCells(chart, context)), texts: string[] = [];
    const now = withCellTexts(drawing, context, texts), control = item.control === undefined ? undefined : controlState(item, frame.height, looks, context);
    const buttons = item.slicer && buttonsOf(item.slicer, context);
    const state = JSON.stringify([texts, control, buttons]), known = painted.get(drawing);
    const isKnown = known && known.by === by && known.state === state && sameFrame(known.frame, frame) && charts.every((chart, i) => chart === known.charts[i]);
    if (isKnown) return known.scene;
    if (item.slicer && buttons) {
      const scene = paintSlicer(item.slicer, buttons, frame, looks, workbook.tableStyles);
      painted.set(drawing, { by, charts, state, frame, scene });
      return scene;
    }
    const chart: DrawingEnvironment['chart'] = (value, width, height, given) =>
      environment.charts?.(withCells(value, context), width, height, { ...given, formatNumber }) ?? [];
    const over = control && paintControl(now, control, frame, looks), { hidden: _, ...shown } = now;
    const under = over && shown.type === 'shape' ? { ...shown, text: { blocks: [] } } : item.image ? pictureOf(now, item.image) : control ? shown : now;
    const scene = [...paintDrawing(under, { ...by, chart }, frame), ...(over ?? [])];
    painted.set(drawing, { by, charts, state, frame, scene });
    return scene;
  });
}
