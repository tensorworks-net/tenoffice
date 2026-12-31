// What only some documents need in order to be shown: drawings at all, and of those charts, SmartArt, WordArt and more. Layout
// waits for nothing, so they are loaded before it, and again after an edit that brought in the first of a kind. To ask
// whether it did (`needsPainters`) costs next to nothing: only what is new in a document is looked at.
import { entryOf } from '../../entries.ts';
import type { ChartEnvironment } from '../../chart/paint/environment.ts';
import type { ChartText } from '../../chart/paint/texts.ts';
import type { Chart, Regions } from '../../chart/model.ts';
import type { Media, OfficeDocument } from '../../document/document.ts';
import type { SetEquations } from '../../math/in-text.ts';
import { rectPath, solid, type Rect, type Scene } from '../../paint/scene.ts';
import { themedClasses } from '../../paint/themed.ts';
import { isArt } from '../../text/strokes.ts';
import type { Presets } from '../geometry/presets.ts';
import { drawnShapes } from '../diagram-shapes.ts';
import type { DiagramFrame, Drawing, ObjectFrame, Shape, ShapeStyle } from '../model.ts';
import { withEditedCharts } from '../object-charts.ts';
import type { Theme } from '../theme.ts';
import type { DrawingEnvironment } from './environment.ts';

export type PaintChart = (chart: Chart, width: number, height: number, environment: ChartEnvironment) => Scene;

export type LayOutDiagram = (diagram: DiagramFrame, media: Readonly<Record<string, Media>>, environment: DrawingEnvironment) => readonly Shape[];

export interface Painters {
  readonly drawings?: typeof import('./index.ts'); // Word documents and sheets often have none. Absent: an empty frame is where one is
  readonly presets?: Presets;              // absent: shapes are rectangles
  readonly tables?: DrawingEnvironment['tables']; // on slides. Absent: nothing is where one is
  readonly charts?: PaintChart;            // absent: nothing is where a chart is
  readonly libreOffice?: ChartEnvironment['libreOffice']; // absent: charts of OpenDocument are laid out like those of Excel
  readonly maps?: ChartEnvironment['maps']; // absent: nothing is where the map of a chart is
  readonly chartText?: ChartText;          // absent: nobody can write in the titles and labels of a chart
  readonly diagrams?: LayOutDiagram;       // for those without a drawing in the file, as from Office 2007. Absent: they are not shown
  readonly equations?: SetEquations;       // absent: their letters in a line
  readonly inEquations?: typeof import('../../math/in-text.ts'); // where a place in one is, for whoever writes there. Absent: nobody can
  readonly warp?: DrawingEnvironment['warp']; // absent: WordArt is text in lines
  readonly space?: DrawingEnvironment['space']; // absent: what stands in space is flat
  readonly stageOf?: typeof import('./depth/stage.ts').stageOf;
  readonly borderArt?: typeof import('../border-art/index.ts'); // of the pages of Word documents. Absent: there are none where they are made of pictures
}

const DRAWINGS = 1, SHAPES = 2, TABLES = 4, CHARTS = 8, DIAGRAMS = 16, EQUATIONS = 32, WARPS = 64, SPACE = 128, DRAWN = 1 << 16, BORDERS = 1 << 17, MAPS = 1 << 18, IN_ODF = 1 << 19;
const INCOMPLETE = 1 << 21; // SmartArt with data but missing definitions
const PARTS: { readonly [Name in keyof Painters]-?: readonly [need: number, load: () => Promise<NonNullable<Painters[Name]>>] } = {
  drawings: [DRAWINGS, () => import('./index.ts')],
  presets: [SHAPES, async () => (await import('../geometry/presets.ts')).loadPresets()],
  tables: [TABLES, () => import('./table.ts')],
  charts: [CHARTS, async () => (await import('../../chart/paint/paint.ts')).paintChart],
  libreOffice: [IN_ODF, () => import('../../chart/paint/libreoffice/index.ts')],
  maps: [MAPS, () => import('../../chart/paint/regions.ts')],
  chartText: [CHARTS, async () => (await import('../../chart/paint/texts.ts')).chartText],
  diagrams: [DIAGRAMS, async () => (await import('../diagram/index.ts')).diagramShapes],
  equations: [EQUATIONS, async () => (await import('../../math/in-text.ts')).setEquations],
  inEquations: [EQUATIONS, () => import('../../math/in-text.ts')],
  warp: [WARPS, async () => (await import('./warp.ts')).paintWarped],
  space: [SPACE, async () => (await import('./depth/space.ts')).spaceOf],
  stageOf: [SPACE, async () => (await import('./depth/stage.ts')).stageOf],
  borderArt: [BORDERS, () => import('../border-art/index.ts')],
};
const NAMES = Object.keys(PARTS) as (keyof Painters)[];

