// Presentations with a chart on each page, at the top left, and LibreOffice's pictures of them. The charts of OpenDocument files
// are copied as they are, each with all that is in its directory, so that LibreOffice and we read the same bytes.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import { length } from '../../src/core/odf/values.ts';
import { readZip, writeZip, type ZipFile } from '../../src/core/package/zip.ts';
import { LAB } from '../corpus/source.ts';

export interface OdfChart {
  readonly part: string;                   // its directory
  readonly width: number;
  readonly height: number;
  readonly files: readonly { readonly name: string; readonly type: string; readonly data: Uint8Array }[];
}

const CHART = 'application/vnd.oasis.opendocument.chart', DIRECTORY = join(LAB, 'tmp/charts');
const attribute = (tag: string, name: string): string | undefined => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]?.replaceAll('&apos;', "'").replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const textOf = (data: Uint8Array | undefined): string => new TextDecoder().decode(data);

export function odfChartsIn(file: string): OdfChart[] {
  const zip = readZip(readFileSync(file)), entries = [...textOf(zip.get('META-INF/manifest.xml')?.read()).matchAll(/<manifest:file-entry[^>]*>/g)]
    .map(([tag]) => ({ name: attribute(tag, 'manifest:full-path') ?? '', type: attribute(tag, 'manifest:media-type') ?? '' }));
  return entries.filter(({ name, type }) => type === CHART && name.endsWith('/') && name !== '/').flatMap(({ name: part }) => {
    const files = entries.filter(({ name }) => name.startsWith(part) && !name.endsWith('/')).flatMap(({ name, type }) => { const data = zip.get(name)?.read(); return data ? [{ name: name.slice(part.length), type, data }] : []; });
    const [root] = /<chart:chart\s[^>]*>/.exec(textOf(files.find(({ name }) => name === 'content.xml')?.data)) ?? [];
    return root ? [{ part, files, width: length(attribute(root, 'svg:width')) || 360, height: length(attribute(root, 'svg:height')) || 216 }] : [];
  });
}

const NAMES = ['office', 'style', 'draw', 'presentation'].map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name === 'draw' ? 'drawing' : name}:1.0"`).join(' ')
  + ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3"';

export function odfDeck(charts: readonly OdfChart[]): Uint8Array {
  const width = Math.max(...charts.map((one) => one.width), 72), height = Math.max(...charts.map((one) => one.height), 72), bytes = new TextEncoder(), MIME = 'application/vnd.oasis.opendocument.presentation';
  const pages = charts.map((one, i) => `<draw:page draw:name="${i + 1}" draw:master-page-name="M"><draw:frame svg:x="0pt" svg:y="0pt" svg:width="${one.width}pt" svg:height="${one.height}pt"><draw:object xlink:href="./Object ${i + 1}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></draw:page>`);
  const texts = {
    'content.xml': `<office:document-content ${NAMES}><office:body><office:presentation>${pages.join('')}</office:presentation></office:body></office:document-content>`,
    'styles.xml': `<office:document-styles ${NAMES}><office:automatic-styles><style:page-layout style:name="P"><style:page-layout-properties fo:margin="0pt" fo:page-width="${width}pt" fo:page-height="${height}pt"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="M" style:page-layout-name="P"/></office:master-styles></office:document-styles>`,
  };
  const own = [...Object.entries(texts).map(([name, text]) => ({ name, type: 'text/xml', data: bytes.encode(`<?xml version="1.0" encoding="UTF-8"?>${text}`) })),
    ...charts.flatMap(({ files }, i) => files.map(({ name, ...rest }) => ({ ...rest, name: `Object ${i + 1}/${name}` })))];
  const entry = (name: string, type: string): string => `<manifest:file-entry manifest:full-path="${name.replaceAll('&', '&amp;')}" manifest:media-type="${type}"/>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">${entry('/', MIME)}${charts.map((_, i) => entry(`Object ${i + 1}/`, CHART)).join('')}${own.map(({ name, type }) => entry(name, type)).join('')}</manifest:manifest>`;
  return writeZip([{ name: 'mimetype', data: bytes.encode(MIME), store: true }, ...own, { name: 'META-INF/manifest.xml', data: bytes.encode(manifest) }] satisfies ZipFile[]);
}

type Picture = Awaited<ReturnType<typeof loadImage>>;

// LibreOffice's picture of each page, all without one if it cannot open the file.
export async function drawnDeck(data: Uint8Array, extension: 'pptx' | 'odp', pages: number, scale: number): Promise<(Picture | undefined)[]> {
  mkdirSync(DIRECTORY, { recursive: true });
  const directory = mkdtempSync(join(DIRECTORY, 'lo-')), file = join(directory, `charts.${extension}`);
  try {
    writeFileSync(file, data);
    execFileSync('timeout', ['300', 'soffice', '--headless', `-env:UserInstallation=file://${directory}/profile`, '--convert-to', 'pdf', '--outdir', directory, file], { stdio: 'ignore' });
    execFileSync('pdftoppm', ['-png', '-r', String(72 * scale), join(directory, 'charts.pdf'), join(directory, 'page')]);
    const digits = String(pages).length;
    return await Promise.all(Array.from({ length: pages }, (_, i) => loadImage(readFileSync(join(directory, `page-${String(i + 1).padStart(digits, '0')}.png`))).catch(() => undefined)));
  } catch {
    return Array.from({ length: pages }, () => undefined);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
