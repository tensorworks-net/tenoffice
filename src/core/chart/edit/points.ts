// Points with a look of their own, all of a series at once: slices of pies, bars that each have their color, and the
// branches of treemaps and sunbursts, whose numbers count groups as well.
import type { Path } from '../../document/op.ts';
import type { Color } from '../../color.ts';
import type { Draft } from '../../drawing/edit/draft.ts';
import { solid } from '../create.ts';
import type { Chart, DataPoint, Plot, Series } from '../model.ts';
import { branchesOf, type Branch } from '../paint/branches.ts';
import { colorOf, recolored } from './colors.ts';
import { renumbered } from './context.ts';

const LINED: ReadonlySet<Plot['type']> = new Set<Plot['type']>(['line', 'scatter', 'radar', 'stock', 'paretoLine']);
export const isLined = ({ type, threeD, radarStyle }: Plot): boolean => LINED.has(type) && !threeD && radarStyle !== 'filled';

export const countOf = ({ values }: Series): number => values?.values.length ?? 0;
export const plotOf = (chart: Pick<Chart, 'plots'>, series: Series | undefined): Plot | undefined => chart.plots.find(({ id }) => id === series?.plot);

// Whether each point has a color of its own: as Office does it, only where there is a single series, or in rounds.
export const isVaried = (chart: Pick<Chart, 'series'>, plot: Plot | undefined): boolean => Boolean(plot?.varyColors) && (!plot!.axes || chart.series.filter((one) => one.plot === plot!.id).length === 1);

export function paintPoints(draft: Draft<unknown>, path: Path, series: Series, plot: Plot, colorAt: (point: number, count: number) => Color): void {
  const count = countOf(series), points: Record<number, DataPoint> = { ...series.points };
  for (let i = 0; i < count; i++) {
    const own = points[i], old = own && colorOf(own), color = colorAt(i, count);
    points[i] = old ? recolored(own, old, color) : { ...own, ...(isLined(plot) ? lined(series, own, color) : { fill: solid(color) }) };
  }
  draft.turn([...path, 'points'], points);
}

function lined({ line, marker }: Series, own: DataPoint | undefined, color: Color): Partial<DataPoint> {
  const fill = solid(color), dots = { ...marker, ...own?.marker };
  return { ...(line?.fill?.type !== 'none' && { line: { ...line, ...own?.line, fill } }), ...(dots.symbol !== 'none' && { marker: { ...dots, fill, line: { width: 0.75, ...dots.line, fill } } }) };
}

// ---- branches ----

export const isTree = (plot: Plot | undefined): boolean => plot?.type === 'treemap' || plot?.type === 'sunburst';

const withInner = (branch: Branch): Branch[] => [branch, ...branch.children.flatMap(withInner)];

// The numbers of a branch and of all that is in it.
export function inBranch(series: Series, point: number): readonly number[] {
  const branch = branchesOf(series).flatMap(withInner).find(({ index }) => index === point);
  return branch ? withInner(branch).map(({ index }) => index) : [point];
}

// By how deep it is and by one of its rows.
function numbered(series: Series): Map<string, number> {
  const found = new Map<string, number>();
  const visit = (branches: readonly Branch[], depth: number): number[] => branches.flatMap((branch) => {
    const rows = [branch.row, ...visit(branch.children, depth + 1)];
    for (const row of rows) found.set(`${depth}:${row}`, branch.index);
    return rows;
  });
  visit(branchesOf(series), 0);
  return found;
}

// When rows of a tree come, go or move, or are named otherwise, its branches get other numbers: what was said of them goes along.
export function followBranches(draft: Draft<unknown>, path: Path, before: Series, to: (row: number) => number | undefined = (row) => row): void {
  const { points, labels } = before;
  if (!points && !labels?.points) return;
  const old = numbered(before), now = numbered(draft.get<Series>(path)!), next = new Map<number, number>();
  for (const [place, index] of old) {
    const [depth, row] = place.split(':'), other = to(Number(row)), found = other === undefined ? undefined : now.get(`${depth}:${other}`);
    if (found !== undefined && !next.has(index)) next.set(index, found);
  }
  if (points) draft.set([...path, 'points'], renumbered(points, (index) => next.get(index)));
  if (labels?.points) draft.set([...path, 'labels', 'points'], renumbered(labels.points, (index) => next.get(index)));
}
