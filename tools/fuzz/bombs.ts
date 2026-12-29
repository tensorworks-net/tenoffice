// Small files that ask for much: by numbers they give, by going round in circles, by being deeper than any call goes.
// `./dev node tools/fuzz.ts bombs [--files <part of a name>]` sends each through the whole library.
import {
  BOX, bytes, chart, docx, drawing, field, formula, GRID, INK, joined, NAMESPACES, nested, odf, ooxml, OOXML, overlapping, p, picture, PICTURES, png, pptx, presentation, RECT, rows, saying, shape, sharing, styles, table, times, xlsx,
  type Part,
} from './files.ts';
import { paragraph } from '../../src/core/text/text.ts';
import { recordsOf, type Fill } from '../../src/sheets/lotus/testing.ts';
import { cells, fileOf, holder, list, part, record, stream, type Node, type TestRecord } from '../../src/visio/vsd/testing.ts';
import { createWorkbook, write as writeSheets } from '../../src/sheets/index.ts';
import { createDocument, write as writeWord } from '../../src/word/index.ts';

// Files that have to be written by the library before anything can be done to them.
const OLD = { xls: await writeSheets(createWorkbook({ sheets: [{ name: 'A', rows: [['x']] }] }), 'xls'), doc: await writeWord(createDocument([paragraph('x')]), 'doc') };

const LONG = 10_000, DEEP = 900, ALL = 1_048_576;

// Some 400 MB
const unpacked = (): Uint8Array => odf('spreadsheet', `<table:table table:name="A">${'<table:table-row/>'.repeat(2.2e7)}</table:table>`);

// Every length that a page can give, as no page would.
const LENGTHS = ['margin', 'padding', 'width', 'height', 'font-size', 'line-height', 'border-width', 'text-indent', 'letter-spacing', 'left', 'top', 'mso-tab-count', 'tab-size', 'column-gap', 'border-spacing', 'vertical-align', 'mso-width-alt', 'mso-height-source'];
const sized = bytes(`<!DOCTYPE html>${LENGTHS.map((name) => `<div style="border:1px solid;${name}:1e300pt">a<span style="${name}:-1e300">b</span></div><table style="${name}:1e300px"><tr style="${name}:1e300pt"><td style="${name}:1e300em">c</table>`).join('')}`);

const overlapped = (type: string): Uint8Array => overlapping(docx(times(3000, (i) => picture(`m${i}`)), ...Array.from({ length: 3000 }, (_, i): Part =>
  ({ name: `word/media/${1000 + i}.${type}`, id: `m${i}`, data: i === 2999 ? joined(png(9, 9, 8), new Uint8Array(3e7)) : new Uint8Array(1) }))));

// A drawing of Excalidraw.
const sketch = (type: string, id: number, more = '"angle":0'): string => `{"type":"${type}","id":"e${id}","x":${id % 100},"y":${id % 77},"width":9,"height":9,${more}}`;
const board = (elements: string): Uint8Array => bytes(`{"type":"excalidraw","elements":[${elements.slice(1)}]}`);

