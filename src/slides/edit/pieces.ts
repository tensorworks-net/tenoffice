// In which pieces something can be animated: a text by its paragraphs, a chart by its series or categories, SmartArt by its
// points. Each step is what comes at one click, or by itself after the step before.
import { drawnShapes } from '../../core/drawing/diagram-shapes.ts';
import type { DiagramFrame, Drawing } from '../../core/drawing/model.ts';
import type { Chart } from '../../core/chart/model.ts';
import { isParagraph } from '../../core/text/text.ts';
import { shapeNames } from '../animate/diagram.ts';
import type { Build, Presentation, TimeTarget } from '../model.ts';

export type PiecesBy = 'paragraph' | 'series' | 'category' | 'seriesElement' | 'categoryElement' | 'point' | 'level' | 'levelPoint' | 'together';
export interface Pieces {
  readonly by: PiecesBy;                   // 'levelPoint': level by level, in each one after the other. 'together': each by itself, but all at once
  readonly level?: number;                 // paragraphs: those down to this level come one by one, with what is below them; default 1
  readonly backwards?: boolean;
  readonly after?: number;                 // seconds after the one before, for nobody to click
  readonly background?: boolean;           // the shape itself, or the axes of the chart, too; default for shapes: if there is anything to see of them, for charts: yes
}

type Steps = readonly (readonly TimeTarget[])[];

export const hasLook = (drawing: Drawing): boolean => drawing.type === 'shape' && ((drawing.fill ? drawing.fill.type !== 'none' : (drawing.style?.fill?.index ?? 0) > 0) || (drawing.line?.fill ? drawing.line.fill.type !== 'none' : (drawing.style?.line?.index ?? 0) > 0));

// What a drawing can be taken into.
export const PIECES: Readonly<Partial<Record<Drawing['type'], readonly PiecesBy[]>>> = {
  shape: ['together', 'paragraph'], chart: ['series', 'category', 'seriesElement', 'categoryElement'], diagram: ['together', 'point', 'level', 'levelPoint'],
};

// The steps, and how the file says so; undefined if it stays in one piece. `drawn` are the shapes of SmartArt as it is now.
export function piecesOf(presentation: Presentation, drawing: Drawing, pieces: Pieces, drawn?: readonly Drawing[]): { readonly steps: Steps; readonly build: Partial<Build> & Pick<Build, 'type'> } | undefined {
  if (!PIECES[drawing.type]?.includes(pieces.by)) return undefined;
  const { background = drawing.type === 'chart' || hasLook(drawing), backwards } = pieces;
  const steps = drawing.type === 'shape' ? stepsOfText(drawing, pieces) : drawing.type === 'chart' ? stepsOfChart(drawing, pieces) : drawing.type === 'diagram' ? stepsOfDiagram(targetsOfPoints(presentation, drawing, drawn), pieces) : [], ordered = backwards ? steps.toReversed() : steps;
  if (!ordered.length) return undefined;
  const { id } = drawing, build = { type: drawing.type === 'shape' ? 'text' as const : drawing.type as 'chart' | 'diagram', by: BUILDS[pieces.by] };
  if (drawing.type !== 'shape') {
    // The axes come first, by themselves. If they are not animated they are there from the beginning, which files do not take for granted.
    const first: Steps = drawing.type === 'chart' && background ? [[{ shape: id, part: { series: -3, category: -3, step: 'gridLegend' } }]] : [];
    return { steps: [...first, ...ordered], build: { ...build, ...(drawing.type === 'chart' && !background && { background }) } };
  }
  const [first, ...rest] = ordered;
  return {
    steps: background ? [[{ shape: id, background: true }, ...first!], ...rest] : ordered,
    build: { ...build, ...((pieces.level ?? 1) > 1 && { level: pieces.level! }), ...(background && { background }), ...(backwards && { backwards }), ...(pieces.after !== undefined && { after: pieces.after }) },
  };
}

const BUILDS: Readonly<Record<PiecesBy, string>> = {
  paragraph: 'p', together: 'allAtOnce', series: 'series', category: 'category', seriesElement: 'seriesEl', categoryElement: 'categoryEl', point: 'one', level: 'lvlAtOnce', levelPoint: 'lvlOne',
};

