// Charts of OpenDocument made to find out what LibreOffice does with them, and what it did: every text and line with its place,
// from the SVG that it draws, which is exact to a hundredth of a millimeter.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAB } from '../corpus/source.ts';
import { odfDeck, type OdfChart } from './decks.ts';

type Attributes = Readonly<Record<string, string | number>>;
export interface ProbeSeries { readonly name?: string; readonly values: readonly (number | null)[]; readonly x?: readonly number[]; readonly sizes?: readonly number[]; readonly look?: Attributes; readonly graphic?: Attributes; readonly secondary?: boolean; readonly class?: string; readonly inner?: string; readonly points?: string; readonly looks?: Readonly<Record<number, Attributes>> } // of single points
export interface Probe {
  readonly kind: string;                   // bar, line, area, scatter, bubble, circle, ring, radar, filled-radar, stock
  readonly width?: number;                 // centimeters
  readonly height?: number;
  readonly categories?: readonly string[];
  readonly series: readonly ProbeSeries[];
  readonly plot?: Attributes;              // properties of the plot area, axes and so on: `{ 'chart:vertical': 'true' }`
  readonly x?: Attributes;
  readonly y?: Attributes;
  readonly y2?: Attributes;
  readonly z?: Attributes;
  readonly title?: string;
  readonly subtitle?: string;
  readonly xTitle?: string;
  readonly yTitle?: string;
  readonly legend?: Attributes;            // of the element
  readonly size?: number;                  // of the letters of axes and legend
  readonly titles?: readonly [title: number, subtitle: number, axes: number];
  readonly area?: string;                  // attributes and what else is in the plot area
  readonly scene?: string;
}

const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const written = (attributes: Attributes): string => Object.entries(attributes).map(([name, value]) => ` ${name}="${escaped(String(value))}"`).join('');
const COLORS = ['004586', 'ff420e', 'ffd320', '579d1c', '7e0021', '83caff', '314004', 'aecf00', '4b1f6f', 'ff950e', 'c5000b', '0084d1'];
const letters = (index: number): string => (index < 26 ? '' : letters(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));

