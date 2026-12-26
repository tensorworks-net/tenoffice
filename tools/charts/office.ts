// Measures our charts against Office's own layout of the same charts: where Excel, and for a few PowerPoint (.pptx), puts
// the plot area, titles, legends, bars and labels, and how it divides axes.
//
//   ./dev node tools/charts/office.ts [--most <points>] [--list <measure>]… [--sizes] [part of a name]…
//
// prints how far off we are by what is measured; with --list the charts that are furthest off in it, or with names all
// that differs in these by more than --most. --sizes adds some 1,800 charts that are others at many sizes.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { arrange, cartesianPlotArea, type AxisTitleView } from '../../src/core/chart/paint/arrange.ts';
import { isCartesian } from '../../src/core/chart/paint/cartesian.ts';
import { plotViews } from '../../src/core/chart/paint/data.ts';
import type { ChartElement } from '../../src/core/chart/paint/elements.ts';
import { boundsOfElement, elementsIn } from '../../src/core/chart/paint/hit.ts';
import type { ChartEnvironment } from '../../src/core/chart/paint/environment.ts';
import { kitOf, layoutChart } from '../../src/core/chart/paint/paint.ts';
import type { Scene } from '../../src/core/paint/scene.ts';
import { chartsIn, type FoundChart } from './find.ts';
import { paintTitle } from '../../src/core/chart/paint/titles.ts';
import { officeData, readJson } from './office-data.ts';
import { chartEnvironment } from './show.ts';

type Measured = Map<string, number>;       // points, or what axes say, by what it is of

// ---- Excel's ----

const INSET = 4;                           // what Office says is counted from here, but for points in PowerPoint
interface Box { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
interface ExcelAxis { readonly type: number; readonly group?: number; readonly minimumScale?: number; readonly maximumScale?: number; readonly majorUnit?: number; readonly tickLabelSpacing?: number; readonly min?: number; readonly max?: number; readonly unit?: number; readonly spacing?: number; readonly scaleType?: number; readonly title?: Box }
interface ExcelPlot { readonly insideLeft: number; readonly insideTop: number; readonly insideWidth: number; readonly insideHeight: number }
interface ExcelPoint extends Partial<Box> { readonly slice?: Readonly<Record<string, readonly [number | null, number | null]>>; readonly dataLabel?: Partial<Box> }
interface ExcelLayout {
  readonly app?: string;
  readonly size: readonly [number, number];
  readonly plotArea?: ExcelPlot;
  readonly title?: Box;
  readonly legend?: Box & { readonly entries?: readonly { readonly left?: number; readonly key?: Box }[] };
  readonly axes?: readonly ExcelAxis[];
  readonly series?: readonly { readonly points?: readonly ExcelPoint[] }[];
}
interface Sweep { readonly sweep: string; readonly rows: readonly (ExcelPlot & { readonly size: number; readonly axes?: readonly ExcelAxis[] })[] }

const middle = (into: Measured, name: string, { left, top, width, height }: Partial<Box>, inset = INSET): void => {
  if (left === undefined || top === undefined || width === undefined || height === undefined) return;
  into.set(`${name} x`, left + width / 2 + inset).set(`${name} y`, top + height / 2 + inset);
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

function excels({ app, plotArea, title, legend, axes, series }: ExcelLayout): Measured {
  const into: Measured = new Map(), inset = app === 'powerpoint' ? 0 : INSET;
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
      into.set(`pie ${name} x`, x + inset).set(`pie ${name} y`, y + inset).set(`pie ${name} radius`, Math.hypot(outerX - x, outerY - y));
    } else if (width === 0) middle(into, `mark ${name}`, point, inset);
    else if (left !== undefined && top !== undefined && width !== undefined && height !== undefined && Math.abs(left) < 5000) {
      into.set(`bar ${name} left`, left + inset).set(`bar ${name} right`, left + width + inset).set(`bar ${name} top`, top + inset).set(`bar ${name} bottom`, top + height + inset);
    }
    if (dataLabel) middle(into, `label ${name}`, dataLabel);
  }));
  return into;
}

// ---- ours ----

// Slices of pies begin at the center and go from there to the rim.
function* slicesIn(scene: Scene, name = ''): Generator<readonly [name: string, circle: readonly [x: number, y: number, radius: number]]> {
  for (const item of scene) {
    const source = item.source as ChartElement | undefined, own = source?.element === 'series' && source.point !== undefined ? `${source.series}.${source.point}` : name;
    if (item.type === 'group') yield* slicesIn(item.items, own);
    if (item.type !== 'path' || !own) continue;
    const [first, second, third] = item.path;
    if (first?.[0] === 'M' && second?.[0] === 'L' && third?.[0] === 'C') yield [own, [first[1], first[2], Math.hypot(second[1] - first[1], second[2] - first[2])]];
  }
}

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
  for (const [name, [x, y, radius]] of slicesIn(layout.scene)) into.set(`pie ${name} x`, x).set(`pie ${name} y`, y).set(`pie ${name} radius`, radius);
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
const most = Number(options.most), folder = officeData();

interface Difference { readonly probe: string; readonly what: string; readonly theirs: number; readonly ours: number }
const differences: Difference[] = [];
const compare = (probe: string, theirs: Measured, our: Measured): void => {
  for (const [what, value] of theirs) { const own = our.get(what); if (own !== undefined) differences.push({ probe, what, theirs: value, ours: own }); }
};
const APPS = { 'excel-layout': 'xlsx', 'powerpoint-layout': 'pptx' };
for (const [layouts, format] of Object.entries(APPS)) for (const file of readdirSync(join(folder, layouts)).toSorted()) {
  const name = file.replace(/(\.sweep)?\.json$/, ''), probe = format === 'xlsx' ? name : `${name}.${format}`;
  const [document] = [`${name}-styled.${format}`, `${name}.${format}`].map((one) => join(folder, 'probes', one)).filter(existsSync);
  if (!document || (file.endsWith('.sweep.json') && !options.sizes) || (names.length && !names.some((part) => probe.includes(part)))) continue;
  const [found] = chartsIn(document);
  if (!found) continue;
  const environment = await chartEnvironment(found), [width, height] = readJson<ExcelLayout>(join(folder, layouts, `${name}.json`)).size;
  if (file.endsWith('.sweep.json')) {
    const { sweep, rows } = readJson<Sweep>(join(folder, layouts, file)), isWidth = sweep.startsWith('width');
    for (const row of rows) compare(`${probe}@${row.size}`, plotOfExcel(new Map(), row, row.axes), ours(found, isWidth ? row.size : width, isWidth ? height : row.size, environment));
  } else {
    const layout = readJson<ExcelLayout>(join(folder, layouts, file));
    compare(probe, excels(layout), ours(found, width, height, environment));
  }
}

const off = ({ ours, theirs, what }: Difference): number => (/(min|max|unit|every)$/.test(what) ? Math.abs(ours - theirs) / Math.max(Math.abs(theirs), Math.abs(ours), 1e-12) * 100 : Math.abs(ours - theirs));
const kindOf = ({ what }: Difference): string => what.replace(/\d+\.\d+ |(?<=key )\d+ /, '');
const line = (one: Difference): string => `${one.probe.padEnd(44)} ${one.what.padEnd(18)} Office ${one.theirs.toFixed(2).padStart(9)}  ours ${one.ours.toFixed(2).padStart(9)}  ${(one.ours - one.theirs).toFixed(2).padStart(8)}`;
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
