// Pictures, shapes and charts over the cells. They are held by cells, and so move and grow with them.
import { sizeOf } from '../../core/drawing/edit/media.ts';
import type { ColorContext } from '../../core/color.ts';
import type { Chart } from '../../core/chart/model.ts';
import type { ChartEnvironment } from '../../core/chart/paint/environment.ts';
import { lyingBox } from '../../core/drawing/geometry/reach.ts';
import type { Drawing, Frame, ImageFill } from '../../core/drawing/model.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { emptyFrame, paintingWith } from '../../core/drawing/paint/load.ts';
import { asListStyle, shapeParagraphs } from '../../core/drawing/paint/paragraphs.ts';
import { outlineOf, reachOf } from '../../core/drawing/paint/reach.ts';
import { entryOf } from '../../core/entries.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { type Rect, type Scene } from '../../core/paint/scene.ts';
import type { Sheet, SheetDrawing, Workbook } from '../model.ts';
import { formatValue } from '../number/index.ts';
import { frameOfDrawing } from './anchors.ts';
import { withCellTexts } from './cell-text.ts';
import { type ChartCells, withCells } from './chart-data.ts';
import { paintControl } from './controls/paint.ts';
import { controlState } from './controls/state.ts';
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
  sheet: Pick<Sheet, 'drawings'>, geometry: SheetGeometry, area: Rect, printTheme?: Workbook['theme'],
): PlacedDrawing[] => placedDrawings(sheet, geometry).filter(({ frame, item: { drawing } }) => {
  // On paper a line just outside the clip can still leave a hairline when rasterized.
  // Count its actual outline, including the effects of the style, before painting.
  if (printTheme) {
    const box = lyingBox(frame), half = outlineOf(drawing, printTheme), extra = reachOf({ ...drawing, frame }, printTheme);
    const x = frame.x + box.x, y = frame.y + box.y;
    return x - Math.max(half, extra?.left ?? 0) <= area.x + area.width && x + box.width + Math.max(half, extra?.right ?? 0) >= area.x
      && y - Math.max(half, extra?.top ?? 0) <= area.y + area.height && y + box.height + Math.max(half, extra?.bottom ?? 0) >= area.y;
  }
  const reach = frame.rotation ? Math.abs(frame.width - frame.height) / 2 + 1 : 1; // lines may be thicker than nothing
  return frame.x - reach <= area.x + area.width && frame.x + frame.width + reach >= area.x
    && frame.y - reach <= area.y + area.height && frame.y + frame.height + reach >= area.y;
});

// For a sheet that is a chart: it fills the page.
export const drawingsRect = ({ drawings = [] }: Sheet, box: Rect): PlacedDrawing[] => drawings.map((item) => ({ item, frame: box }));

// ---- painting ----

const USUAL: CharacterProps = { font: { latin: '+mn-lt', eastAsian: '+mn-ea', complex: '+mn-cs' }, size: 11, color: { theme: 'dk1' } };
export const FORMAT_TEXTS = asListStyle(USUAL); // what texts in shapes look like where nothing says so

export const drawingEnvironment = (workbook: Workbook, environment: SheetEnvironment): DrawingEnvironment =>
  makeEnvironment(workbook.theme, workbook.media, looksOf(workbook, environment.fonts).colors, environment);

const makeEnvironment = memoize((
  theme: Workbook['theme'], media: Workbook['media'], colors: ColorContext, environment: SheetEnvironment,
): DrawingEnvironment => {
  const { fonts, hyphenate, images = (id: string) => sizeOf(entryOf(media, id)) } = environment;
  const own: DrawingEnvironment = {
    fonts, theme, colors, images, ...(hyphenate && { hyphenate }), ...paintingWith(environment, media),
    paragraphs: (text, { drawing, defaults, box, width, colors }) => shapeParagraphs(text,
      { styles: [FORMAT_TEXTS, asListStyle(defaults), drawing.type === 'shape' ? drawing.listStyle : undefined], box, ...(width !== undefined && { width }) }, colors ? { ...own, colors } : own),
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

export function formatterFor(locale: string | undefined): FormatNumber {
  let format = formatters.get(locale);
  if (!format) formatters.set(locale, format = (value, code, date1904) => formatValue(value, code, { ...(locale && { locale }), ...(date1904 && { date1904 }) }).text);
  return format;
}

// What charts are painted in, for who looks for their parts and texts. The same object as long as the others are.
export const chartEnvironmentFor = (workbook: Workbook, environment: SheetEnvironment): ChartEnvironment =>
  showing(drawingEnvironment(workbook, environment), formatterFor(environment.locale));
const showing = memoize((environment: DrawingEnvironment, formatNumber: FormatNumber): ChartEnvironment => ({ ...environment, formatNumber }));

// Where the drawings of a sheet get what they show of cells.
export const cellsFor = (workbook: Workbook, index: number, geometry: SheetGeometry | undefined, environment: SheetEnvironment): ChartCells => ({
  workbook, sheet: index, cells: cellsOf(workbook, environment), ...(environment.locale && { locale: environment.locale }),
  geometry: (sheet) => (sheet === index && geometry ? geometry : geometryOf(workbook, workbook.sheets[sheet]!, environment.fonts)),
});

// The same scene as before if nothing has changed. `geometry` tells which rows and columns charts leave out.
export function paintDrawings(
  workbook: Workbook, index: number, drawings: readonly PlacedDrawing[], geometry: SheetGeometry | undefined, environment: SheetEnvironment,
): Scene {
  const { drawings: painter } = environment, by = drawingEnvironment(workbook, environment), context = cellsFor(workbook, index, geometry, environment);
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
    const scene = [...painter?.paintDrawing(under, { ...by, chart }, frame) ?? emptyFrame(frame), ...(over ?? [])];
    painted.set(drawing, { by, charts, state, frame, scene });
    return scene;
  });
}
