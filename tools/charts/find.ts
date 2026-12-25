// The charts of a file with the size they are shown at and the theme they are drawn with, for trying out painting
// without the applications around it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readChart } from '../../src/core/chart/chartml/part.ts';
import type { Chart } from '../../src/core/chart/model.ts';
import type { Media } from '../../src/core/document/document.ts';
import { MediaReader } from '../../src/core/drawing/ooxml/context.ts';
import { readTheme } from '../../src/core/drawing/ooxml/theme.ts';
import type { Theme } from '../../src/core/drawing/theme.ts';
import { Package } from '../../src/core/package/opc.ts';
import { readZip } from '../../src/core/package/zip.ts';
import { attribute, child, elements, textContent, type XmlElement } from '../../src/core/package/xml.ts';
import { emu } from '../../src/core/units.ts';
import { LAB } from '../corpus/source.ts';

export interface FoundChart {
  readonly part: string;
  readonly chart: Chart;
  readonly width: number;
  readonly height: number;
  readonly theme: Theme | undefined;
  readonly themePart: string | undefined;
  readonly media: Readonly<Record<string, Media>>;
  readonly source: Package;
  readonly transparent: boolean;           // slides and Word documents
  readonly saved?: Uint8Array;             // the picture Office keeps beside a chart that older versions cannot draw
}

const CHART = /drawingml\.chart\+xml|chartex\+xml/;

export function chartsIn(file: string): FoundChart[] {
  const source = Package.read(readFileSync(file)), media = new MediaReader(source);
  const sizes = new Map<string, readonly [number, number]>(), pictures = new Map<string, string>();
  for (const name of source.names) {
    const type = source.type(name);
    if (!/drawing\+xml|slide\+xml|document\.main\+xml|slideLayout\+xml|slideMaster\+xml|header\+xml|footer\+xml/.test(type)) continue;
    const root = source.xml(name);
    if (!root) continue;
    for (const [part, size] of framesIn(root, name, source)) if (!sizes.has(part)) sizes.set(part, size);
    for (const either of descendants(root, 'mc:AlternateContent')) {
      const target = (within: string, of: string, id: string): string | undefined => {
        const [found] = [...elements(either, within)].flatMap((branch) => [...descendants(branch, of)]);
        return source.relationship(name, found && attribute(found, id))?.target;
      };
      const chart = target('mc:Choice', 'cx:chart', 'r:id'), picture = target('mc:Fallback', 'a:blip', 'r:embed');
      if (chart && picture) pictures.set(chart.toLowerCase(), picture);
    }
  }
  const themes = source.names.filter((name) => /officedocument\.theme\+xml/.test(source.type(name))), themePart = themes.toSorted((a, b) => a.length - b.length || (a < b ? -1 : 1))[0];
  const themeXml = themePart === undefined ? undefined : source.xml(themePart);
  const theme = themeXml && readTheme(themeXml, { package: source, source: themePart!, media });
  return source.names.filter((name) => CHART.test(source.type(name))).flatMap((part) => {
    const chart = readChart(part, { package: source, source: '/', media });
    if (!chart) return [];
    const [width, height] = sizes.get(part.toLowerCase()) ?? [360, 216], picture = pictures.get(part.toLowerCase()), saved = picture && source.data(picture);
    return [{ ...(saved && { saved }), part, chart, width: width || 360, height: height || 216, theme, themePart, media: media.media, source, transparent: !part.startsWith('/xl/') }];
  });
}

function* descendants(element: XmlElement, name: string): Generator<XmlElement> {
  for (const inner of elements(element)) {
    if (inner.name === name) yield inner;
    yield* descendants(inner, name);
  }
}

function* framesIn(element: XmlElement, part: string, source: Package, size: readonly [number, number] = [0, 0]): Generator<readonly [string, readonly [number, number]]> {
  for (const inner of elements(element)) {
    const own = /:(chart|chart2)$/.test(inner.name) && attribute(inner, 'r:id');
    if (own) {
      const target = source.relationship(part, own)?.target;
      if (target) yield [target.toLowerCase(), size];
    }
    yield* framesIn(inner, part, source, sizeOf(inner) ?? size);
  }
}

// In a sheet's drawing the size may only be given in columns and rows, which are taken for the usual ones.
function sizeOf(element: XmlElement): readonly [number, number] | undefined {
  const extent = child(element, 'wp:extent') ?? child(element, 'xdr:ext') ?? child(element, 'p:xfrm', 'a:ext');
  if (extent) return [emu(Number(attribute(extent, 'cx'))), emu(Number(attribute(extent, 'cy')))];
  const from = child(element, 'xdr:from'), to = child(element, 'xdr:to');
  if (!from || !to) return undefined;
  const at = (corner: XmlElement, name: string): number => Number(textContent(child(corner, `xdr:${name}`))) || 0;
  return [
    (at(to, 'col') - at(from, 'col')) * 48 + emu(at(to, 'colOff') - at(from, 'colOff')),
    (at(to, 'row') - at(from, 'row')) * 15 + emu(at(to, 'rowOff') - at(from, 'rowOff')),
  ];
}

// What tells without reading a file with an application whether it is worth it: names in a ZIP file, the beginnings of
// streams and the names of programs are not compressed.
const OBJECT = /\x09\x08\x10\0\0\x06\x20\0|M\0S\0G\0r\0a\0p\0h\0\.\0C|E\0x\0c\0e\0l\0\.\0C\0h\0a\0r\0t/;
export function mayHaveCharts(path: string): boolean {
  const file = readFileSync(join(LAB, 'corpus', path)), text = file.toString('latin1');
  if (text.startsWith('\xd0\xcf')) return OBJECT.test(text);
  if (!text.startsWith('PK')) return /office:chart|drawingml\/2006\/chart/.test(text);
  if (!text.includes('META-INF/manifest.xml')) return /\/chart(Ex)?\d+\.xml/.test(text);
  return Buffer.from(readZip(file).get('META-INF/manifest.xml')?.read() ?? []).includes('opendocument.chart');
}
