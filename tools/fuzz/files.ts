// Small files made by hand, with as little in them as readers need: for `bombs.ts` and for tests of files that mean harm.
import { deflateSync } from 'node:zlib';
import { readCfb, writeCfb } from '../../src/core/package/cfb.ts';
import { crc32 } from '../../src/core/package/checksum.ts';
import { writeZip, type ZipFile } from '../../src/core/package/zip.ts';

export const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
export const times = (count: number, make: (i: number) => string): string => Array.from({ length: count }, (_, i) => make(i)).join('');
export const nested = (depth: number, open: string, inside: string, close: string): string => open.repeat(depth) + inside + close.repeat(depth);

// ---- packages ----

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const OOXML = 'application/vnd.openxmlformats-officedocument';
export const NAMESPACES = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
  + 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" '
  + 'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" '
  + 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';

export interface Part { readonly name: string; readonly type?: string; readonly data: string | Uint8Array; readonly of?: string; readonly rel?: string; readonly id?: string }

// The first part is the main one. `of` is the part that has the relationship `rel` to it.
export function ooxml(...parts: Part[]): Uint8Array {
  const rels = new Map<string, string[]>(), relate = (from: string, id: string, type: string, to: string): void => { rels.set(from, [...rels.get(from) ?? [], `<Relationship Id="${id}" Type="${REL}/${type}" Target="/${to}"/>`]); };
  parts.forEach(({ name, of, rel, id }, i) => relate(i ? of ?? parts[0]!.name : '', id ?? `r${i}`, i ? rel ?? 'image' : 'officeDocument', name));
  const relsName = (part: string): string => (part ? part.replace(/([^/]+)$/, '_rels/$1.rels') : '_rels/.rels');
  return writeZip([
    { name: '[Content_Types].xml', data: bytes(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/>`
      + `${parts.flatMap(({ name, type }) => (type ? [`<Override PartName="/${name}" ContentType="${type}"/>`] : [])).join('')}</Types>`) },
    ...[...rels].map(([from, list]) => ({ name: relsName(from), data: bytes(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join('')}</Relationships>`) })),
    ...parts.map(({ name, data }) => ({ name, data: typeof data === 'string' ? bytes(data) : data })),
  ]);
}

export const docx = (body: string, ...more: Part[]): Uint8Array =>
  ooxml({ name: 'word/document.xml', type: `${OOXML}.wordprocessingml.document.main+xml`, data: `<w:document ${NAMESPACES}><w:body>${body}</w:body></w:document>` }, ...more);
