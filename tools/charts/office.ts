// Measures our charts against Office's own layout of the same charts: where Excel puts the plot area, titles, legends,
// bars and labels, and how it divides axes. The docx4j project had Excel lay out some 640 charts and published the
// numbers (Apache License 2.0). They are fetched on the first run; only the data is used.
//
//   ./dev node tools/charts/office.ts [--most <points>] [--list <measure>]… [--sizes] [part of a name]…
//
// prints how far off we are by what is measured; with --list the charts that are furthest off in it, or with names all
// that differs in these by more than --most. --sizes adds some 1,800 charts that are others at many sizes.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { arrange, cartesianPlotArea, type AxisTitleView } from '../../src/core/chart/paint/arrange.ts';
import { isCartesian } from '../../src/core/chart/paint/cartesian.ts';
import { plotViews } from '../../src/core/chart/paint/data.ts';
import type { ChartElement } from '../../src/core/chart/paint/elements.ts';
import { boundsOfElement, elementsIn } from '../../src/core/chart/paint/hit.ts';
import type { ChartEnvironment } from '../../src/core/chart/paint/environment.ts';
import { kitOf, layoutChart } from '../../src/core/chart/paint/paint.ts';
import { union } from '../../src/core/paint/bounds.ts';
import { chartsIn, type FoundChart } from './find.ts';
import { paintTitle } from '../../src/core/chart/paint/titles.ts';
import { chartEnvironment } from './show.ts';

const SOURCE = 'https://github.com/plutext/docx4j.git', FOLDER = 'docx4j-chart-render/src/test/resources/charts/render';
const lab = join(homedir(), 'tenoffice/tmp/charts/office/src'), folder = join(lab, FOLDER);

function fetched(): void {
  if (existsSync(folder)) return;
  mkdirSync(lab, { recursive: true });
  const git = (...args: string[]): void => { execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: lab, stdio: 'inherit' }); };
  git('clone', '-q', '--depth', '1', '--filter=blob:none', '--no-checkout', SOURCE, '.');
  git('sparse-checkout', 'set', '--no-cone', `/${FOLDER}/*`);
  git('checkout', '-q');
}

type Measured = Map<string, number>;       // points, or what axes say, by what it is of

// ---- Excel's ----

