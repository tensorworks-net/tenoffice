// Small files that ask for much: by numbers they give, by going round in circles, by being deeper than any call goes.
// `./dev node tools/fuzz.ts bombs [--files <part of a name>]` sends each through the whole library.
import { deflateSync } from 'node:zlib';
import { crc32 } from '../../src/core/package/checksum.ts';
import { writeZip } from '../../src/core/package/zip.ts';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const times = (count: number, make: (i: number) => string): string => Array.from({ length: count }, (_, i) => make(i)).join('');
const nested = (depth: number, open: string, inside: string, close: string): string => open.repeat(depth) + inside + close.repeat(depth);

// ---- packages ----

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', OOXML = 'application/vnd.openxmlformats-officedocument';
const NAMESPACES = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
  + 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" '
  + 'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" '
  + 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';

interface Part { readonly name: string; readonly type?: string; readonly data: string | Uint8Array; readonly of?: string; readonly rel?: string; readonly id?: string }

// The first part is the main one. `of` is the part that has the relationship `rel` to it.
function ooxml(...parts: Part[]): Uint8Array {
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

export const docxOf = (body: string): Uint8Array => docx(body);
const docx = (body: string, ...more: Part[]): Uint8Array =>
  ooxml({ name: 'word/document.xml', type: `${OOXML}.wordprocessingml.document.main+xml`, data: `<w:document ${NAMESPACES}><w:body>${body}</w:body></w:document>` }, ...more);
const styles = (content: string): Part => ({ name: 'word/styles.xml', type: `${OOXML}.wordprocessingml.styles+xml`, rel: 'styles', data: `<w:styles ${NAMESPACES}>${content}</w:styles>` });
const p = (text = 'x', props = ''): string => `<w:p>${props && `<w:pPr>${props}</w:pPr>`}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const field = (code: string, result = ''): string => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${code}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${result}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const drawing = (content: string): string => `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="1000000" cy="1000000"/><wp:docPr id="1" name="x"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup">${content}</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
const BOX = '<a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="1000000"/><a:chOff x="0" y="0"/><a:chExt cx="1000000" cy="1000000"/></a:xfrm>';
const GRID = (columns: number): string => `<w:tblGrid>${times(columns, () => '<w:gridCol w:w="100"/>')}</w:tblGrid>`;
const table = (rows: number, columns: number, cell = '<w:tc><w:p/></w:tc>'): string => `<w:tbl><w:tblPr/>${GRID(columns)}${times(rows, () => `<w:tr>${cell.repeat(columns)}</w:tr>`)}</w:tbl>${p()}`;

const X = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const xlsx = (sheet: string, { names = '', ...more }: { names?: string; styles?: string } = {}): Uint8Array => ooxml(
  { name: 'xl/workbook.xml', type: `${OOXML}.spreadsheetml.sheet.main+xml`, data: `<workbook ${X}><sheets><sheet name="A" sheetId="1" r:id="r1"/></sheets>${names && `<definedNames>${names}</definedNames>`}</workbook>` },
  { name: 'xl/worksheets/sheet1.xml', type: `${OOXML}.spreadsheetml.worksheet+xml`, rel: 'worksheet', data: `<worksheet ${X}>${sheet}</worksheet>` },
  ...(more.styles ? [{ name: 'xl/styles.xml', type: `${OOXML}.spreadsheetml.styles+xml`, rel: 'styles', data: `<styleSheet ${X}>${more.styles}</styleSheet>` }] : []),
);
const rows = (count: number, row: (i: number) => string): string => `<sheetData>${times(count, (i) => `<row r="${i + 1}">${row(i + 1)}</row>`)}</sheetData>`;
const formula = (text: string): Uint8Array => xlsx(rows(1, () => `<c r="A1"><f>${text}</f></c>`));

const SHEET = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>`;
const pptx = (tree: string, ...more: Part[]): Uint8Array => {
  const type = (name: string): string => `${OOXML}.presentationml.${name}+xml`, name = (what: string): string => `ppt/${what}s/${what}1.xml`;
  return ooxml(
    { name: 'ppt/presentation.xml', type: type('presentation.main'), data: `<p:presentation ${NAMESPACES}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="r1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="r3"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>` },
    { name: name('slideMaster'), type: type('slideMaster'), rel: 'slideMaster', data: `<p:sldMaster ${NAMESPACES}><p:cSld><p:spTree>${SHEET}</p:spTree></p:cSld><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="r2"/></p:sldLayoutIdLst></p:sldMaster>` },
    { name: name('slideLayout'), type: type('slideLayout'), rel: 'slideLayout', of: name('slideMaster'), data: `<p:sldLayout ${NAMESPACES}><p:cSld><p:spTree>${SHEET}</p:spTree></p:cSld></p:sldLayout>` },
    { name: name('slide'), type: type('slide'), rel: 'slide', data: `<p:sld ${NAMESPACES}><p:cSld><p:spTree>${SHEET}${tree}</p:spTree></p:cSld></p:sld>` },
    ...more.map((part) => ({ of: name('slide'), ...part })),
  );
};
const shape = (geometry: string, look = '', text = ''): string => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="5000000" cy="5000000"/></a:xfrm>${geometry}${look}</p:spPr>${text && `<p:txBody>${text}</p:txBody>`}</p:sp>`;
const RECT = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>', INK = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';

const ODF = ['office', 'table', 'text', 'style', 'drawing'].map((name) => `xmlns:${name === 'drawing' ? 'draw' : name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ');
const odf = (kind: 'text' | 'spreadsheet' | 'presentation', body: string, look = ''): Uint8Array => writeZip([
  { name: 'mimetype', data: bytes(`application/vnd.oasis.opendocument.${kind}`), store: true },
  { name: 'content.xml', data: bytes(`<office:document-content ${ODF} office:version="1.3"><office:automatic-styles>${look}</office:automatic-styles><office:body><office:${kind}>${body}</office:${kind}></office:body></office:document-content>`) },
  { name: 'META-INF/manifest.xml', data: bytes(`<m:manifest xmlns:m="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><m:file-entry m:full-path="/" m:media-type="application/vnd.oasis.opendocument.${kind}"/><m:file-entry m:full-path="content.xml" m:media-type="text/xml"/></m:manifest>`) },
]);

// ---- pictures of 60,000 × 60,000 ----

const SIDE = 60_000;
const big = (...values: readonly (readonly [size: 1 | 2 | 4, value: number])[]): Uint8Array => Uint8Array.from(values.flatMap(([size, value]) => Array.from({ length: size }, (_, i) => (value >>> (8 * (size - 1 - i))) & 255)));
const little = (...values: readonly (readonly [size: 1 | 2 | 4, value: number])[]): Uint8Array => Uint8Array.from(values.flatMap(([size, value]) => Array.from({ length: size }, (_, i) => (value >>> (8 * i)) & 255)));
const joined = (...parts: readonly Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts));