// As LibreOffice writes one itself.
export function probeChart(probe: Probe): OdfChart {
  const { kind, width = 16, height = 9, categories, series, plot = {}, size = 10, legend, titles: [large, less, small] = [13, 11, 9] } = probe, styles: string[] = [];
  const style = (chart: Attributes, graphic: Attributes, letters = size): string => {
    styles.push(`<style:style style:name="s${styles.length}" style:family="chart"><style:chart-properties${written(chart)}/><style:graphic-properties${written(graphic)}/><style:text-properties fo:font-size="${letters}pt"/></style:style>`);
    return `s${styles.length - 1}`;
  };
  const gray = { 'svg:stroke-color': '#b3b3b3' }, xy = kind === 'scatter' || kind === 'bubble', rows = Math.max(...series.map(({ values }) => values.length));
  const titled = (name: string, text: string | undefined, letters: number, angle = 0): string => (text === undefined ? '' : `<chart:${name} chart:style-name="${style({ 'chart:auto-position': 'true', ...(angle && { 'style:rotation-angle': angle }) }, { 'draw:stroke': 'none', 'draw:fill': 'none' }, letters)}"><text:p>${escaped(text)}</text:p></chart:${name}>`);
  const axis = (dimension: string, name: string, own: Attributes, title: string, inner = ''): string => {
    const look = style({ 'chart:display-label': 'true', 'chart:logarithmic': 'false', 'chart:reverse-direction': 'false', 'text:line-break': 'false', 'loext:try-staggering-first': 'false', 'chart:link-data-style-to-source': 'true', ...(name === 'secondary-y' ? { 'chart:axis-position': 'end' } : { 'chart:axis-position': 0 }), ...own }, gray);
    return `<chart:axis chart:dimension="${dimension}" chart:name="${name}" chart:style-name="${look}">${title}${inner}</chart:axis>`;
  };
  const columns = series.flatMap(({ name, values, x, sizes }, i) => [
    ...(xy ? [{ role: 'x', of: i, name: '', values: x ?? values.map((_, at) => at + 1) }] : []),
    { role: 'values', of: i, name: name ?? `Series ${i + 1}`, values }, ...(sizes ? [{ role: 'sizes', of: i, name: '', values: sizes }] : []),
  ]);
  const column = (role: string, of: number): string => letters(1 + columns.findIndex((one) => one.role === role && one.of === of)), range = (letter: string): string => `local-table.$${letter}$2:.$${letter}$${rows + 1}`;
  const listed = series.map((one, i) => {
    const { values, look = {}, graphic = {}, secondary, sizes, inner = '', looks } = one, points = one.points ?? (looks ? values.map((_, i) => `<chart:data-point${looks[i] ? ` chart:style-name="${style(looks[i], {})}"` : ''}/>`).join('') : ''), color = `#${COLORS[i % COLORS.length]}`, isLine = ['line', 'scatter', 'radar', 'stock'].includes(one.class ?? kind);
    const name = style({ ...(isLine && { 'chart:symbol-type': 'none' }), 'chart:link-data-style-to-source': 'true', ...look }, { ...(isLine ? { 'svg:stroke-width': '0.08cm', 'svg:stroke-color': color } : { 'draw:stroke': 'none' }), 'draw:fill-color': color, ...graphic });
    const domains = xy ? `${sizes ? `<chart:domain table:cell-range-address="${range(column('values', i))}"/>` : ''}<chart:domain table:cell-range-address="${range(column('x', i))}"/>` : '', valued = column(sizes ? 'sizes' : 'values', i);
    return `<chart:series chart:style-name="${name}" chart:values-cell-range-address="${range(valued)}" chart:label-cell-address="local-table.$${column('values', i)}$1" chart:class="chart:${one.class ?? (kind === 'ring' ? 'circle' : kind)}"${secondary ? ' chart:attached-axis="secondary-y"' : ''}>${domains}${inner}${points || `<chart:data-point chart:repeated="${values.length}"/>`}</chart:series>`;
  }).join('');
  const cell = (value: string | number | null | undefined): string => (typeof value === 'number' ? `<table:table-cell office:value-type="float" office:value="${value}"><text:p>${value}</text:p></table:table-cell>`
    : value === null || value === undefined ? '<table:table-cell office:value-type="float" office:value="NaN"><text:p>NaN</text:p></table:table-cell>' : `<table:table-cell office:value-type="string"><text:p>${escaped(value)}</text:p></table:table-cell>`);
  const row = (cells: readonly (string | number | null | undefined)[]): string => `<table:table-row>${cells.map(cell).join('')}</table:table-row>`;
  const names = Array.from({ length: rows }, (_, i) => categories?.[i] ?? String(i + 1)), round = kind === 'circle' || kind === 'ring';
  const areaStyle = style({ 'chart:symbol-type': 'automatic', 'chart:include-hidden-cells': 'false', 'chart:auto-position': 'true', 'chart:auto-size': 'true', 'chart:treat-empty-cells': 'leave-gap', 'chart:right-angled-axes': 'true', ...plot }, {});
  const grid = `<chart:grid chart:style-name="${style({}, gray)}" chart:class="major"/>`;
  const axes = axis('x', 'primary-x', { ...probe.x, ...(round && { 'chart:reverse-direction': 'false' }) }, titled('title', probe.xTitle, small), xy ? '' : `<chart:categories table:cell-range-address="${range('A')}"/>`)
    + axis('y', 'primary-y', { ...probe.y }, titled('title', probe.yTitle, small, 90), round ? '' : grid)
    + (series.some(({ secondary }) => secondary) || probe.y2 ? axis('y', 'secondary-y', { ...probe.y2 }, '') : '') + (probe.z ? axis('z', 'primary-z', probe.z, '') : '');
  const wall = `<chart:wall chart:style-name="${style({}, { 'draw:stroke': 'solid', ...gray, 'draw:fill': 'none' })}"/><chart:floor chart:style-name="${style({}, { ...gray, 'draw:fill-color': '#cccccc' })}"/>`;
  const body = `<chart:chart svg:width="${width}cm" svg:height="${height}cm" chart:class="chart:${kind}" chart:style-name="${style({}, { 'draw:stroke': 'none' })}">${titled('title', probe.title, large)}${titled('subtitle', probe.subtitle, less)}`
    + `${legend ? `<chart:legend${written({ 'chart:legend-position': 'end', 'style:legend-expansion': 'high', ...legend })} chart:style-name="${style({ 'chart:auto-position': 'true' }, { 'draw:stroke': 'none', ...gray, 'draw:fill': 'none' })}"/>` : ''}`
    + `<chart:plot-area chart:style-name="${areaStyle}"${probe.scene ?? ''}>${axes}${listed}${probe.area ?? ''}${wall}</chart:plot-area>`
    + `<table:table table:name="local-table"><table:table-header-columns><table:table-column/></table:table-header-columns><table:table-columns><table:table-column table:number-columns-repeated="${columns.length}"/></table:table-columns><table:table-header-rows>${row(['', ...columns.map(({ name }) => name)])}</table:table-header-rows><table:table-rows>${names.map((name, i) => row([name, ...columns.map(({ values }) => values[i])])).join('')}</table:table-rows></table:table></chart:chart>`;
  const spaces = ['office', 'style', 'text', 'table', 'chart', 'dr3d'].map((name) => ` xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join('');
  const content = `<?xml version="1.0" encoding="UTF-8"?><office:document-content${spaces} xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:chartooo="http://openoffice.org/2010/chart" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" office:version="1.3"><office:automatic-styles>${styles.join('')}</office:automatic-styles><office:body><office:chart>${body}</office:chart></office:body></office:document-content>`;
  return { part: kind, width: width * 72 / 2.54, height: height * 72 / 2.54, files: [{ name: 'content.xml', type: 'text/xml', data: new TextEncoder().encode(content) }] };
}

// ---- what LibreOffice draws ----

export interface DrawnText { readonly text: string; readonly x: number; readonly y: number; readonly width: number; readonly size: number; readonly angle: number } // where its baseline begins, in points
export interface DrawnPath { readonly fill?: string; readonly stroke?: string; readonly width: number; readonly points: readonly (readonly [number, number])[]; readonly box: readonly [left: number, top: number, right: number, bottom: number]; readonly path: string }
export interface DrawnPage { readonly texts: readonly DrawnText[]; readonly paths: readonly DrawnPath[] }

const POINTS = 72 / 2540, DIRECTORY = join(LAB, 'tmp/charts');

export function drawnPages(charts: readonly OdfChart[]): DrawnPage[] {
  mkdirSync(DIRECTORY, { recursive: true });
  const directory = mkdtempSync(join(DIRECTORY, 'lo-')), file = join(directory, 'charts.odp');
  try {
    writeFileSync(file, odfDeck(charts));
    execFileSync('timeout', ['600', 'soffice', '--headless', `-env:UserInstallation=file://${directory}/profile`, '--convert-to', 'svg', '--outdir', directory, file], { stdio: 'ignore' });
    return readPages(readFileSync(join(directory, 'charts.svg'), 'utf8'), charts.length);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const unescaped = (text: string): string => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&');
const valueOf = (tag: string, name: string): string | undefined => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

function readPages(svg: string, count: number): DrawnPage[] {
  const pages = Array.from({ length: count }, (): DrawnPage => ({ texts: [], paths: [] }));
  for (const part of svg.split(/(?=<g ooo:name="\d+" class="Page")/).slice(1)) {
    const page = Number(/ooo:name="(\d+)"/.exec(part)![1]) - 1, end = part.indexOf('class="Slide"'), body = end < 0 ? part : part.slice(0, end), texts: DrawnText[] = [], paths: DrawnPath[] = [];
    for (const [all, attributes = '', inner = ''] of body.matchAll(/<text([^>]*)>(.*?)<\/text>|<path [^>]*\/>/gs)) {
      if (all.startsWith('<path')) {
        const path = valueOf(all, 'd') ?? '', numbers = (path.match(/-?\d+(\.\d+)?/g) ?? []).map((value) => Number(value) * POINTS), points = Array.from({ length: numbers.length >> 1 }, (_, i) => [numbers[2 * i]!, numbers[2 * i + 1]!] as const);
        const fill = valueOf(all, 'fill'), stroke = valueOf(all, 'stroke'), xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
        paths.push({ ...(fill !== 'none' && { fill }), ...(stroke !== 'none' && { stroke }), width: Number(valueOf(all, 'stroke-width') ?? 0) * POINTS, points, path, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
        continue;
      }
      const angle = Number(/rotate\((-?[\d.]+)/.exec(attributes)?.[1] ?? 0);
      for (const [, position = '', rest = ''] of inner.matchAll(/<tspan class="TextPosition"([^>]*)>(.*?)(?=<tspan class="TextPosition"|$)/gs)) {
        const spans = [...rest.matchAll(/<tspan([^>]*font-size[^>]*)>([^<]*)</g)], text = unescaped(spans.map(([, , words]) => words).join(''));
        if (text) texts.push({ text, x: Number(valueOf(position, 'x')) * POINTS, y: Number(valueOf(position, 'y')) * POINTS, angle, size: parseFloat(valueOf(spans[0]![1]!, 'font-size') ?? '0') * POINTS, width: spans.reduce((sum, [, tag]) => sum + Number(valueOf(tag!, 'textLength') ?? 0), 0) * POINTS });
      }
    }
    if (page >= 0 && page < count) pages[page] = { texts, paths };
  }
  return pages;
}