const ROUND = new Set(['pie', 'doughnut']);
const INSET = 4;                           // what Excel says is counted from here
interface Box { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
interface ExcelAxis { readonly type: number; readonly group?: number; readonly minimumScale?: number; readonly maximumScale?: number; readonly majorUnit?: number; readonly tickLabelSpacing?: number; readonly min?: number; readonly max?: number; readonly unit?: number; readonly spacing?: number; readonly scaleType?: number; readonly title?: Box }
interface ExcelPlot { readonly insideLeft: number; readonly insideTop: number; readonly insideWidth: number; readonly insideHeight: number }
interface ExcelPoint extends Partial<Box> { readonly slice?: Readonly<Record<string, readonly [number | null, number | null]>>; readonly dataLabel?: Partial<Box> }
interface ExcelLayout {
  readonly size: readonly [number, number];
  readonly plotArea?: ExcelPlot;
  readonly title?: Box;
  readonly legend?: Box & { readonly entries?: readonly { readonly left?: number; readonly key?: Box }[] };
  readonly axes?: readonly ExcelAxis[];
  readonly series?: readonly { readonly points?: readonly ExcelPoint[] }[];
}
interface Sweep { readonly sweep: string; readonly rows: readonly (ExcelPlot & { readonly size: number; readonly axes?: readonly ExcelAxis[] })[] }

const middle = (into: Measured, name: string, { left, top, width, height }: Partial<Box>): void => {
  if (left === undefined || top === undefined || width === undefined || height === undefined) return;
  into.set(`${name} x`, left + width / 2 + INSET).set(`${name} y`, top + height / 2 + INSET);
};

function plotOfExcel(into: Measured, { insideLeft, insideTop, insideWidth, insideHeight }: ExcelPlot, axes: readonly ExcelAxis[] = []): Measured {
  into.set('plot left', insideLeft + INSET).set('plot top', insideTop + INSET).set('plot right', insideLeft + insideWidth + INSET).set('plot bottom', insideTop + insideHeight + INSET);
  for (const axis of axes) {
    const name = `axis ${axis.type}.${axis.group ?? 1}`, said = { min: axis.minimumScale ?? axis.min, max: axis.maximumScale ?? axis.max, unit: axis.majorUnit ?? axis.unit, every: axis.tickLabelSpacing ?? axis.spacing };
    for (const [what, value] of Object.entries(said)) if (typeof value === 'number') into.set(`${name} ${what}`, value);
    if (axis.title) middle(into, `${name} title`, axis.title);
  }
  return into;
}

function excels({ plotArea, title, legend, axes, series }: ExcelLayout): Measured {
  const into: Measured = new Map();
  if (plotArea) plotOfExcel(into, plotArea, axes);
  if (title) middle(into, 'title', title);
  if (legend) {
    middle(into, 'legend', legend);
    legend.entries?.forEach(({ key }, i) => { if (key) into.set(`key ${i} left`, key.left + INSET).set(`key ${i} y`, key.top + key.height / 2 + INSET); });
  }
  series?.forEach(({ points = [] }, s) => points.forEach((point, p) => {
    const { slice, dataLabel, left, top, width, height } = point, name = `${s}.${p}`;
    const [x, y] = slice?.['5'] ?? [], [outerX, outerY] = slice?.['3'] ?? [];
    if (typeof x === 'number' && typeof y === 'number' && typeof outerX === 'number' && typeof outerY === 'number') {
      into.set(`pie ${name} x`, x + INSET).set(`pie ${name} y`, y + INSET).set(`pie ${name} radius`, Math.hypot(outerX - x, outerY - y));
    } else if (width === 0) middle(into, `mark ${name}`, point);
    else if (left !== undefined && top !== undefined && width !== undefined && height !== undefined && Math.abs(left) < 5000) {
      into.set(`bar ${name} left`, left + INSET).set(`bar ${name} right`, left + width + INSET).set(`bar ${name} top`, top + INSET).set(`bar ${name} bottom`, top + height + INSET);
    }
    if (dataLabel) middle(into, `label ${name}`, dataLabel);
  }));
  return into;
}

// ---- ours ----

function ours({ chart }: FoundChart, width: number, height: number, environment: ChartEnvironment): Measured {
  const into: Measured = new Map(), plots = plotViews(chart), kit = kitOf(chart, width, height, environment), arrangement = arrange(plots, kit), named = new Map<string, string>();
  const between = plots.filter((plot) => plot.series.length && isCartesian(plot) && !plot.plot.threeD);
  if (between.length) {
    const { inner, axes } = cartesianPlotArea(between, arrangement, kit);
    into.set('plot left', inner.x).set('plot top', inner.y).set('plot right', inner.x + inner.width).set('plot bottom', inner.y + inner.height);
    for (const one of axes) {
      const { view: { axis, x } } = one, name = `axis ${x ? 1 : 2}.${between[0]!.categoryAxis?.id === axis.id || between[0]!.valueAxis?.id === axis.id ? 1 : 2}`;
      named.set(axis.id, name);
      axisOf(into, one, name);
    }
  }
  const { title } = arrangement, box = title && paintTitle(title.box, title.at.x, title.at.y, { element: 'title' }, kit).box;
  if (box) into.set('title x', box.x + box.width / 2).set('title y', box.y + box.height / 2);
  const layout = layoutChart(chart, width, height, environment), bounds = (element: ChartElement) => boundsOfElement(layout, element);
  const center = (name: string, element: ChartElement, over = 0): void => { // text is not in the middle of its line but higher by `over`
    const box = bounds(element), turned = box && box.height > box.width;
    if (box) into.set(`${name} x`, box.x + box.width / 2 + (turned ? over : 0)).set(`${name} y`, box.y + box.height / 2 + (turned ? 0 : over));
  };
  const round = plots.length === 1 && ROUND.has(plots[0]!.plot.type) && !plots[0]!.series[0]?.series.explosion ? elementsIn(layout).filter(({ element }) => element === 'series').map(bounds) : [];
  const circle = round.reduce((all, box) => (all && box ? union(all, box) : all ?? box), undefined);
  if (circle) into.set('pie x', circle.x + circle.width / 2).set('pie y', circle.y + circle.height / 2).set('pie radius', circle.width / 2);
  for (const element of elementsIn(layout)) {
    if (element.element === 'legend') center('legend', element);
    if (element.element === 'legendEntry') {
      const box = bounds(element);
      if (box) into.set(`key ${element.entry} left`, box.x).set(`key ${element.entry} y`, box.y + box.height / 2);
    }
    if (element.element === 'axisTitle') center(`${named.get(element.axis)} title`, element, 0.9);
    if (element.element === 'label') center(`label ${element.series}.${element.point}`, element, 0.8);
    if (element.element === 'series' && element.point !== undefined) {
      const box = bounds(element), name = `bar ${element.series}.${element.point}`;
      center(`mark ${element.series}.${element.point}`, element);
      if (box) into.set(`${name} left`, box.x).set(`${name} right`, box.x + box.width).set(`${name} top`, box.y).set(`${name} bottom`, box.y + box.height);
    }
  }
  return into;
}

function axisOf(into: Measured, { view: { axis, scale, labels } }: AxisTitleView, name: string): void {
  if (scale.band === 0) into.set(`${name} min`, scale.min).set(`${name} max`, scale.max).set(`${name} unit`, scale.major);
  else if (axis.labels !== 'none') into.set(`${name} every`, labels.every);
}

// ---- both ----

const { values: options, positionals: names } = parseArgs({ allowPositionals: true, options: { most: { type: 'string', default: '1' }, sizes: { type: 'boolean' }, list: { type: 'string', multiple: true } } });
const most = Number(options.most);
fetched();

const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
interface Difference { readonly probe: string; readonly what: string; readonly theirs: number; readonly ours: number }
const differences: Difference[] = [];
const compare = (probe: string, theirs: Measured, our: Measured): void => {
  for (const [what, value] of theirs) { const own = our.get(what); if (own !== undefined) differences.push({ probe, what, theirs: value, ours: own }); }
};
for (const file of readdirSync(join(folder, 'excel-layout')).toSorted()) {
  const probe = file.replace(/(\.sweep)?\.json$/, ''), [workbook] = [`${probe}-styled.xlsx`, `${probe}.xlsx`].map((name) => join(folder, 'probes', name)).filter(existsSync);
  if (!workbook || (file.endsWith('.sweep.json') && !options.sizes) || (names.length && !names.some((name) => probe.includes(name)))) continue;
  const [found] = chartsIn(workbook);
  if (!found) continue;
  const environment = await chartEnvironment(found), [width, height] = read<ExcelLayout>(join(folder, 'excel-layout', `${probe}.json`)).size;
  if (file.endsWith('.sweep.json')) {
    const { sweep, rows } = read<Sweep>(join(folder, 'excel-layout', file)), isWidth = sweep.startsWith('width');
    for (const row of rows) compare(`${probe}@${row.size}`, plotOfExcel(new Map(), row, row.axes), ours(found, isWidth ? row.size : width, isWidth ? height : row.size, environment));
  } else {
    const layout = read<ExcelLayout>(join(folder, 'excel-layout', file));
    compare(probe, excels(layout), ours(found, width, height, environment));
  }
}

const off = ({ ours, theirs, what }: Difference): number => (/(min|max|unit|every)$/.test(what) ? Math.abs(ours - theirs) / Math.max(Math.abs(theirs), Math.abs(ours), 1e-12) * 100 : Math.abs(ours - theirs));
const kindOf = ({ what }: Difference): string => what.replace(/\d+\.\d+ |(?<=key )\d+ /, '');
const line = (one: Difference): string => `${one.probe.padEnd(44)} ${one.what.padEnd(18)} Excel ${one.theirs.toFixed(2).padStart(9)}  ours ${one.ours.toFixed(2).padStart(9)}  ${(one.ours - one.theirs).toFixed(2).padStart(8)}`;
for (const kind of (options.list ?? []).map((name) => name.replaceAll('_', ' '))) {
  console.log(`\n${kind}`);
  const seen = new Set<string>();
  for (const one of differences.filter((one) => kindOf(one) === kind && off(one) > most).toSorted((a, b) => off(b) - off(a))) {
    const name = one.probe.replace(/@.*/, '');
    if (!seen.has(name)) console.log(line(one));
    seen.add(name);
  }
}
if (!options.list && names.length) for (const one of differences) if (off(one) > most) console.log(line(one));
console.log('\nhow far off (points; for axes percent)');
for (const [kind, all] of Map.groupBy(differences, kindOf)) {
  const sorted = all.map(off).toSorted((a, b) => a - b), at = (part: number): string => sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))]!.toFixed(2).padStart(8);
  console.log(`${kind.padEnd(14)} ${String(all.length).padStart(6)}  within ${most}: ${(sorted.filter((value) => value <= most).length / sorted.length * 100).toFixed(0).padStart(3)}%  half ${at(0.5)}  nine tenths ${at(0.9)}  most ${at(1)}`);
}