const loaded = new Map<number, Promise<Painters>>(), ALL = NAMES.reduce((all, name) => all | PARTS[name][0], 0);

// The same object for all documents that need the same. Maps have megabytes of coasts, which are unpacked now.
export async function loadPainters(document: OfficeDocument): Promise<Painters> {
  const needs = needsOf(document) & ALL;
  let painters = loaded.get(needs);
  if (!painters) {
    const names = NAMES.filter((name) => needs & PARTS[name][0]);
    painters = Promise.all(names.map(async (name) => [name, await PARTS[name][1]()])).then((parts) => Object.fromEntries(parts) as Painters);
    painters.catch(() => { loaded.delete(needs); }); // without a network: another time there may be one
    loaded.set(needs, painters);
  }
  const { maps } = await painters;
  if (maps) await Promise.all(Array.from(mapsIn(document), maps.prepareGeography));
  return painters;
}

// Whether a document has something to show that these painters cannot, which an edit may have brought in: a question to be
// asked after each. If so, load them again, and lay it out with them.
export const needsPainters = (document: OfficeDocument, painters: Painters): boolean => {
  const needs = needsOf(document);
  return NAMES.some((name) => (needs & PARTS[name][0]) !== 0 && !painters[name]);
};

// Where a drawing is that cannot be painted yet.
export const emptyFrame = ({ x, y, width, height }: Rect): Scene => [{ type: 'path', path: rectPath({ x, y, width, height }), stroke: { paint: solid([128, 128, 128, 1]), width: 0.75 } }];

// Whether a diagram has to be laid out to be shown or written.
export const needsDiagrams = (document: OfficeDocument): boolean => (needsOf(document) & DIAGRAMS) !== 0;

// For the environment that the drawings of a document are painted in. Charts that say nothing of their background have
// none on slides and in Word documents, and a white one in sheets. A diagram is laid out again when it says something else
// or has another size, not when it was only moved.
export function paintingWith(
  { presets, charts, libreOffice, maps, chartText, diagrams, equations, inEquations, tables, warp, space, stageOf }: Painters, media: Readonly<Record<string, Media>>, { transparentCharts = false } = {},
): Pick<DrawingEnvironment, 'presets' | 'chart' | 'chartText' | 'diagram' | 'equations' | 'inEquations' | 'tables' | 'warp' | 'space' | 'stageOf' | 'themed'> {
  const laidOut = new WeakMap<object, { readonly of: DiagramFrame; readonly shapes: readonly Shape[] }>();
  return {
    themed: (svg) => themedClasses(entryOf(media, svg)),
    ...(presets && { presets }), ...(equations && { equations }), ...(inEquations && { inEquations }), ...(tables && { tables }), ...(warp && { warp }), ...(space && { space }),
    ...(stageOf && { stageOf: (drawing, box) => stageOf(drawing, box, media) }),
    ...(charts && { chart: (chart, width, height, environment) => charts(chart, width, height, { ...environment, ...(libreOffice && { libreOffice }), ...(maps && { maps }), transparentCharts }) }),
    ...(chartText && { chartText }),
    ...(diagrams && { diagram: (diagram, environment) => {
      const key = diagram.content ?? diagram.parts, known = laidOut.get(key);
      if (known && isAlike(known.of, diagram)) return known.shapes;
      const shapes = diagrams(diagram, media, environment);
      laidOut.set(key, { of: diagram, shapes });
      return shapes;
    } }),
  };
}

const isAlike = (one: DiagramFrame, other: DiagramFrame): boolean =>
  one.id === other.id && one.parts === other.parts && one.shapes === other.shapes && one.frame?.width === other.frame?.width && one.frame?.height === other.frame?.height;

// ---- what is in a document ----

const PLAIN = new Set(['rect', 'line']);   // known without their definitions
// Where nothing of the kind can be, though it may look like it, as a Word style for tables does. What text looks like is most of all
// that is in a document, or an outline of its own (`custom`), as every part of a map has.
const ELSEWHERE = new Set(['frame', 'media', 'kept', 'grid', 'extra', 'props', 'styles', 'listStyle', 'fill', 'line', 'effects', 'custom']);