export const styles = (content: string): Part => ({ name: 'word/styles.xml', type: `${OOXML}.wordprocessingml.styles+xml`, rel: 'styles', data: `<w:styles ${NAMESPACES}>${content}</w:styles>` });
export const p = (text = 'x', props = ''): string => `<w:p>${props && `<w:pPr>${props}</w:pPr>`}<w:r><w:t>${text}</w:t></w:r></w:p>`;
export const field = (code: string, result = ''): string => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${code}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${result}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
export const drawing = (content: string): string => `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="1000000" cy="1000000"/><wp:docPr id="1" name="x"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup">${content}</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
export const BOX = '<a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="1000000"/><a:chOff x="0" y="0"/><a:chExt cx="1000000" cy="1000000"/></a:xfrm>';
export const GRID = (columns: number): string => `<w:tblGrid>${times(columns, () => '<w:gridCol w:w="100"/>')}</w:tblGrid>`;
export const table = (rows: number, columns: number, cell = '<w:tc><w:p/></w:tc>'): string => `<w:tbl><w:tblPr/>${GRID(columns)}${times(rows, () => `<w:tr>${cell.repeat(columns)}</w:tr>`)}</w:tbl>${p()}`;

const X = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
export const xlsx = (sheet: string, { names = '', sheets = 1, ...more }: { names?: string; styles?: string; sheets?: number } = {}): Uint8Array => ooxml(
  { name: 'xl/workbook.xml', type: `${OOXML}.spreadsheetml.sheet.main+xml`, data: `<workbook ${X}><sheets>${times(sheets, (i) => `<sheet name="A${i || ''}" sheetId="${i + 1}" r:id="r1"/>`)}</sheets>${names && `<definedNames>${names}</definedNames>`}</workbook>` },
  { name: 'xl/worksheets/sheet1.xml', type: `${OOXML}.spreadsheetml.worksheet+xml`, rel: 'worksheet', data: `<worksheet ${X}>${sheet}</worksheet>` },
  ...(more.styles ? [{ name: 'xl/styles.xml', type: `${OOXML}.spreadsheetml.styles+xml`, rel: 'styles', data: `<styleSheet ${X}>${more.styles}</styleSheet>` }] : []),
);
export const rows = (count: number, row: (i: number) => string): string => `<sheetData>${times(count, (i) => `<row r="${i + 1}">${row(i + 1)}</row>`)}</sheetData>`;
export const formula = (text: string): Uint8Array => xlsx(rows(1, () => `<c r="A1"><f>${text}</f></c>`));

const SHEET = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>`;
export const pptx = (tree: string, ...more: Part[]): Uint8Array => presentation(1, tree, ...more);
// All slides are the same part.
export function presentation(slides: number, tree: string, ...more: Part[]): Uint8Array {
  const type = (name: string): string => `${OOXML}.presentationml.${name}+xml`, name = (what: string): string => `ppt/${what}s/${what}1.xml`;
  return ooxml(
    { name: 'ppt/presentation.xml', type: type('presentation.main'), data: `<p:presentation ${NAMESPACES}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="r1"/></p:sldMasterIdLst><p:sldIdLst>${times(slides, (i) => `<p:sldId id="${256 + i}" r:id="r3"/>`)}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>` },
    { name: name('slideMaster'), type: type('slideMaster'), rel: 'slideMaster', data: `<p:sldMaster ${NAMESPACES}><p:cSld><p:spTree>${SHEET}</p:spTree></p:cSld><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="r2"/></p:sldLayoutIdLst></p:sldMaster>` },
    { name: name('slideLayout'), type: type('slideLayout'), rel: 'slideLayout', of: name('slideMaster'), data: `<p:sldLayout ${NAMESPACES}><p:cSld><p:spTree>${SHEET}</p:spTree></p:cSld></p:sldLayout>` },
    { name: name('slide'), type: type('slide'), rel: 'slide', data: `<p:sld ${NAMESPACES}><p:cSld><p:spTree>${SHEET}${tree}</p:spTree></p:cSld></p:sld>` },
    ...more.map((part) => ({ of: name('slide'), ...part })),
  );
}
export const shape = (geometry: string, look = '', text = ''): string => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="5000000" cy="5000000"/></a:xfrm>${geometry}${look}</p:spPr>${text && `<p:txBody>${text}</p:txBody>`}</p:sp>`;
export const RECT = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>', INK = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';

const ODF = ['office', 'table', 'text', 'style', 'drawing'].map((name) => `xmlns:${name === 'drawing' ? 'draw' : name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ');
export const odf = (kind: 'text' | 'spreadsheet' | 'presentation', body: string, look = '', more: readonly ZipFile[] = []): Uint8Array => writeZip([
  { name: 'mimetype', data: bytes(`application/vnd.oasis.opendocument.${kind}`), store: true },
  { name: 'content.xml', data: bytes(`<office:document-content ${ODF} office:version="1.3"><office:automatic-styles>${look}</office:automatic-styles><office:body><office:${kind}>${body}</office:${kind}></office:body></office:document-content>`) },
  { name: 'META-INF/manifest.xml', data: bytes(`<m:manifest xmlns:m="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><m:file-entry m:full-path="/" m:media-type="application/vnd.oasis.opendocument.${kind}"/><m:file-entry m:full-path="content.xml" m:media-type="text/xml"/>${more.map(({ name }) => `<m:file-entry m:full-path="${name}"/>`).join('')}</m:manifest>`) },
  ...more,
]);

// ---- containers that say more than they hold ----

// An archive of which every entry after the first four is where the last of them is.
export function overlapping(archive: Uint8Array): Uint8Array {
  const out = archive.slice(), view = new DataView(out.buffer), heads: number[] = [];
  for (let at = 0; at + 46 <= out.length; at++) if (view.getUint32(at, true) === 0x02014b50) heads.push(at);
  const last = heads.at(-1)!;
  for (const head of heads.slice(4)) {
    out.copyWithin(head + 16, last + 16, last + 28);
    out.copyWithin(head + 42, last + 42, last + 46);
  }
  return out;
}

// An archive whose directory says that all of its entries have this size.
export function saying(archive: Uint8Array, size: number): Uint8Array {
  const out = archive.slice(), view = new DataView(out.buffer);
  for (let at = 0; at + 46 <= out.length; at++) if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, size, true);
  return out;
}