// Drawings of Visio before 2013, as XML and as binary files.
const vdx = (content: string): Uint8Array => bytes(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core">${content}</VisioDocument>`);
const vdxPage = (shapes: string): string => `<Pages><Page ID="0"><PageSheet/><Shapes>${shapes}</Shapes></Page></Pages>`;
const vdxBox = '<XForm><PinX>2</PinX><PinY>2</PinY><Width>1</Width><Height>1</Height></XForm>';
const vsd = (...parts: readonly Node[]): Uint8Array => fileOf(11, list(0x14, parts));
const vsdPage = (shapes: readonly TestRecord[]): Node => list(0x27, [stream(0x15, holder(0x15, 0, [holder(0x46, 0, []), ...shapes], new Uint8Array(20)))], { order: [0] });
const vsdHead = (master: number, shape: number): Uint8Array => { const head = new Uint8Array(60).fill(255), view = new DataView(head.buffer); view.setInt32(10, master, true); view.setInt32(18, shape, true); return head; };
const vsdPlace = holder(0x68, 0, [record(0x9b, 0, cells(11, 0x9b, { PinX: 2, PinY: 2, Width: 1, Height: 1 }))]);
const vsdMaster = (...shapes: readonly TestRecord[]): Node => list(0x1d, [list(0x1e, [stream(0x46, holder(0x46, 0, [])), ...shapes.map((shape) => stream(0x48, shape))])]);
const vsdNumbers = (points: number): TestRecord => record(0xd1, 1, (out) => { out.zeros(16).f64(points).u16(3).u8(0).u8(0).u32(points); for (let i = 0; i < points; i++) out.f64(i % 97 / 97).f64(i % 89 / 89).f64(i).f64(1); });
const vsdSpline = (id: number): TestRecord => { const data = cells(11, 0xc3, { X: 1, Y: 1, A: 1, B: 1, C: 0, D: 1 }); new DataView(data.buffer).setInt32(55, 1, true); return holder(0x6c, id, [record(0xc3, 1, data)]); };

export const BOMBS: Readonly<Record<string, readonly [format: string, make: () => Uint8Array]>> = {
  // Archives and XML
  'zip-one-part': ['docx', () => docx('<w:p/>'.repeat(3e7))],
  'zip-many-parts': ['docx', () => docx(p(), ...Array.from({ length: 300 }, (_, i): Part => ({ name: `word/media/${i}.png`, data: new Uint8Array(1e7) })))],
  'zip-overlapping': ['docx', () => overlapped('emf')],
  'zip-overlapping-stored': ['docx', () => overlapped('png')], // which are not compressed again
  'zip-in-zip': ['docx', () => { let data = docx(p()); for (let i = 0; i < 6; i++) data = docx(times(16, () => '<w:altChunk r:id="c1"/>') + p(), { name: 'word/chunk.docx', type: `${OOXML}.wordprocessingml.document.main+xml`, rel: 'aFChunk', id: 'c1', data }); return data; }],
  'cfb-shared': ['xls', () => sharing(OLD.xls, 3000, '')],
  'cfb-shared-doc': ['doc', () => sharing(OLD.doc, 3000, 'ObjectPool')],
  'xml-entities': ['docx', () => ooxml({ name: 'word/document.xml', type: `${OOXML}.wordprocessingml.document.main+xml`, data: `<!DOCTYPE a [<!ENTITY a0 "ha">${times(40, (i) => `<!ENTITY a${i + 1} "&a${i};&a${i};">`)}]><w:document ${NAMESPACES}><w:body>${p('&a40;')}</w:body></w:document>` })],
  'xml-attributes': ['docx', () => docx(`<w:p ${times(300_000, (i) => `a${i}="1" `)}/>`)],
  'xml-namespaces': ['docx', () => docx(`<w:p ${times(20_000, (i) => `xmlns:n${i}="urn:${i}" `)}>${times(20_000, (i) => `<n:a xmlns:n="urn:x${i}"/>`)}</w:p>`)],
  'xml-text': ['docx', () => docx(p('x'.repeat(2e7)))],

  // One part that stands for many
  'shared-sheet': ['xlsx', () => xlsx(rows(3000, (row) => times(5, () => `<c><v>${row}</v></c>`)), { sheets: 3000 })],
  'shared-slide': ['pptx', () => presentation(3000, times(300, () => shape(RECT, INK, '<a:bodyPr/><a:p><a:r><a:t>x</a:t></a:r></a:p>')))],
  'shared-chart': ['pptx', () => chart(`<c:chartSpace ${NAMESPACES}><c:chart><c:plotArea><c:layout/><c:barChart><c:ser><c:idx val="0"/><c:order val="0"/><c:val><c:numLit><c:ptCount val="10000"/>${times(10_000, (i) => `<c:pt idx="${i}"><c:v>${i}</c:v></c:pt>`)}</c:numLit></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling/><c:crossAx val="1"/></c:valAx></c:plotArea></c:chart></c:chartSpace>`, 3000)],
  'shared-header': ['docx', () => docx(p('x', '<w:sectPr><w:headerReference w:type="default" r:id="h"/></w:sectPr>').repeat(3000), { name: 'word/header1.xml', type: `${OOXML}.wordprocessingml.header+xml`, rel: 'header', id: 'h', data: `<w:hdr ${NAMESPACES}>${p().repeat(3000)}</w:hdr>` })],
  'shared-chunk': ['docx', () => docx('<w:altChunk r:id="c"/>'.repeat(3000), { name: 'word/chunk.docx', type: `${OOXML}.wordprocessingml.document.main+xml`, rel: 'aFChunk', id: 'c', data: docx(p().repeat(3000)) })],
  'shared-object': ['odt', () => odf('text', `<text:p>${'<draw:frame svg:width="5cm" svg:height="5cm" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"><draw:object xlink:href="./Object 1" xmlns:xlink="http://www.w3.org/1999/xlink"/></draw:frame>'.repeat(3000)}</text:p>`, '', [
    { name: 'Object 1/content.xml', data: bytes(`<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:chart="urn:oasis:names:tc:opendocument:xmlns:chart:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"><office:body><office:chart><chart:chart chart:class="chart:bar"><chart:plot-area/><table:table table:name="local-table"><table:table-rows>${'<table:table-row><table:table-cell/></table:table-row>'.repeat(10_000)}</table:table-rows></table:table></chart:chart></office:chart></office:body></office:document-content>`) }])],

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
  'paragraphs': ['docx', () => docx(`<w:sdt><w:sdtContent>${p('x', '<w:pBdr><w:top w:val="single" w:sz="4"/></w:pBdr>').repeat(20_000)}</w:sdtContent></w:sdt>${p('y', '<w:pStyle w:val="ListParagraph"/><w:ind w:left="200" w:hanging="200"/>').repeat(20_000)}`)],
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
  'merges-over-all': ['xlsx', () => xlsx(`${rows(1, () => '<c r="A1"><v>1</v></c>')}<mergeCells>${times(300_000, (i) => `<mergeCell ref="A${i + 1}:XFD${ALL}"/>`)}</mergeCells>`)],
  'rows-grouped': ['xlsx', () => xlsx(`<sheetData>${times(50_000, (i) => `<row r="${i + 1}" outlineLevel="${i % 8}" ht="${i % 50}" customHeight="1"><c t="inlineStr"><is><t>${i}</t></is></c></row>`)}</sheetData>`)],
  'cell-far-away': ['xlsx', () => xlsx(`<sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="${ALL}"><c r="XFD${ALL}"><v>1</v></c></row></sheetData>`)],
  'columns': ['xlsx', () => xlsx(`<cols>${times(16_384, (i) => `<col min="${i + 1}" max="${i + 1}" width="${i % 200}"/>`)}</cols>${rows(3, (row) => times(16_384, () => `<c><v>${row}</v></c>`))}`)],
  'sizes': ['xlsx', () => xlsx(`<sheetFormatPr defaultRowHeight="1e300" baseColWidth="1e9"/><cols><col min="1" max="2" width="1e300" customWidth="1"/><col min="3" max="3" width="-1e300"/></cols><sheetData>${times(5, (i) => `<row r="${i + 2}" ht="${['1e300', '-1e300', '1e-300', '2147483647', 'NaN'][i]}" customHeight="1"><c><v>1e308</v></c></row>`)}</sheetData><pageMargins left="1e300" right="-1e300" top="1e300" bottom="0" header="1e300" footer="-1"/><pageSetup scale="4294967295" fitToWidth="4294967295"/>`)],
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
  'slide-chart': ['pptx', () => chart(`<c:chartSpace ${NAMESPACES}><c:chart><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:ser><c:idx val="4294967295"/><c:order val="0"/><c:cat><c:strLit><c:ptCount val="4294967295"/><c:pt idx="4294967294"><c:v>x</c:v></c:pt></c:strLit></c:cat><c:val><c:numLit><c:ptCount val="4294967295"/><c:pt idx="0"><c:v>1e308</c:v></c:pt><c:pt idx="1048575"><c:v>-1e308</c:v></c:pt></c:numLit></c:val></c:ser><c:gapWidth val="99999999"/><c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling/><c:crossAx val="2"/><c:tickLblSkip val="0"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:max val="1e300"/><c:min val="-1e300"/></c:scaling><c:majorGridlines/><c:minorGridlines/><c:crossAx val="1"/><c:majorUnit val="1e-300"/><c:minorUnit val="1e-308"/></c:valAx></c:plotArea></c:chart></c:chartSpace>`)],
  'slide-chart-line': ['pptx', () => chart(`<c:chartSpace ${NAMESPACES}><c:chart><c:plotArea><c:layout/><c:lineChart><c:grouping val="standard"/><c:ser><c:idx val="0"/><c:order val="0"/><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln></c:spPr><c:val><c:numLit><c:ptCount val="100000"/>${times(100_000, (i) => `<c:pt idx="${i}"><c:v>${(i * 7919) % 100}</c:v></c:pt>`)}</c:numLit></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:lineChart><c:catAx><c:axId val="1"/><c:scaling/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling/><c:crossAx val="1"/></c:valAx></c:plotArea></c:chart></c:chartSpace>`)],

  // OpenDocument
  'odt-table': ['odt', () => odf('text', `<table:table><table:table-column table:number-columns-repeated="2147483647"/><table:table-row table:number-rows-repeated="2147483647"><table:table-cell table:number-columns-repeated="2147483647"><text:p>x</text:p></table:table-cell></table:table-row></table:table>`)],
  'odt-spaces': ['odt', () => odf('text', '<text:p><text:s text:c="2147483647"/>x</text:p>'.repeat(100))],
  'odt-styles': ['odt', () => odf('text', '<text:p text:style-name="a">x</text:p>', '<style:style style:name="a" style:family="paragraph" style:parent-style-name="b"/><style:style style:name="b" style:family="paragraph" style:parent-style-name="a"/>')],
  'odt-lists': ['odt', () => odf('text', nested(DEEP >> 2, '<text:list><text:list-item>', '<text:p>x</text:p>', '</text:list-item></text:list>'))],
  'odt-sections': ['odt', () => odf('text', nested(DEEP, '<text:section>', '<text:p>x</text:p>', '</text:section>'))],
  'ods-cells': ['ods', () => odf('spreadsheet', '<table:table table:name="A"><table:table-row table:number-rows-repeated="999999999"><table:table-cell table:number-columns-repeated="999999999" office:value-type="string"><text:p>X</text:p></table:table-cell></table:table-row></table:table>')],
  'ods-rows': ['ods', () => odf('spreadsheet', `<table:table table:name="A">${times(LONG, (i) => `<table:table-row table:number-rows-repeated="100"><table:table-cell table:number-columns-repeated="1000" office:value-type="float" office:value="${i}"/></table:table-row>`)}</table:table>`)],
  'ods-spans': ['ods', () => odf('spreadsheet', `<table:table table:name="A">${'<table:table-row><table:table-cell table:number-columns-spanned="16384" table:number-rows-spanned="1048576"><text:p>X</text:p></table:table-cell></table:table-row>'.repeat(5000)}</table:table>`)],
  'ods-unpacked': ['ods', unpacked],
  'ods-unpacked-silently': ['ods', () => saying(unpacked(), 2e6)], // read in pieces, as sheets are
  'ods-formula': ['ods', () => odf('spreadsheet', `<table:table table:name="A"><table:table-row><table:table-cell table:formula="of:=${nested(LONG, '(', '1', ')')}"/></table:table-row></table:table>`)],
  'odp-groups': ['odp', () => odf('presentation', `<draw:page>${nested(DEEP, '<draw:g>', '<draw:rect/>', '</draw:g>')}</draw:page>`)],

  // Text
  'rtf-groups': ['rtf', () => bytes(`{\\rtf1 ${nested(1e6, '{', 'x', '}')}}`)],
  'rtf-word': ['rtf', () => bytes(`{\\rtf1 \\${'a'.repeat(1e6)} x\\b${'1'.repeat(1e6)} y}`)],
  'rtf-binary': ['rtf', () => bytes('{\\rtf1 {\\pict\\pngblip\\bin2147483647 x}\\u-999999999 x\\uc2147483647\\u1 xyz}')],
  'rtf-table': ['rtf', () => bytes(`{\\rtf1 ${'\\trowd'}${times(LONG, (i) => `\\cellx${i}`)}${'\\intbl x\\cell'.repeat(LONG)}\\row\\itap2147483647 x\\nestcell\\par}`)],
  'rtf-tables-nested': ['rtf', () => bytes(`{\\rtf1 ${times(3000, (i) => `\\pard\\intbl\\itap${i} x\\nestcell{\\*\\nesttableprops\\trowd\\cellx100\\nestrow}`)}\\par}`)],
  'rtf-fields': ['rtf', () => bytes(`{\\rtf1 ${nested(LONG, '{\\field{\\*\\fldinst IF 1 = 1 ', 'x', '}{\\fldrslt y}}')}}`)],
  'rtf-shapes': ['rtf', () => bytes(`{\\rtf1 ${nested(LONG, '{\\shp{\\*\\shpinst\\shpright999{\\shptxt ', 'x', '}}}')}\\par}`)],
  'html-nested': ['html', () => bytes(`<!DOCTYPE html>${nested(1e5, '<div><b>', 'x', '</b></div>')}`)],
  'html-tables': ['html', () => bytes(`<!DOCTYPE html>${nested(400, '<table><tr><td>', 'x', '</td></tr></table>')}`)],
  'html-spans': ['html', () => bytes(`<!DOCTYPE html><table>${`<tr>${'<td colspan=1000 rowspan=65534>x</td>'.repeat(20)}</tr>`.repeat(200)}</table>`)],
  'html-formatting': ['html', () => bytes(`<!DOCTYPE html>${'<b><i><p>'.repeat(20_000)}x`)],
  'html-numbers': ['html', () => sized],
  'html-numbers-cells': ['xls', () => sized],
  'odt-sizes': ['odt', () => odf('text', `<text:p text:style-name="p">x<text:tab/><text:span text:style-name="t">y</text:span></text:p><table:table table:style-name="w"><table:table-column table:style-name="c"/><table:table-row table:style-name="r"><table:table-cell><text:p>x</text:p></table:table-cell></table:table-row></table:table>`, `<style:style style:name="p" style:family="paragraph"><style:paragraph-properties fo:margin-left="1e300cm" fo:margin-right="-1e300cm" fo:margin-top="1e300cm" fo:line-height="1e300%" fo:text-indent="-1e300cm" fo:padding="1e300cm" fo:border="1e300pt solid #ff0000"/></style:style><style:style style:name="t" style:family="text"><style:text-properties fo:font-size="1e300pt" fo:letter-spacing="-1e300pt" style:text-scale="1e300%" style:text-position="1e300% 1e300%"/></style:style><style:style style:name="w" style:family="table"><style:table-properties style:width="1e300cm" fo:margin-left="1e300cm"/></style:style><style:style style:name="c" style:family="table-column"><style:table-column-properties style:column-width="1e300cm"/></style:style><style:style style:name="r" style:family="table-row"><style:table-row-properties style:min-row-height="1e300cm"/></style:style>`)],
  'html-css': ['html', () => bytes(`<!DOCTYPE html><style>${times(3000, (i) => `${'div '.repeat(20)}.a${i}, * * * * :not(p) {color:red;margin:${i}px}`)}</style>${nested(300, '<div>', 'x', '</div>').repeat(20)}`)],
  'markdown-quotes': ['md', () => bytes(`${'> '.repeat(1e5)}x`)],
  'markdown-brackets': ['md', () => bytes(`${'['.repeat(1e5)}x${']'.repeat(1e5)}(y) ${'![['.repeat(3e4)}`)],
  'markdown-stars': ['md', () => bytes(`${'*a **b _c '.repeat(3e4)}\n\n${'`'.repeat(5e4)} ${times(500, (i) => '`'.repeat(i + 1) + ' ')}\n\n${'<a'.repeat(5e4)}`)],
  'markdown-lists': ['md', () => bytes(times(3000, (i) => `${' '.repeat(2 * i)}- x\n`))],
  'markdown-pieces': ['md', () => bytes('{\\shp{\\*\\__a__'.repeat(60_000))],
  'markdown-signs': ['md', () => bytes(['\\$a ', '\\$5 a ', 'http\\://', 'www\\.'].map((sign) => sign.repeat(50_000)).join('\n\n'))],
  'markdown-tables': ['md', () => bytes('<table><tr><td>'.repeat(1e5))],
  'csv-columns': ['csv', () => bytes(`${','.repeat(3e6)}\n`)],
  'csv-lines': ['csv', () => bytes('a\n'.repeat(3e6))],
  'csv-text': ['csv', () => bytes(`${'**a'.repeat(1e5)},${'word '.repeat(1e5)}\n`)],
  'prn-lines': ['prn', () => bytes('a  b\n'.repeat(1e5))],
  'prn-columns': ['prn', () => bytes(`${'a  '.repeat(1e6)}\n`.repeat(3))],
  'eth-cells': ['eth', () => bytes(`socialcalc:version:1.5\n${times(5e5, (i) => `cell:A${i + 1}:v:1:colspan:9999:rowspan:9999\ncol:XFD:w:${i}\n`)}`)],
  'quattro-series': ['quattro', () => recordsOf([0x01, (out) => out.latin('QPW9').zeros(10)], [0x601, (out) => out.zeros(20)], [0xa01, (out) => out.zeros(10)],
    ...Array.from({ length: LONG }, (): readonly [number, Fill] => [0xc01, (out) => out.zeros(4).u32(65_535).u8(0x63).u16(65_535).u32(1)]), [0x02])],
  'quattro-widths': ['quattro', () => recordsOf([0x01, (out) => out.latin('QPW9').zeros(10)], [0x601, (out) => out.zeros(20)], ...Array.from({ length: LONG * 5 }, (_, i): readonly [number, Fill] => [0x635, (out) => out.u32(i % 9).u32(4e9).u16(i)]), [0x02])],
  'lotus-sheets': ['lotus', () => recordsOf([0x00, (out) => out.u16(0x1005).zeros(8).u8(255).zeros(15)], [0x295], [0x106], ...Array.from({ length: LONG }, (): (readonly [number, Fill?])[] => [[0x106], [0x800, (out) => out.u32(4e9)], [0x106], [0x800, (out) => out.u32(4e9)], [0x801, (out) => out.u16(0).u16(1).zeros(8)], [0x801, (out) => out.u16(0).u16(1).u16(900).zeros(6)], [0x107], [0x107]]).flat(), [0x01])],
  'lotus-cells': ['lotus', () => {
    const looks = (row: number, format: number): Fill => (out) => out.u16(0).u16(row).u8(format).zeros(2).u8(0x80).u8(255), start = recordsOf([0x00, (out) => out.u16(0x1000).zeros(24)], [0x13, looks(0, 1)], [0x13, looks(1, 2)]);
    return joined(start, ...Array.from({ length: 100 }, () => recordsOf(...Array.from({ length: 5000 }, (_, i): readonly [number, Fill] => [0x18, (out) => out.u16(i & 1).u8(i % 256).u8(255).u16(2)]))), recordsOf([0x01]));
  }],
  'csv-quotes': ['csv', () => bytes('"'.repeat(3e6 + 1))],
  'excalidraw-brackets': ['excalidraw', () => bytes(`{"type":"excalidraw","elements":${'['.repeat(3e6)}`)],
  'excalidraw-boxes': ['excalidraw', () => board(times(1e5, (i) => `,${sketch('rectangle', i)}`))],
  'excalidraw-points': ['excalidraw', () => board(`,${sketch('line', 1, `"points":[[0,0]${times(1e6, (i) => `,[${i % 999},${(i * 7) % 991}]`)}],"roundness":{"type":2},"backgroundColor":"red","fillStyle":"cross-hatch"`)}`)],
  'excalidraw-pens': ['excalidraw', () => board(times(30, (i) => `,${sketch('freedraw', i, `"points":[[0,0]${times(LONG, (k) => `,[${k % 97},${(k * 7) % 89}]`)}]`)}`))],
  'excalidraw-groups': ['excalidraw', () => { const groups = times(DEEP, (i) => `,"g${i}"`).slice(1); return board(times(3000, (i) => `,${sketch('ellipse', i, `"groupIds":[${groups}]`)}`)); }],
  'excalidraw-arrows': ['excalidraw', () => board(`,${sketch('rectangle', 0)}${times(5000, (i) => `,${sketch('arrow', i + 1, '"points":[[0,0],[9,9]],"startBinding":{"elementId":"e0","fixedPoint":[0.3,0.3],"mode":"inside"},"endBinding":{"elementId":"e0","focus":0,"gap":1}')}`)}`)],
  'excalidraw-hatching': ['excalidraw', () => board(times(100, (i) => `,${sketch('ellipse', i, '"width":1e6,"height":1e6,"strokeWidth":0.0001,"backgroundColor":"red","fillStyle":"cross-hatch"')}`))],
  'excalidraw-text': ['excalidraw', () => board(`,${sketch('rectangle', 1)},${sketch('text', 2, `"containerId":"e1","text":"${'word '.repeat(1e4)}${'x'.repeat(5e4)}"`)}`)],
  'excalidraw-frames': ['excalidraw', () => board(times(LONG, (i) => `,${sketch(i % 2 ? 'frame' : 'rectangle', i, `"frameId":"e${i + 1}"`)}`))],
  'vdx-rows': ['vdx', () => vdx(vdxPage(`<Shape ID="1">${'<Char/><User/><Geom/>'.repeat(3e4)}</Shape>`))],
  'vdx-styles': ['vdx', () => vdx(`<StyleSheets>${times(LONG, (i) => `<StyleSheet ID="${i}" LineStyle="${i + 1}"><Line><LinePattern F="Inh">1</LinePattern></Line></StyleSheet>`)}</StyleSheets>${vdxPage('<Shape ID="1" LineStyle="0"/>')}`)],
  'vdx-groups': ['vdx', () => vdx(vdxPage(nested(50_000, `<Shape Type="Group">${vdxBox}<Shapes>`, '', '</Shapes></Shape>')))],
  'vdx-copies': ['vdx', () => vdx(`<Masters><Master ID="1"><PageSheet/><Shapes><Shape ID="1" Type="Group">${vdxBox}<Shapes>${times(3000, (i) => `<Shape ID="${i + 2}">${vdxBox}</Shape>`)}</Shapes></Shape></Shapes></Master></Masters>${vdxPage(times(3000, (i) => `<Shape ID="${i}" Type="Group" Master="1"/>`))}`)],
  'vdx-comments': ['vdx', () => vdx(`<DocumentSheet>${times(LONG * 3, (i) => `<Reviewer IX="${i}"><ReviewerID>${i}</ReviewerID></Reviewer>`)}</DocumentSheet><Pages><Page ID="0"><PageSheet>${times(LONG * 3, (i) => `<Annotation IX="${i}"><ReviewerID>${i}</ReviewerID></Annotation>`)}</PageSheet></Page></Pages>`)],
  'vsd-unpacked': ['vsd', () => vsd(vsdPage([]), { ...part(0x31, new Uint8Array(17 * 2e6).map((_, i) => (i % 17 && i % 17 % 2 === 0 ? 0xff : 0))), format: 0x92 })],
  'vsd-same-part': ['vsd', () => vsd(list(0x27, Array.from({ length: LONG }, (_, i): Node => (i ? { ...part(0x15), pointer: [64, 1e6] } : part(0x15, new Uint8Array(1e6))))))],
  'vsd-shapes': ['vsd', () => vsd(vsdPage(Array.from({ length: LONG * 5 }, (_, i) => holder(0x48, i + 1, [vsdPlace], vsdHead(-1, -1)))))],
  'vsd-groups': ['vsd', () => vsd(vsdPage(Array.from({ length: LONG }, (_, i) => holder(0x47, i + 1, [vsdPlace, holder(0x65, 0, [record(0x83, 1, (out) => { out.u32(i + 2).zeros(6); })], undefined, [1])], vsdHead(-1, -1)))))],
  'vsd-copies': ['vsd', () => vsd(vsdMaster(holder(0x47, 1, [vsdPlace, holder(0x65, 0, Array.from({ length: 3000 }, (_, i) => record(0x83, i + 1, (out) => { out.u32(i + 2).zeros(6); })))], vsdHead(-1, -1)), ...Array.from({ length: 3000 }, (_, i) => holder(0x48, i + 2, [vsdPlace], vsdHead(-1, -1)))),
    vsdPage(Array.from({ length: LONG }, (_, i) => holder(0x47, i + 1, [], vsdHead(0, 1)))))],
  'vsd-splines': ['vsd', () => vsd(vsdPage([holder(0x48, 1, [vsdPlace, holder(0x2c, 0, [vsdNumbers(LONG)]), ...Array.from({ length: 3000 }, (_, i) => vsdSpline(i))], vsdHead(-1, -1))]))],
};