// Of the three effects that a theme has some stand in space, in Office's of 2007 the third. That only matters if it is used.
const USED = [0, 1 << 8, 1 << 9, 1 << 10], DEEP = 3; // as many bits further on it is said that the theme's stands in space

function needsOf(document: OfficeDocument): number {
  const own = 'kind' in document && document.kind === 'visio' ? diagramNeeds(document) : needsIn(document);
  const needs = own & (DIAGRAMS | DRAWN) ? own | needsOfLooks(document.media, (own & DIAGRAMS) !== 0) : own;
  return USED.some((bit) => needs & bit && needs & (bit << DEEP)) ? needs | SPACE : needs;
}

// What the boxes of a diagram that is still to be laid out will look like is in a part of the file: bodies with edges, or seen
// from the side. Of one that has its shapes only the camera is there, if it has one for all of them.
function needsOfLooks(media: Readonly<Record<string, Media>> = {}, isNew: boolean): number {
  let needs = looks.get(media);
  if (!needs) {
    const parts = Object.values(media).filter(({ type }) => /diagram(?:Style|Data)/.test(type)).map(({ data }) => new TextDecoder().decode(data)), drawn = parts.some((part) => TURNED.test(part)) ? SPACE : 0;
    looks.set(media, needs = { drawn, made: parts.reduce((sum, part) => [...part.matchAll(/<a:effectRef idx="([1-3])"/g)].reduce((all, [, index]) => all | USED[Number(index)]!, sum) | (/<a:(?:bevel|rot )|\sextrusionH=/.test(part) ? SPACE : 0), drawn) });
  }
  return isNew ? needs.made : needs.drawn;
}
const TURNED = /<\w+:camera\b[^<>]*(?:\bprst="(?!orthographicFront")|[^/]>)/;
const looks = new WeakMap<object, { readonly drawn: number; readonly made: number }>();

const known = new WeakMap<object, number>();

// Diagram geometry can contain hundreds of thousands of rows. Only the text
// and a few sheet cells call for additional painters. Look at masters and
// styles as well, since a page can inherit the effect without a local cell.
const bySheet = new WeakMap<object, number>();
const THEMED_BEVEL = 1 << 20;
interface SheetTree {
  readonly pages?: readonly SheetTree[];
  readonly masters?: readonly SheetTree[];
  readonly styles?: readonly SheetTree[];
  readonly shapes?: readonly SheetTree[];
  readonly themeParts?: readonly { readonly xml: string }[];
  readonly text?: unknown;
  readonly cells?: Readonly<Record<string, { readonly value?: number | string; readonly formula?: string }>>;
}

function diagramNeeds(part: object): number {
  let needs = bySheet.get(part);
  if (needs !== undefined) return needs;
  const { pages, masters, styles, shapes, text, cells, themeParts } = part as SheetTree;
  needs = needsIn(text);
  if (cells) for (const key of ['RotationType', 'BevelTopType', 'BevelBottomType']) {
    const cell = entryOf(cells, key);
    if (!cell) continue;
    if (Number(cell.value) > 0 || (cell.value === undefined && cell.formula)) needs |= SPACE;
    else if (cell.value === 'Themed' || cell.formula === 'THEMEVAL()') needs |= THEMED_BEVEL;
  }
  for (const children of [pages, masters, styles, shapes]) if (children) for (const child of children) needs |= diagramNeeds(child);
  if (needs & THEMED_BEVEL && themeParts?.some(({ xml }) => /<(?:[\w.-]+:)?bevelT\b/.test(xml))) needs |= SPACE;
  bySheet.set(part, needs);
  return needs;
}

// A document is plain data without cycles, and parts of it that have not changed are the same objects as before.
function needsIn(value: unknown): number {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return 0;
  let needs = known.get(value);
  if (needs === undefined) {
    if (Array.isArray(value)) needs = value.reduce<number>((sum, item) => sum | needsIn(item), 0);
    else {
      needs = ownNeeds(value as Readonly<Record<string, unknown>>);
      for (const key of Object.keys(value)) {
        if (!ELSEWHERE.has(key)) needs |= needsIn(entryOf(value as Readonly<Record<string, unknown>>, key));
      }
    }
    known.set(value, needs);
  }
  return needs;
}