const chunk = (type: string, data: Uint8Array): Uint8Array => { const body = joined(bytes(type), data); return joined(big([4, data.length]), body, big([4, crc32(body)])); };
const png = (width: number, height: number, depth: number): Uint8Array => joined(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', big([4, width], [4, height], [1, depth], [1, 0], [1, 0], [1, 0], [1, 0])), chunk('IDAT', new Uint8Array(deflateSync(new Uint8Array(100_000)))), chunk('IEND', new Uint8Array()));
export const PICTURES: Readonly<Record<string, Uint8Array>> = {
  png: png(SIDE, SIDE, 1),
  jpeg: joined(Uint8Array.of(0xff, 0xd8, 0xff, 0xc0), big([2, 11], [1, 8], [2, SIDE], [2, SIDE], [1, 1], [1, 1], [1, 0x11], [1, 0]), Uint8Array.of(0xff, 0xda), big([2, 8], [1, 1], [1, 1], [1, 0], [1, 0], [1, 63], [1, 0]), new Uint8Array(100), Uint8Array.of(0xff, 0xd9)),
  gif: joined(bytes('GIF89a'), little([2, SIDE], [2, SIDE], [1, 0x80], [1, 0], [1, 0]), new Uint8Array(6), Uint8Array.of(0x2c), little([2, 0], [2, 0], [2, SIDE], [2, SIDE], [1, 0]), Uint8Array.of(2, 2, 0x44, 1, 0, 0x3b)),
  bmp: joined(bytes('BM'), little([4, 200], [4, 0], [4, 62], [4, 40], [4, SIDE], [4, SIDE], [2, 1], [2, 1], [4, 0], [4, 0], [4, 0], [4, 0], [4, 0], [4, 0], [4, 0], [4, 0xffffff]), new Uint8Array(138)),
  tiff: joined(bytes('II'), little([2, 42], [4, 8], [2, 8], ...[[256, SIDE], [257, SIDE], [258, 1], [259, 32773], [262, 1], [273, 8], [278, SIDE], [279, 100]].flatMap(([tag = 0, value = 0]) => [[2, tag], [2, 4], [4, 1], [4, value]] as const), [4, 0])),
  svg: bytes(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${SIDE}" height="${SIDE}"><defs><g id="a0"><rect width="9" height="9"/></g>${times(30, (i) => `<g id="a${i + 1}"><use xlink:href="#a${i}"/><use xlink:href="#a${i}"/></g>`)}</defs><use xlink:href="#a30"/></svg>`),
};
const picture = (id: string): string => drawing(`<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name=""/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr>${BOX}${RECT}</pic:spPr></pic:pic>`);

// ---- all of them ----

const LONG = 10_000, DEEP = 900, ALL = 1_048_576;

export const BOMBS: Readonly<Record<string, readonly [format: string, make: () => Uint8Array]>> = {
  // Archives and XML
  'zip-one-part': ['docx', () => docx('<w:p/>'.repeat(3e7))],
  'zip-many-parts': ['docx', () => docx(p(), ...Array.from({ length: 300 }, (_, i): Part => ({ name: `word/media/${i}.png`, data: new Uint8Array(1e7) })))],
  'xml-entities': ['docx', () => ooxml({ name: 'word/document.xml', type: `${OOXML}.wordprocessingml.document.main+xml`, data: `<!DOCTYPE a [<!ENTITY a0 "ha">${times(40, (i) => `<!ENTITY a${i + 1} "&a${i};&a${i};">`)}]><w:document ${NAMESPACES}><w:body>${p('&a40;')}</w:body></w:document>` })],
  'xml-attributes': ['docx', () => docx(`<w:p ${times(300_000, (i) => `a${i}="1" `)}/>`)],
  'xml-namespaces': ['docx', () => docx(`<w:p ${times(20_000, (i) => `xmlns:n${i}="urn:${i}" `)}>${times(20_000, (i) => `<n:a xmlns:n="urn:x${i}"/>`)}</w:p>`)],
  'xml-text': ['docx', () => docx(p('x'.repeat(2e7)))],

  // Word
  'table-columns': ['docx', () => docx(table(3, LONG))],
  'table-rows': ['docx', () => docx(table(50_000, 2))],
  'table-span': ['docx', () => docx(table(2, 2, '<w:tc><w:tcPr><w:gridSpan w:val="2147483647"/></w:tcPr><w:p/></w:tc>'))],
  'tables-nested': ['docx', () => docx(nested(DEEP >> 2, `<w:tbl><w:tblPr/>${GRID(1)}<w:tr><w:tc>`, p(), `<w:p/></w:tc></w:tr></w:tbl>`) + p())],
  'style-itself': ['docx', () => docx(p('x', '<w:pStyle w:val="a"/>') + p('x', '<w:pStyle w:val="b"/>'), styles(['a:a', 'b:c', 'c:b'].map((pair) => { const [id, on] = pair.split(':'); return `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${id}"/><w:basedOn w:val="${on}"/><w:next w:val="${id}"/><w:link w:val="${on}"/></w:style>`; }).join('')))],
  'styles-chain': ['docx', () => docx(p('x', `<w:pStyle w:val="s${LONG - 1}"/>`), styles(times(LONG, (i) => `<w:style w:type="paragraph" w:styleId="s${i}"><w:name w:val="s${i}"/><w:basedOn w:val="s${i - 1}"/></w:style>`)))],
  'numbering-itself': ['docx', () => docx(p('x', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>') + p('x', '<w:pStyle w:val="n"/>'), styles('<w:style w:type="numbering" w:styleId="n"><w:name w:val="n"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>'),
    { name: 'word/numbering.xml', type: `${OOXML}.wordprocessingml.numbering+xml`, rel: 'numbering', data: `<w:numbering ${NAMESPACES}><w:abstractNum w:abstractNumId="0"><w:numStyleLink w:val="n"/></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>` })],
  'numbers-large': ['docx', () => docx(p('x', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>').repeat(3), { name: 'word/numbering.xml', type: `${OOXML}.wordprocessingml.numbering+xml`, rel: 'numbering', data: `<w:numbering ${NAMESPACES}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="2147483000"/><w:numFmt w:val="upperRoman"/><w:lvlText w:val="%1%1%1%1%1%1%1%1%1"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>` })],
  'fields-nested': ['docx', () => docx(`<w:p>${nested(LONG, '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>IF 1 = 1 "</w:instrText></w:r>', '<w:r><w:t>x</w:t></w:r>', '<w:r><w:instrText>"</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>')}</w:p>`)],
  'field-of-itself': ['docx', () => docx(`<w:p><w:bookmarkStart w:id="1" w:name="b"/><w:r><w:t>x</w:t></w:r>${field('REF b')}${field('=b+b')}${field('PAGEREF b')}<w:bookmarkEnd w:id="1"/></w:p>`)],
  'field-formula': ['docx', () => docx(`<w:p>${field(`=${nested(LONG, '(', '1', ')')}`)}${field(`=${'-'.repeat(LONG)}1`)}${field(`=${'9^'.repeat(300)}9`)}</w:p>`)],
  'note-in-itself': ['docx', () => docx('<w:p><w:r><w:footnoteReference w:id="2"/></w:r></w:p>', { name: 'word/footnotes.xml', type: `${OOXML}.wordprocessingml.footnotes+xml`, rel: 'footnotes', data: `<w:footnotes ${NAMESPACES}><w:footnote w:id="2"><w:p><w:r><w:footnoteReference w:id="2"/></w:r><w:r><w:t>x</w:t></w:r></w:p></w:footnote></w:footnotes>` })],
  'notes-long': ['docx', () => docx('<w:p><w:r><w:footnoteReference w:id="2"/></w:r></w:p>'.repeat(50), { name: 'word/footnotes.xml', type: `${OOXML}.wordprocessingml.footnotes+xml`, rel: 'footnotes', data: `<w:footnotes ${NAMESPACES}><w:footnote w:id="2">${p('note '.repeat(5000)).repeat(5)}</w:footnote></w:footnotes>` })],
  'page-of-nothing': ['docx', () => docx(p('word '.repeat(2000)) + '<w:sectPr><w:pgSz w:w="1" w:h="1"/><w:pgMar w:top="99999" w:bottom="99999" w:left="99999" w:right="99999"/></w:sectPr>')],
  'page-columns': ['docx', () => docx(p('word '.repeat(2000)) + `<w:sectPr><w:cols w:num="${LONG}" w:space="0"/></w:sectPr>`)],
  'page-breaks': ['docx', () => docx('<w:p><w:r><w:br w:type="page"/></w:r></w:p>'.repeat(20_000))],
  'text-words': ['docx', () => docx(p('**a'.repeat(1e5)) + p('('.repeat(1e5)) + p('word '.repeat(1e5)))],
  'text-sizes': ['docx', () => docx(['0', '-5', '1', '3276', '2147483647'].map((size) => `<w:p><w:pPr><w:spacing w:line="${size}" w:lineRule="exact" w:before="${size}"/><w:ind w:left="${size}" w:right="${size}"/></w:pPr><w:r><w:rPr><w:sz w:val="${size}"/><w:w w:val="${size}"/><w:spacing w:val="${size}"/></w:rPr><w:t>some words</w:t></w:r></w:p>`).join(''))],
  'tabs': ['docx', () => docx(`<w:p><w:pPr><w:tabs>${times(5000, (i) => `<w:tab w:val="left" w:pos="${i}"/>`)}</w:tabs></w:pPr><w:r>${'<w:tab/>'.repeat(20_000)}</w:r></w:p>`)],
  'groups-nested': ['docx', () => docx(drawing(nested(DEEP >> 1, `<wpg:wgp><wpg:cNvGrpSpPr/><wpg:grpSpPr>${BOX}</wpg:grpSpPr>`, '', '</wpg:wgp>')))],
  'math-nested': ['docx', () => docx(`<w:p><m:oMath>${nested(DEEP >> 1, '<m:f><m:num>', '<m:r><m:t>x</m:t></m:r>', '</m:num><m:den><m:r><m:t>y</m:t></m:r></m:den></m:f>')}</m:oMath></w:p>`)],
  ...Object.fromEntries(Object.entries(PICTURES).map(([type, data]) => [`picture-${type}`, ['docx', () => docx(picture('r1') + p(), { name: `word/media/image1.${type}`, type: `image/${type === 'svg' ? 'svg+xml' : type}`, data })] as const])),
  'picture-crops': ['docx', () => docx(picture('r1').replace('<a:stretch>', '<a:srcRect l="-99999999" r="-99999999" t="99999" b="99999"/><a:stretch>'), { name: 'word/media/image1.png', type: 'image/png', data: png(10, 10, 8) })],

  // Excel
  'merges': ['xlsx', () => xlsx(`${rows(1, () => '<c r="A1"><v>1</v></c>')}<mergeCells>${times(500_000, (i) => `<mergeCell ref="A${2 * i + 1}:B${2 * i + 2}"/>`)}</mergeCells>`)],
  'merges-over-all': ['xlsx', () => xlsx(`${rows(1, () => '<c r="A1"><v>1</v></c>')}<mergeCells>${times(2000, (i) => `<mergeCell ref="A${i + 1}:XFD${ALL}"/>`)}</mergeCells>`)],
  'cell-far-away': ['xlsx', () => xlsx(`<sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="${ALL}"><c r="XFD${ALL}"><v>1</v></c></row></sheetData>`)],
  'columns': ['xlsx', () => xlsx(`<cols>${times(16_384, (i) => `<col min="${i + 1}" max="${i + 1}" width="${i % 200}"/>`)}</cols>${rows(3, (row) => times(16_384, () => `<c><v>${row}</v></c>`))}`)],
  'rows-of-nothing': ['xlsx', () => xlsx(`<sheetFormatPr defaultRowHeight="0" zeroHeight="1"/><cols><col min="1" max="16384" width="0" hidden="1"/></cols>${rows(3, () => '<c><v>1</v></c>')}`)],
  'conditions': ['xlsx', () => xlsx(`${rows(3, () => '<c><v>1</v></c>')}${times(5000, (i) => `<conditionalFormatting sqref="A1:XFD${ALL}"><cfRule type="${i % 2 ? 'duplicateValues' : 'expression'}" priority="${i + 1}"><formula>SUM(A:XFD)&gt;${i}</formula></cfRule></conditionalFormatting>`)}`)],
  'formula-nested': ['xlsx', () => formula(nested(LONG, '(', '1', ')'))],
  'formula-functions': ['xlsx', () => formula(nested(LONG, 'SUM(', '1', ')'))],
  'formula-signs': ['xlsx', () => formula(`${'-'.repeat(LONG)}1`)],
  'formula-long': ['xlsx', () => formula(`1${'+1'.repeat(200_000)}`)],
  'formula-braces': ['xlsx', () => formula(`{${'1;'.repeat(200_000)}1}`)],
  'formula-large': ['xlsx', () => xlsx(rows(9, (i) => `<c r="A${i}"><f>${[`REPT("x",1E9)`, 'SEQUENCE(1048576,16384)', 'SUM(SEQUENCE(1048576,16384))', 'COUNTIF(A:XFD,A:XFD)', 'MMULT(A1:XFD16384,A1:XFD16384)', 'SUMPRODUCT((B:B=C:C)*(B:B=D:D))', 'REPT(REPT("ab",30000),30000)', 'FACT(1E9)+COMBIN(1E9,5E8)', 'TEXTJOIN(",",TRUE,B:XFD)'][i - 1]!}</f></c>`))],
  'formula-circle': ['xlsx', () => xlsx(rows(3, (i) => `<c r="A${i}"><f>A${(i % 3) + 1}+1</f></c>`))],
  'formula-chain': ['xlsx', () => xlsx(rows(200_000, (i) => `<c r="A${i}"><f>A${i + 1}+1</f></c>`))],
  'formula-each-all': ['xlsx', () => xlsx(rows(20_000, (i) => `<c r="A${i}"><v>${i}</v></c><c r="B${i}"><f>SUMIF(A:A,"&gt;"&amp;A${i})</f></c>`))],
  'formula-shared': ['xlsx', () => xlsx(rows(2, (i) => (i === 1 ? `<c r="A1"><f t="shared" si="0" ref="A1:XFD${ALL}">B1</f></c>` : '<c r="A2"><f t="shared" si="0"/></c>')))],
  'formula-array': ['xlsx', () => xlsx(rows(1, () => `<c r="A1"><f t="array" ref="A1:XFD${ALL}">ROW(A1:XFD${ALL})</f></c>`))],
  'names-of-themselves': ['xlsx', () => xlsx(rows(1, () => '<c r="A1"><f>a+b</f></c>'), { names: '<definedName name="a">a+1</definedName><definedName name="b">c*2</definedName><definedName name="c">b&amp;b</definedName>' })],
  'number-format': ['xlsx', () => xlsx(rows(1, () => '<c r="A1" s="1"><v>1e300</v></c>'), { styles: `<numFmts count="1"><numFmt numFmtId="200" formatCode="${'0'.repeat(LONG)}.${'0'.repeat(LONG)}${'#,'.repeat(LONG)}${'?/?'.repeat(1000)}"/></numFmts><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="2"><xf/><xf numFmtId="200" applyNumberFormat="1"/></cellXfs>` })],

  // PowerPoint
  'slide-groups': ['pptx', () => pptx(nested(DEEP >> 1, `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="3" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${BOX}</p:grpSpPr>`, shape(RECT, INK), '</p:grpSp>'))],
  'slide-shapes': ['pptx', () => pptx(shape(RECT, INK).repeat(20_000))],
  'slide-table': ['pptx', () => pptx(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="t"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblGrid>${'<a:gridCol w="100"/>'.repeat(LONG)}</a:tblGrid>${`<a:tr h="100">${'<a:tc><a:txBody><a:bodyPr/><a:p/></a:txBody></a:tc>'.repeat(LONG)}</a:tr>`.repeat(3)}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`)],
  'slide-dashes': ['pptx', () => pptx(shape(RECT, `<a:ln w="1"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:custDash><a:ds d="1" sp="1"/></a:custDash></a:ln>`).replaceAll('5000000', '2000000000000'))],
  'slide-path': ['pptx', () => pptx(shape(`<a:custGeom><a:gdLst>${times(LONG, (i) => `<a:gd name="g${i}" fmla="*/ g${i + 1} g${i} 0"/>`)}</a:gdLst><a:pathLst><a:path w="0" h="0"><a:moveTo><a:pt x="g0" y="0"/></a:moveTo>${'<a:arcTo wR="1" hR="99999999999" stAng="0" swAng="2147483647"/>'.repeat(LONG)}<a:close/></a:path></a:pathLst></a:custGeom>`, INK))],
  'slide-gradient': ['pptx', () => pptx(shape(RECT, `<a:gradFill><a:gsLst>${times(LONG, (i) => `<a:gs pos="${i * 10}"><a:srgbClr val="FF0000">${'<a:tint val="50000"/>'.repeat(20)}</a:srgbClr></a:gs>`)}</a:gsLst><a:lin ang="99999999999"/></a:gradFill>`))],
  'slide-shadow': ['pptx', () => pptx(shape(RECT, `${INK}<a:effectLst><a:blur rad="2147483647"/><a:glow rad="2147483647"><a:srgbClr val="00FF00"/></a:glow><a:outerShdw blurRad="2147483647" dist="2147483647" sx="99999999" sy="99999999"><a:srgbClr val="000000"/></a:outerShdw><a:softEdge rad="2147483647"/></a:effectLst>`))],
  'slide-pattern': ['pptx', () => pptx(shape(RECT, '<a:blipFill><a:blip r:embed="p1"/><a:tile tx="0" ty="0" sx="1" sy="1"/></a:blipFill>'), { name: 'ppt/media/image1.png', type: 'image/png', id: 'p1', data: png(1, 1, 8) })],
  'slide-text': ['pptx', () => pptx(shape(RECT, '', `<a:bodyPr numCol="16" wrap="square" lIns="99999999" rIns="99999999"><a:normAutofit fontScale="1" lnSpcReduction="99999"/></a:bodyPr>${'<a:p><a:r><a:rPr sz="400000"/><a:t>some words of a text </a:t></a:r></a:p>'.repeat(3000)}`))],
  'slide-chart': ['pptx', () => pptx(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="c"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="5000000" cy="5000000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="c1"/></a:graphicData></a:graphic></p:graphicFrame>`,
    { name: 'ppt/charts/chart1.xml', type: `${OOXML}.drawingml.chart+xml`, rel: 'chart', id: 'c1', data: `<c:chartSpace ${NAMESPACES}><c:chart><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:ser><c:idx val="4294967295"/><c:order val="0"/><c:cat><c:strLit><c:ptCount val="4294967295"/><c:pt idx="4294967294"><c:v>x</c:v></c:pt></c:strLit></c:cat><c:val><c:numLit><c:ptCount val="4294967295"/><c:pt idx="0"><c:v>1e308</c:v></c:pt><c:pt idx="1048575"><c:v>-1e308</c:v></c:pt></c:numLit></c:val></c:ser><c:gapWidth val="99999999"/><c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling/><c:crossAx val="2"/><c:tickLblSkip val="0"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:max val="1e300"/><c:min val="-1e300"/></c:scaling><c:majorGridlines/><c:minorGridlines/><c:crossAx val="1"/><c:majorUnit val="1e-300"/><c:minorUnit val="1e-308"/></c:valAx></c:plotArea></c:chart></c:chartSpace>` })],

  // OpenDocument
  'odt-table': ['odt', () => odf('text', `<table:table><table:table-column table:number-columns-repeated="2147483647"/><table:table-row table:number-rows-repeated="2147483647"><table:table-cell table:number-columns-repeated="2147483647"><text:p>x</text:p></table:table-cell></table:table-row></table:table>`)],
  'odt-spaces': ['odt', () => odf('text', '<text:p><text:s text:c="2147483647"/>x</text:p>'.repeat(100))],
  'odt-styles': ['odt', () => odf('text', '<text:p text:style-name="a">x</text:p>', '<style:style style:name="a" style:family="paragraph" style:parent-style-name="b"/><style:style style:name="b" style:family="paragraph" style:parent-style-name="a"/>')],
  'odt-lists': ['odt', () => odf('text', nested(DEEP >> 2, '<text:list><text:list-item>', '<text:p>x</text:p>', '</text:list-item></text:list>'))],
  'odt-sections': ['odt', () => odf('text', nested(DEEP, '<text:section>', '<text:p>x</text:p>', '</text:section>'))],
  'ods-cells': ['ods', () => odf('spreadsheet', '<table:table table:name="A"><table:table-row table:number-rows-repeated="999999999"><table:table-cell table:number-columns-repeated="999999999" office:value-type="string"><text:p>X</text:p></table:table-cell></table:table-row></table:table>')],
  'ods-rows': ['ods', () => odf('spreadsheet', `<table:table table:name="A">${times(LONG, (i) => `<table:table-row table:number-rows-repeated="100"><table:table-cell table:number-columns-repeated="1000" office:value-type="float" office:value="${i}"/></table:table-row>`)}</table:table>`)],
  'ods-spans': ['ods', () => odf('spreadsheet', `<table:table table:name="A">${'<table:table-row><table:table-cell table:number-columns-spanned="16384" table:number-rows-spanned="1048576"><text:p>X</text:p></table:table-cell></table:table-row>'.repeat(5000)}</table:table>`)],
  'ods-formula': ['ods', () => odf('spreadsheet', `<table:table table:name="A"><table:table-row><table:table-cell table:formula="of:=${nested(LONG, '(', '1', ')')}"/></table:table-row></table:table>`)],
  'odp-groups': ['odp', () => odf('presentation', `<draw:page>${nested(DEEP, '<draw:g>', '<draw:rect/>', '</draw:g>')}</draw:page>`)],

  // Text
  'rtf-groups': ['rtf', () => bytes(`{\\rtf1 ${nested(1e6, '{', 'x', '}')}}`)],
  'rtf-binary': ['rtf', () => bytes('{\\rtf1 {\\pict\\pngblip\\bin2147483647 x}\\u-999999999 x\\uc2147483647\\u1 xyz}')],
  'rtf-table': ['rtf', () => bytes(`{\\rtf1 ${'\\trowd'}${times(LONG, (i) => `\\cellx${i}`)}${'\\intbl x\\cell'.repeat(LONG)}\\row\\itap2147483647 x\\nestcell\\par}`)],
  'rtf-tables-nested': ['rtf', () => bytes(`{\\rtf1 ${times(3000, (i) => `\\pard\\intbl\\itap${i} x\\nestcell{\\*\\nesttableprops\\trowd\\cellx100\\nestrow}`)}\\par}`)],
  'rtf-fields': ['rtf', () => bytes(`{\\rtf1 ${nested(LONG, '{\\field{\\*\\fldinst IF 1 = 1 ', 'x', '}{\\fldrslt y}}')}}`)],
  'rtf-shapes': ['rtf', () => bytes(`{\\rtf1 ${nested(LONG, '{\\shp{\\*\\shpinst\\shpright999{\\shptxt ', 'x', '}}}')}\\par}`)],
  'html-nested': ['html', () => bytes(`<!DOCTYPE html>${nested(1e5, '<div><b>', 'x', '</b></div>')}`)],
  'html-tables': ['html', () => bytes(`<!DOCTYPE html>${nested(400, '<table><tr><td>', 'x', '</td></tr></table>')}`)],
  'html-spans': ['html', () => bytes(`<!DOCTYPE html><table>${`<tr>${'<td colspan=1000 rowspan=65534>x</td>'.repeat(20)}</tr>`.repeat(200)}</table>`)],
  'html-formatting': ['html', () => bytes(`<!DOCTYPE html>${'<b><i><p>'.repeat(20_000)}x`)],
  'html-css': ['html', () => bytes(`<!DOCTYPE html><style>${times(3000, (i) => `${'div '.repeat(20)}.a${i}, * * * * :not(p) {color:red;margin:${i}px}`)}</style>${nested(300, '<div>', 'x', '</div>').repeat(20)}`)],
  'markdown-quotes': ['md', () => bytes(`${'> '.repeat(1e5)}x`)],
  'markdown-brackets': ['md', () => bytes(`${'['.repeat(1e5)}x${']'.repeat(1e5)}(y) ${'![['.repeat(3e4)}`)],
  'markdown-stars': ['md', () => bytes(`${'*a **b _c '.repeat(3e4)}\n\n${'`'.repeat(5e4)} ${times(500, (i) => '`'.repeat(i + 1) + ' ')}\n\n${'<a'.repeat(5e4)}`)],
  'markdown-lists': ['md', () => bytes(times(3000, (i) => `${' '.repeat(2 * i)}- x\n`))],
  'csv-columns': ['csv', () => bytes(`${','.repeat(3e6)}\n`)],
  'csv-lines': ['csv', () => bytes('a\n'.repeat(3e6))],
  'csv-text': ['csv', () => bytes(`${'**a'.repeat(1e5)},${'word '.repeat(1e5)}\n`)],
  'csv-quotes': ['csv', () => bytes('"'.repeat(3e6 + 1))],
};
