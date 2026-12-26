// What the model has no place for: it is still in the file after it was saved, or whoever opens or saves it is told.
import { expect, test } from 'vitest';
import type { ObjectFrame, Picture } from '../../core/drawing/model.ts';
import { readZip, writeZip } from '../../core/package/zip.ts';
import { paragraph, plainText } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { InlineDrawing, WordDocument } from '../model.ts';
import { fodt, odt } from './index.ts';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const partsOf = (data: Uint8Array): { name: string; data: Uint8Array }[] => [...readZip(data)].map(([name, entry]) => ({ name, data: entry.read() }));
const withParts = (data: Uint8Array, parts: Readonly<Record<string, string>>): Uint8Array =>
  writeZip([...partsOf(data).filter(({ name }) => !(name in parts)), ...Object.entries(parts).map(([name, content]) => ({ name, data: encode(content) }))]);

const NAMESPACES = Object.entries({ office: 'office', table: 'table', text: 'text', style: 'style', draw: 'drawing', form: 'form', script: 'script', svg: 'svg-compatible', chart: 'chart', manifest: 'manifest' })
  .map(([prefix, name]) => `xmlns:${prefix}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ') + ' xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0"';
const content = (body: string): string => `<office:document-content ${NAMESPACES}><office:body>${body}</office:body></office:document-content>`;
const drawingIn = ({ body }: WordDocument): InlineDrawing['drawing'] => body.blocks.flatMap((block) => ('content' in block ? (block as ReturnType<typeof paragraph>).content : [])).flatMap(({ embed }) => (embed?.type === 'drawing' ? [(embed as InlineDrawing).drawing] : []))[0]!;

test('metadata in RDF is kept if it says something; signatures are left out, and that is said', async () => {
  const about = (more: string): string => `<rdf:RDF xmlns:rdf="r"><rdf:Description rdf:about="content.xml"><rdf:type rdf:resource="http://docs.oasis-open.org/ns/office/1.2/meta/odf#ContentFile"/></rdf:Description>${more}</rdf:RDF>`;
  const saved = async (parts: Readonly<Record<string, string>>): Promise<readonly [names: string[], warnings: string[]]> => {
    const said: string[] = [], document = await odt.read!(withParts(await odt.write!(createDocument([paragraph('a')])), parts));
    const names = [...readZip(await odt.write!(document, { onWarning: ({ message }) => { said.push(message); } })).keys()];
    return [Object.keys(parts).filter((name) => names.includes(name)), said];
  };
  expect(await saved({ 'manifest.rdf': about(''), 'Thumbnails/thumbnail.png': 'x' })).toEqual([[], []]);
  expect(await saved({ 'manifest.rdf': about('<rdf:Description rdf:about="mine.rdf"/>'), 'mine.rdf': '<a/>' })).toEqual([['manifest.rdf', 'mine.rdf'], []]);
  expect(await saved({ 'mine.rdf': '<a about="content.xml#p1"/>', 'META-INF/documentsignatures.xml': '<a/>' })).toEqual([['mine.rdf'], [expect.stringContaining('signatures'), expect.stringContaining('RDF')]]);
});

test('a document in a document keeps those that are in it', async () => {
  const object = (name: string): string => `<draw:frame svg:width="90pt" svg:height="60pt"><draw:object xlink:href="./${name}"/></draw:frame>`, type = 'application/vnd.oasis.opendocument.';
  const chart = content('<office:chart><chart:chart chart:class="chart:bar"><chart:plot-area/></chart:chart></office:chart>');
  const file = withParts(await odt.write!(createDocument([paragraph('a')])), {
    'content.xml': content(`<office:text><text:p>${object('Object 1')}</text:p></office:text>`),
    'Object 1/content.xml': content(`<office:spreadsheet><table:table><table:shapes>${object('Object 1')}</table:shapes></table:table></office:spreadsheet>`), 'Object 1/Object 1/content.xml': chart,
    'META-INF/manifest.xml': `<manifest:manifest ${NAMESPACES}>${[['/', 'text'], ['Object 1/', 'spreadsheet'], ['Object 1/Object 1/', 'chart']].map(([path, kind]) => `<manifest:file-entry manifest:full-path="${path}" manifest:media-type="${type}${kind}"/>`).join('')}</manifest:manifest>`,
  });
  const saved = await odt.write!(await odt.read!(file)), text = (name: string): string => new TextDecoder().decode(readZip(saved).get(name)?.read());
  expect(text('Object 1/Object 1/content.xml')).toBe(chart);
  expect(text('META-INF/manifest.xml')).toMatch(/full-path="Object 1\/Object 1\/" manifest:media-type="[^"]*chart"/);
  const inner = (await odt.read!(saved)).media[(drawingIn(await odt.read!(saved)) as ObjectFrame).data!]!;
  expect(partsOf(inner.data).map(({ name }) => name)).toContain('Object 1/content.xml');
});

const flat = (body: string, more = ''): Uint8Array => encode(`<office:document office:mimetype="application/vnd.oasis.opendocument.text" ${NAMESPACES}>${more}<office:body><office:text>${body}</office:text></office:body></office:document>`);
const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==';

test('macros, links on parts of a picture and what one was made from are still there', async () => {
  const inside = '<office:event-listeners><script:event-listener script:event-name="dom:click" xlink:href="vnd.sun.star.script:a.b.c"/></office:event-listeners><draw:image-map><draw:area-circle xlink:href="http://x.example/"/></draw:image-map>';
  const written = new TextDecoder().decode(await fodt.write!(await fodt.read!(flat(`<text:p><draw:frame svg:width="9pt" svg:height="9pt"><draw:image><office:binary-data>${PICTURE}</office:binary-data></draw:image>${inside}<loext:qrcode office:string-value="q"/></draw:frame></text:p>`))));
  expect(written.replaceAll(/ xmlns:\w+="[^"]*"/g, '')).toMatch(/<\/draw:image><office:event-listeners><script:event-listener [^>]*a\.b\.c"[^>]*\/><\/office:event-listeners><draw:image-map><draw:area-circle [^>]*\/><\/draw:image-map><loext:qrcode office:string-value="q"\/><\/draw:frame>/);
});

test('the picture of a button is shown and stays in the file', async () => {
  const file = withParts(await odt.write!(createDocument([paragraph('a')])), {
    'content.xml': content('<office:text><office:forms><form:form><form:button form:id="c" form:image-data="Pictures/b.png"/></form:form></office:forms><text:p><draw:control draw:control="c" svg:width="60pt" svg:height="20pt"/></text:p></office:text>'), 'Pictures/b.png': atob(PICTURE),
  });
  const document = await odt.read!(file), saved = readZip(await odt.write!(document));
  expect((drawingIn(document) as ObjectFrame).instead).toMatchObject({ fill: { type: 'image' } });
  expect([saved.has('Pictures/b.png'), new TextDecoder().decode(saved.get('content.xml')!.read())]).toEqual([true, expect.stringContaining('form:image-data="Pictures/b.png"')]);
});

test('of a picture in two forms the one that can be drawn is shown, and both stay', async () => {
  const names = ['Pictures/a.pdf', 'Pictures/b.png'], images = names.map((name) => `<draw:image xlink:href="${name}"/>`).join('');
  const file = withParts(await odt.write!(createDocument([paragraph('a')])), {
    'content.xml': content(`<office:text><text:p><draw:frame svg:width="9pt" svg:height="9pt">${images}</draw:frame></text:p></office:text>`), 'Pictures/a.pdf': '%PDF-1.4', 'Pictures/b.png': '\u0089PNG',
    'META-INF/manifest.xml': `<manifest:manifest ${NAMESPACES}><manifest:file-entry manifest:full-path="Pictures/a.pdf" manifest:media-type="application/pdf"/><manifest:file-entry manifest:full-path="Pictures/b.png" manifest:media-type="image/png"/></manifest:manifest>`,
  });
  const document = await odt.read!(file), saved = readZip(await odt.write!(document)), written = new TextDecoder().decode(saved.get('content.xml')!.read());
  expect(document.media[(drawingIn(document) as Picture).image.media!]).toMatchObject({ type: 'image/png' });
  expect([...written.matchAll(/<draw:image xlink:href="([^"]*)"/g)].map(([, name]) => name)).toEqual(names);
  expect(names.every((name) => saved.has(name))).toBe(true);
});

test('whoever opens a file is told, once, what is left out', async () => {
  const said: string[] = [], pages = ['Standard', 'Mine'].map((name) => `<style:master-page style:name="${name}" style:page-layout-name="p"><style:header><text:p>of ${name}</text:p></style:header></style:master-page>`).join('');
  const document = await fodt.read!(flat('<text:p><text:meta>a</text:meta><text:meta>b</text:meta></text:p>', `<office:master-styles>${pages}</office:master-styles>`), { onWarning: ({ message }) => { said.push(message); } });
  expect(plainText(document.body)).toBe('ab');
  expect(said).toEqual([expect.stringContaining('metadata'), 'Page styles that no page has are left out: Mine']);
});