// Only what has one in it is looked at.
function* mapsIn(value: unknown): Generator<Regions> {
  if (typeof value !== 'object' || value === null || !(needsIn(value) & MAPS)) return;
  if (isChart(value)) for (const { regions } of value.chart.series) { if (regions) yield regions; }
  else for (const [key, inner] of Object.entries(value)) if (!ELSEWHERE.has(key)) yield* mapsIn(inner);
}

const isChart = (value: object): value is { readonly chart: Chart } => 'type' in value && (value.type === 'chart' || value.type === 'object') && 'chart' in value;
const needsOfChart = ({ plots, rules }: Partial<Chart>): number => CHARTS | (plots?.some(({ type }) => type === 'map') ? MAPS : 0) | (rules === 'libreOffice' ? IN_ODF : 0);
const isDiagram = (value: object): value is DiagramFrame => 'type' in value && value.type === 'diagram';
const isObject = (value: object): value is ObjectFrame => 'type' in value && value.type === 'object';

export const hasDrawnDiagrams = (value: unknown): boolean => (needsIn(value) & (DRAWN | INCOMPLETE)) !== 0;
export const needsDiagramParts = (value: unknown): boolean => (needsIn(value) & INCOMPLETE) !== 0;

// The document with something else for diagrams with saved shapes or missing definitions, wherever they are in it.
export function mapDrawnDiagrams<T>(value: T, change: (diagram: DiagramFrame) => Drawing): T {
  if (typeof value !== 'object' || value === null || !hasDrawnDiagrams(value)) return value;
  if (isDiagram(value)) return change(value) as T;
  if (Array.isArray(value)) return value.map((item) => mapDrawnDiagrams(item, change)) as T;
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, ELSEWHERE.has(key) ? inner : mapDrawnDiagrams(inner, change)])) as T;
}

// Whether the pages of a section, or their headers, have pictures or gradients behind them.
type Ground = { readonly fill?: { readonly type?: string } } | undefined;
type Grounds = { readonly [Name in 'background' | 'headerRoom' | 'footerRoom']?: Ground } & { readonly laterPages?: { readonly background?: Ground } };
const hasGround = (section: unknown): boolean => {
  if (typeof section !== 'object' || section === null) return false;
  const { background, headerRoom, footerRoom, laterPages } = section as Grounds;
  return [background, headerRoom, footerRoom, laterPages?.background].some((ground) => ground?.fill?.type !== undefined && ground.fill.type !== 'solid' && ground.fill.type !== 'none');
};

// Whether they have borders of a style that is not one of lines.
const hasBorderArt = (section: unknown): boolean => typeof section === 'object' && section !== null && 'borders' in section && typeof section.borders === 'object' && section.borders !== null
  && Object.values(section.borders).some((side: unknown) => typeof side === 'object' && side !== null && 'style' in side && isArt(String(side.style)));

function ownNeeds(value: Readonly<Record<string, unknown>>): number {
  const { type, preset, drawing, table, warp, scene3d, style, effects, backgroundFill, props, section = (props as Readonly<Record<string, unknown>> | null | undefined)?.section } = value;
  if (type === 'chart') return value.chart ? needsOfChart(value.chart) : 0; // a placeholder for one has none
  if (type === 'math') return EQUATIONS;
  if (isObject(value) && value.chart) return withEditedCharts(value) === value ? 0 : needsOfChart(value.chart); // its picture, until it was edited
  if (Array.isArray(effects)) return effects.reduce<number>((sum, effect: Theme['effects'][number], i) => (effect.scene3d ? sum | (USED[i + 1] ?? 0) << DEEP : sum), 0);
  return (isDiagram(value) ? (drawnShapes(value) ? 0 : DIAGRAMS | SHAPES) | (value.shapes?.length && value.parts ? DRAWN : 0)
    | (value.parts?.data && (!value.parts.layout || !value.parts.style || !value.parts.colors) ? INCOMPLETE : 0) : 0)
    | (typeof preset === 'string' && !PLAIN.has(preset) ? SHAPES : 0)
    | (typeof drawing === 'object' || typeof backgroundFill === 'object' || hasGround(section) ? DRAWINGS : 0)
    | (type === 'table' && typeof table === 'object' ? TABLES : 0)
    | (typeof warp === 'object' ? WARPS : 0)
    | (typeof scene3d === 'string' ? SPACE : 0)
    | (hasBorderArt(section) ? BORDERS : 0)
    | (USED[(style as ShapeStyle | undefined)?.effect?.index ?? 0] ?? 0);
}
