// What only some documents need in order to be shown: charts, SmartArt, the shapes that have names, equations. Layout waits for
// nothing, so they are loaded before it, and again after an edit, which may have brought in the first chart. That costs
// next to nothing: only what is new in a document is looked at.
import type { ChartEnvironment } from '../../chart/paint/environment.ts';
import type { Chart } from '../../chart/model.ts';
import type { Media, OfficeDocument } from '../../document/document.ts';
import type { SetEquations } from '../../math/in-text.ts';
import type { Scene } from '../../paint/scene.ts';
import { loadPresets, type Presets } from '../geometry/presets.ts';
import { drawnShapes } from '../diagram-shapes.ts';
import type { DiagramFrame, Shape } from '../model.ts';
import type { DrawingEnvironment } from './environment.ts';

export type PaintChart = (chart: Chart, width: number, height: number, environment: ChartEnvironment) => Scene;

export type LayOutDiagram = (diagram: DiagramFrame, media: Readonly<Record<string, Media>>, environment: DrawingEnvironment) => readonly Shape[];

export interface Painters {
  readonly presets?: Presets;              // absent: shapes are rectangles
  readonly charts?: PaintChart;            // absent: nothing is where a chart is
  readonly diagrams?: LayOutDiagram;       // for those without a drawing in the file, as from Office 2007. Absent: they are not shown
  readonly equations?: SetEquations;       // absent: their letters in a line
}

export async function loadPainters(document: OfficeDocument): Promise<Painters> {
  const needs = needsOf(document);
  const [presets, charts, diagrams, equations] = await Promise.all([
    needs & SHAPES ? loadPresets() : undefined,
    needs & CHARTS ? import('../../chart/paint/paint.ts').then(({ paintChart }) => paintChart) : undefined,
    needs & DIAGRAMS ? import('../diagram/index.ts').then(({ diagramShapes }) => diagramShapes) : undefined,
    needs & EQUATIONS ? import('../../math/in-text.ts').then(({ setEquations }) => setEquations) : undefined,
  ]);
  return { ...(presets && { presets }), ...(charts && { charts }), ...(diagrams && { diagrams }), ...(equations && { equations }) };
}

// Whether a diagram has to be laid out to be shown or written.
export const needsDiagrams = (document: OfficeDocument): boolean => (needsOf(document) & DIAGRAMS) !== 0;

// For the environment that the drawings of a document are painted in. Charts that say nothing of their background have
// none on slides and in Word documents, and a white one in sheets. A diagram is laid out again when it says something else
// or has another size, not when it was only moved.
export function paintingWith(
  { presets, charts, diagrams, equations }: Painters, media: Readonly<Record<string, Media>>, { transparentCharts = false } = {},
): Pick<DrawingEnvironment, 'presets' | 'chart' | 'diagram' | 'equations'> {
  const laidOut = new WeakMap<object, { readonly of: DiagramFrame; readonly shapes: readonly Shape[] }>();
  return {
    ...(presets && { presets }), ...(equations && { equations }),
    ...(charts && { chart: (chart, width, height, environment) => charts(chart, width, height, { ...environment, transparentCharts }) }),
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
  one.id === other.id && one.parts === other.parts && one.frame?.width === other.frame?.width && one.frame?.height === other.frame?.height;

// ---- what is in a document ----

const SHAPES = 1, CHARTS = 2, DIAGRAMS = 4, EQUATIONS = 8;
const PLAIN = new Set(['rect', 'line']);   // known without their definitions
// Where nothing of the kind can be. What text looks like is most of all that is in a document.
const ELSEWHERE = new Set(['media', 'kept', 'grid', 'extra', 'props', 'listStyle', 'fill', 'line']);

const known = new WeakMap<object, number>();

// A document is plain data without cycles, and parts of it that have not changed are the same objects as before.
function needsOf(value: unknown): number {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return 0;
  let needs = known.get(value);
  if (needs === undefined) {
    if (Array.isArray(value)) needs = value.reduce<number>((sum, item) => sum | needsOf(item), 0);
    else {
      needs = ownNeeds(value as Readonly<Record<string, unknown>>);
      for (const [key, inner] of Object.entries(value)) if (typeof inner === 'object' && !ELSEWHERE.has(key)) needs |= needsOf(inner);
    }
    known.set(value, needs);
  }
  return needs;
}

const isDiagram = (value: object): value is DiagramFrame => 'type' in value && value.type === 'diagram';

function ownNeeds(value: Readonly<Record<string, unknown>>): number {
  const { type, preset } = value;
  if (type === 'chart') return CHARTS;
  if (type === 'math') return EQUATIONS;
  if (isDiagram(value)) return drawnShapes(value) ? 0 : DIAGRAMS | SHAPES;
  return typeof preset === 'string' && !PLAIN.has(preset) ? SHAPES : 0;
}