// A document of Office 97 to which so many streams of a megabyte are added, all in the same place.
export function sharing(file: Uint8Array, count: number, storage: string): Uint8Array {
  const root = readCfb(file), zeros = new Uint8Array(1e6), empty = new Uint8Array(5000);
  const objects = Array.from({ length: count }, (_, i) => [`_${1e9 + i}`, { entries: [['CONTENTS', i ? empty : zeros]] }] as const);
  const out = writeCfb({ ...root, entries: [...root.entries, ...(storage ? [[storage, { entries: objects }] as const] : objects)] }), view = new DataView(out.buffer);
  const name = Buffer.from('CONTENTS', 'utf16le'), found: number[] = [];
  for (let at = 512; at < out.length; at += 128) if (Buffer.from(out.buffer, at, 16).equals(name)) found.push(at);
  const first = found.find((at) => view.getUint32(at + 120, true) === zeros.length)!;
  for (const at of found) out.copyWithin(at + 116, first + 116, first + 124);
  return out;
}

// ---- pictures of 60,000 × 60,000 ----

const SIDE = 60_000;
const big = (...values: readonly (readonly [size: 1 | 2 | 4, value: number])[]): Uint8Array => Uint8Array.from(values.flatMap(([size, value]) => Array.from({ length: size }, (_, i) => (value >>> (8 * (size - 1 - i))) & 255)));
const little = (...values: readonly (readonly [size: 1 | 2 | 4, value: number])[]): Uint8Array => Uint8Array.from(values.flatMap(([size, value]) => Array.from({ length: size }, (_, i) => (value >>> (8 * i)) & 255)));
export const joined = (...parts: readonly Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts));

const chunk = (type: string, data: Uint8Array): Uint8Array => { const body = joined(bytes(type), data); return joined(big([4, data.length]), body, big([4, crc32(body)])); };
export const png = (width: number, height: number, depth: number): Uint8Array => joined(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', big([4, width], [4, height], [1, depth], [1, 0], [1, 0], [1, 0], [1, 0])), chunk('IDAT', new Uint8Array(deflateSync(new Uint8Array(100_000)))), chunk('IEND', new Uint8Array()));
export const PICTURES: Readonly<Record<string, Uint8Array>> = {
  png: png(SIDE, SIDE, 1),
  jpeg: joined(Uint8Array.of(0xff, 0xd8, 0xff, 0xc0), big([2, 11], [1, 8], [2, SIDE], [2, SIDE], [1, 1], [1, 1], [1, 0x11], [1, 0]), Uint8Array.of(0xff, 0xda), big([2, 8], [1, 1], [1, 1], [1, 0], [1, 0], [1, 63], [1, 0]), new Uint8Array(100), Uint8Array.of(0xff, 0xd9)),
  gif: joined(bytes('GIF89a'), little([2, SIDE], [2, SIDE], [1, 0x80], [1, 0], [1, 0]), new Uint8Array(6), Uint8Array.of(0x2c), little([2, 0], [2, 0], [2, SIDE], [2, SIDE], [1, 0]), Uint8Array.of(2, 2, 0x44, 1, 0, 0x3b)),
  bmp: joined(bytes('BM'), little([4, 200], [4, 0], [4, 62], [4, 40], [4, SIDE], [4, SIDE], [2, 1], [2, 1], [4, 0], [4, 0], [4, 0], [4, 0], [4, 0], [4, 0], [4, 0], [4, 0xffffff]), new Uint8Array(138)),
  tiff: joined(bytes('II'), little([2, 42], [4, 8], [2, 8], ...[[256, SIDE], [257, SIDE], [258, 1], [259, 32773], [262, 1], [273, 8], [278, SIDE], [279, 100]].flatMap(([tag = 0, value = 0]) => [[2, tag], [2, 4], [4, 1], [4, value]] as const), [4, 0])),
  svg: bytes(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${SIDE}" height="${SIDE}"><defs><g id="a0"><rect width="9" height="9"/></g>${times(30, (i) => `<g id="a${i + 1}"><use xlink:href="#a${i}"/><use xlink:href="#a${i}"/></g>`)}</defs><use xlink:href="#a30"/></svg>`),
};
export const picture = (id: string): string => drawing(`<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name=""/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr>${BOX}${RECT}</pic:spPr></pic:pic>`);

// A slide with a chart.
export const chart = (data: string, times = 1): Uint8Array => pptx(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="c"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="5000000" cy="5000000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="c1"/></a:graphicData></a:graphic></p:graphicFrame>`.repeat(times), { name: 'ppt/charts/chart1.xml', type: `${OOXML}.drawingml.chart+xml`, rel: 'chart', id: 'c1', data });
