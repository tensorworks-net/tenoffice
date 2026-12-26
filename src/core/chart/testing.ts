// What the tests of charts share.
import { toBase64 } from '../base64.ts';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import { MediaReader, MediaWriter } from '../drawing/ooxml/context.ts';
import type { Media } from '../document/document.ts';
import { Package } from '../package/opc.ts';
import { namespaces } from '../package/namespaces.ts';
import type { Item, Scene, TextItem } from '../paint/scene.ts';
import * as charts from './chartml/part.ts';
import type { Chart, ChartData, DataValue, Series } from './model.ts';
import type { ChartEnvironment } from './paint/environment.ts';
import { layoutChart, type ChartLayout } from './paint/paint.ts';
import * as maps from './paint/regions.ts';

const PART = '/xl/charts/chart1.xml';
const declared = ['a', 'c', 'c14', 'c15', 'c16', 'c16r2', 'cx', 'cdr', 'cs', 'r', 'mc'].map((prefix) => `xmlns:${prefix}="${namespaces[prefix]}"`).join(' ');

// A package with one chart. `more` puts in what belongs to it.
export function packed(xml: string, more?: (pack: Package, part: string) => void): Package {
  const pack = new Package();
  pack.set(PART, xml.startsWith('<cx:') ? 'application/vnd.ms-office.chartex+xml' : 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml', xml.replace(/^<([\w:]+)/, `<$1 ${declared}`));
  more?.(pack, PART);
  return pack;
}

export interface Opened {
  readonly chart: Chart;
  readonly media: Readonly<Record<string, Media>>;
}

export function open(pack: Package, part = PART): Opened {
  const media = new MediaReader(pack), chart = charts.readChart(part, { package: pack, source: '/', media, charts });
  if (!chart) throw new Error('not a chart');
  return { chart, media: media.media };
}

export const chartOf = (inner: string, rest = ''): Chart => open(packed(`<c:chartSpace><c:chart>${inner}</c:chart>${rest}</c:chartSpace>`)).chart;

// The chart written, and read again.
export function written({ chart, media }: Opened): Opened & { readonly pack: Package; readonly xml: string } {
  const pack = new Package();
  charts.writeChart(chart, '/xl/charts', { package: pack, source: '/main.xml', media: new MediaWriter(pack, media, '/xl'), charts });
  const again = Package.read(pack.write()), part = again.names.find((name) => /charts\/chart(Ex)?1\.xml$/.test(name))!;
  return { ...open(again, part), pack: again, xml: new TextDecoder().decode(again.data(part)) };
}

// The outline of a region as files have it (geography.ts), from longitudes and latitudes.
export function polygon(...points: readonly (readonly [longitude: number, latitude: number])[]): string {
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-', positive = (step: number): number => (step < 0 ? -2 * step - 1 : 2 * step);
  const steps = points.map((point, i) => point.map((degrees, axis) => positive(Math.round(degrees * 1e5) - Math.round((points[i - 1]?.[axis] ?? 0) * 1e5))) as [number, number]);
  const letters = steps.map(([x, y]) => {
    let number = ((x + y) * (x + y + 1)) / 2 + y, said = '';
    for (; number >= 32; number = Math.floor(number / 32)) said += LETTERS[(number % 32) + 32];
    return said + LETTERS[number];
  });
  return `<cx:geoPolygon numPoints="${points.length}" pcaRings="1,${letters.join('')}"/>`;
}

// ---- painting ----

export const environment: ChartEnvironment = { fonts: fixedFonts(), maps };
export const data = (...values: DataValue[]): ChartData => ({ values });
export const series = (index: number, name: string, categories: ChartData | undefined, values: ChartData, more: Partial<Series> = {}): Series =>
  ({ plot: '1', index, name: data(name), ...(categories && { categories }), values, ...more });

export const painted = (chart: Chart, width = 400, height = 300): ChartLayout => layoutChart(chart, width, height, environment);

export function* everyItem(scene: Scene): Generator<Item> {
  for (const item of scene) {
    yield item;
    if (item.type === 'group') yield* everyItem(item.items);
  }
}
export const textsIn = (layout: ChartLayout): string[] => [...everyItem(layout.scene)].filter((item): item is TextItem => item.type === 'text').map(({ text }) => text);

// Deflated data in one stored block that is not marked as the last, as Excel leaves that of maps.
export const stored = (text: string): string => {
  const bytes = new TextEncoder().encode(text), { length } = bytes;
  return toBase64(Uint8Array.of(0, length & 255, length >> 8, ~length & 255, (~length >> 8) & 255, ...bytes));
};