function stepsOfText(drawing: Extract<Drawing, { type: 'shape' }>, { by, level = 1 }: Pieces): Steps {
  const steps: TimeTarget[][] = [];
  for (const [index, { content, props }] of (drawing.text?.blocks ?? []).filter(isParagraph).entries()) {
    if (!content.length) continue;
    const target: TimeTarget = { shape: drawing.id, paragraphs: [index, index] };
    if (steps.length && (by === 'together' || (props.level ?? 0) >= level)) steps.at(-1)!.push(target);
    else steps.push([target]);
  }
  return steps;
}

// Files count series by the place where they stand, and say -4 for all of them.
const ALL = -4;
function stepsOfChart({ id, chart }: Extract<Drawing, { type: 'chart' }>, { by }: Pieces): Steps {
  const series = chart.series.map((_, i) => i), categories = Array.from({ length: countOfCategories(chart) }, (_, i) => i);
  const at = (one: number, category: number, step: string): TimeTarget[] => [{ shape: id, part: { series: one, category, step } }];
  switch (by) {
    case 'series': return series.map((one) => at(one, ALL, 'series'));
    case 'category': return categories.map((one) => at(ALL, one, 'category'));
    case 'seriesElement': return series.flatMap((one) => categories.map((category) => at(one, category, 'ptInSeries')));
    default: return categories.flatMap((category) => series.map((one) => at(one, category, 'ptInCategory')));
  }
}
export const countOfCategories = ({ series }: Chart): number => series.reduce((most, { values, categories }) => Math.max(most, values?.values.length ?? 0, categories?.values.length ?? 0), 0);

// What there is to see for each point of SmartArt, in the order in which it is drawn: its own shapes, and what leads to it,
// such as an arrow. Nobody knows of the shapes of one that has been edited, if it is not told how that is `drawn`: then all
// of a point is meant.
type OfPoint = { readonly point: string; readonly level: number; readonly targets: readonly TimeTarget[] };
export function targetsOfPoints(presentation: Presentation, diagram: DiagramFrame, drawn = drawnShapes(diagram)): readonly OfPoint[] {
  const { id: shape, content } = diagram, targetFor = (part: string): TimeTarget => ({ shape, part: { diagram: part } }), points = content?.points ?? [];
  if (!drawn?.length) return points.map(({ id, level }) => ({ point: id, level, targets: [targetFor(id)] }));
  const levels = new Map(points.map(({ id, level }) => [id, level])), found = new Map<string, { point: string; level: number; targets: TimeTarget[] }>();
  let waiting: TimeTarget[] = [];
  for (const { box, point } of shapeNames(diagram, drawn, presentation)) {
    waiting.push(targetFor(box));
    const level = levels.get(point), known = found.get(point);
    if (level === undefined) continue;
    if (known) known.targets.push(...waiting);
    else found.set(point, { point, level, targets: waiting });
    waiting = [];
  }
  const all = [...found.values()];
  all.at(-1)?.targets.push(...waiting);
  return all;
}

function stepsOfDiagram(points: readonly OfPoint[], { by }: Pieces): Steps {
  const all = points.map(({ targets }) => targets);
  if (by === 'together') return all.length ? [all.flat()] : [];
  if (by === 'point') return all;
  const levels = [...new Set(points.map(({ level }) => level))].sort((a, b) => a - b).map((depth) => points.filter(({ level }) => level === depth).map(({ targets }) => targets));
  return by === 'level' ? levels.map((targets) => targets.flat()) : levels.flat();
}

// How a build takes a drawing apart, read from the file; undefined if it does not, or in a way that is not known.
export function piecesIn({ type, by, background, level, backwards, after }: Build): Pieces | undefined {
  const kinds = PIECES[type === 'text' ? 'shape' : type === 'graphic' ? 'object' : type], known = kinds?.find((kind) => BUILDS[kind] === by);
  return known && { by: known, ...(background !== undefined && { background }), ...(level !== undefined && { level }), ...(backwards && { backwards }), ...(typeof after === 'number' && { after }) };
}
