// Small files that ask for much, or go round in circles. Each kind once took minutes, all the memory or the stack:
// `tools/fuzz.ts bombs` has them in full size. Here they are as small as they can be for that to be seen, and it is enough
// for a test to come to its end.
import { describe, expect, test } from 'vitest';
import type { OfficeDocument, Warning } from '../src/core/document/document.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import { DocumentError } from '../src/core/error.ts';
import { LIMITS, setLimits } from '../src/core/limits.ts';
import { readZip, writeZip } from '../src/core/package/zip.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import type { Page, Scene } from '../src/core/paint/scene.ts';
import { plainText } from '../src/core/text/text.ts';
import * as sheets from '../src/sheets/index.ts';
import * as slides from '../src/slides/index.ts';
import * as visio from '../src/visio/index.ts';
import { fileOf, list, part, type Node } from '../src/visio/vsd/testing.ts';
import * as word from '../src/word/index.ts';
import { type App, pagesOf } from '../tools/documents.ts';
import { bytes, docx, drawing, BOX, INK, nested, odf, p, pptx, RECT, rows, saying, shape, table, times, xlsx } from '../tools/fuzz/files.ts';

const LIBRARIES = { word, sheets, slides, visio } as const;

// Read, laid out as far as the first pages, and written in some formats and read again.
async function through<D extends OfficeDocument>(app: App, name: string, data: Uint8Array, formats: readonly string[] = []): Promise<{ document: D; pages: Page[]; warnings: Warning[] }> {
  const library = LIBRARIES[app] as unknown as { read(data: Uint8Array, options: object): Promise<D>; write(document: D, format: string): Promise<Uint8Array> };
  const warnings: Warning[] = [], document = await library.read(data, { name, onWarning: (warning: Warning) => warnings.push(warning) }), pages: Page[] = [];
  for (const page of await pagesOf({ app, format: '', document, warnings }, { fonts: fixedFonts() })) if (pages.push(page) > 1) break;
  for (const format of formats) await library.read(await library.write(document, format), { name: `x.${format}` });
  return { document, pages, warnings };
}

const depthOf = (drawings: readonly Drawing[]): number => Math.max(0, ...drawings.map((one) => (one.type === 'group' ? 1 + depthOf(one.children) : 0)));
const lettersOf = (scene: Scene): number => scene.reduce((sum, item) => sum + (item.type === 'text' ? item.text.length : item.type === 'group' ? lettersOf(item.items) : 0), 0);

// The same file with another word where its sheets are.
const withoutSheets = (data: Uint8Array): Uint8Array => {
  const files = [...readZip(data).values()].map((entry) => ({ name: entry.name, data: entry.name === 'xl/workbook.xml' ? bytes(new TextDecoder().decode(entry.read()).replaceAll('sheets>', 'sheds>')) : entry.read() }));
  return writeZip(files);
};

describe('text documents', () => {
  test('a word that goes on for pages', async () => {
    const { document } = await through<word.WordDocument>('word', 'x.docx', docx(p('QUJD+/'.repeat(20_000)) + p('('.repeat(20_000)) + p('é́'.repeat(10_000))));
    expect(plainText(document.body).length).toBeGreaterThan(150_000);
  });

  test('tables of an OpenDocument text that are there a billion times', async () => {
    const all = 'table:number-rows-repeated="2147483647"', cell = '<table:table-cell table:number-columns-repeated="2147483647"><text:p>x</text:p></table:table-cell>';
    setLimits({ repeated: 3000 });
    const { document } = await through<word.WordDocument>('word', 'x.odt', odf('text', `<table:table><table:table-column table:number-columns-repeated="2147483647"/><table:table-row ${all}>${cell}</table:table-row></table:table>`.repeat(3))).finally(() => setLimits(LIMITS));
    const tables = document.body.blocks.filter((block): block is word.Table => block.type === 'table');
    expect(tables[0]!.rows[0]!.cells).toHaveLength(1024);
    expect(tables.reduce((sum, { rows }) => sum + rows.reduce((cells, row) => cells + row.cells.length, 0), 0)).toBeLessThan(5000);
  });

  test('styles that are based on each other, hundreds of them or in a circle', async () => {
    const style = (id: string, on: string): string => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${id}"/><w:basedOn w:val="${on}"/><w:next w:val="${id}"/></w:style>`;
    const { document } = await through<word.WordDocument>('word', 'x.docx', docx(p('x', '<w:pStyle w:val="s499"/>') + p('y', '<w:pStyle w:val="b"/>'),
      { name: 'word/styles.xml', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml', rel: 'styles', data: `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${times(500, (i) => style(`s${i}`, `s${i - 1}`))}${style('a', 'a')}${style('b', 'c')}${style('c', 'b')}</w:styles>` }), ['rtf', 'odt', 'doc']);
    expect(plainText(document.body)).toBe('x\ny');
  });

  test('a table of thousands of rows, each cell of which is a text by itself', async () => {
    await through('word', 'x.docx', docx(table(1500, 2)), ['html', 'md']);
  });

  test('an equation of fractions in fractions, in the linear form and in MathML', async () => {
    const fraction = nested(40, '<m:f><m:num>', '<m:r><m:t>x</m:t></m:r>', '</m:num><m:den><m:r><m:t>y</m:t></m:r></m:den></m:f>'), root = nested(40, '<m:rad><m:deg>', '<m:r><m:t>3</m:t></m:r>', '</m:deg><m:e><m:r><m:t>y</m:t></m:r></m:e></m:rad>');
    await through('word', 'x.docx', docx(`<w:p><m:oMath>${fraction}${root}</m:oMath></w:p>`), ['html', 'md', 'rtf', 'odt']);
  });

  test('files that each hold the next one ten times', async () => {
    const chunk = '<w:altChunk r:id="c1"/>';
    let data = docx(p('deep'));
    for (let i = 0; i < 8; i++) data = docx(chunk.repeat(10) + p(), { name: 'word/chunk.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml', rel: 'aFChunk', id: 'c1', data });
    const document = await word.read(data);
    expect(document.body.blocks.length).toBeLessThan(150_000);
    expect(document.body.blocks.some((block) => block.type === 'raw')).toBe(true); // the rest stays where it is
  });

  test('lists in lists of Markdown, a thousand deep', async () => {
    await through('word', 'x.md', bytes(times(1000, (i) => `${' '.repeat(2 * i)}- x\n`)), ['md']);
  });
});

describe('workbooks', () => {
  test('a cell with more letters than there is room for keeps them, and shows as many as Excel', async () => {
    const { document, pages } = await through<sheets.Workbook>('sheets', 'x.csv', bytes(`${'word '.repeat(10_000)}\n`));
    expect(document.sheets[0]!.grid.cell(0, 0)?.value).toHaveLength(50_000);
    expect(lettersOf(pages[0]!.scene)).toBeLessThanOrEqual(32_767);
  });

  test('formulas that fill the whole sheet', async () => {
    const { document } = await through<sheets.Workbook>('sheets', 'x.xlsx', xlsx(rows(20, (i) => `<c r="A${i}"><f t="array" ref="A${i}:XFD1048576">ROW(A1:XFD1048576)</f></c>`)), ['ods']);
    expect(document.sheets[0]!.grid.cell(0, 0)?.formula).toBeDefined();
  });

  test('cells, rows and merges of an OpenDocument sheet that are there a billion times', async () => {
    const cell = '<table:table-cell table:number-columns-repeated="999999999" table:number-columns-spanned="16384" table:number-rows-spanned="1048576" office:value-type="string"><text:p>X</text:p></table:table-cell>';
    setLimits({ repeated: 10_000 });
    const { document, warnings } = await through<sheets.Workbook>('sheets', 'x.ods', odf('spreadsheet', `<table:table table:name="A">${`<table:table-row table:number-rows-repeated="999">${cell}</table:table-row>`.repeat(500)}</table:table>`)).finally(() => setLimits(LIMITS));
    const { grid, merges = [] } = document.sheets[0]!;
    expect([...grid.cells()].length).toBeLessThan(11_000);
    expect(merges.length).toBeLessThan(2);
    expect(warnings).not.toHaveLength(0);
  });

  test('an OpenDocument sheet of a few thousand bytes whose rows come to more than there is room for, whether it says so or not', async () => {
    const row = '<table:table-row><table:table-cell office:value-type="float" office:value="1"/></table:table-row>', data = odf('spreadsheet', `<table:table table:name="A">${row.repeat(60_000)}</table:table>`);
    expect(data.length).toBeLessThan(40_000);
    expect((await sheets.read(data, { name: 'x.ods' })).sheets[0]!.grid.cell(59_999, 0)?.value).toBe(1);
    setLimits({ unpacked: 3e6 });
    try {
      for (const file of [data, saying(data, 2e6), saying(data, 100)]) await expect(sheets.read(file, { name: 'x.ods' })).rejects.toThrow('content.xml is too large');
    } finally { setLimits(LIMITS); }
  });

  test('a workbook of which no sheet is left has an empty one', async () => {
    const { document } = await through<sheets.Workbook>('sheets', 'x.xlsx', withoutSheets(xlsx(rows(1, () => '<c r="A1"><v>1</v></c>'))), ['ods', 'xls', 'xml-excel2003', 'html']);
    expect(document.sheets.map(({ name }) => name)).toEqual(['Sheet1']);
  });
});

describe('presentations', () => {
  test('groups in groups, deeper than the stack', async () => {
    const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="3" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${BOX}</p:grpSpPr>`;
    for (const [name, data] of [['x.pptx', pptx(nested(450, group, shape(RECT, INK), '</p:grpSp>'))], ['x.odp', odf('presentation', `<draw:page>${nested(900, '<draw:g>', '<draw:rect/>', '</draw:g>')}</draw:page>`)]] as const) {
      const { document, warnings } = await through<slides.Presentation>('slides', name, data, ['pptx', 'odp']);
      expect(depthOf(document.slides[0]!.shapes)).toBeLessThan(110);
      expect(warnings).toHaveLength(1);
    }
    const text = await through('word', 'x.docx', docx(drawing(nested(450, `<wpg:wgp><wpg:cNvGrpSpPr/><wpg:grpSpPr>${BOX}</wpg:grpSpPr>`, '', '</wpg:wgp>'))), ['docx', 'odt']);
    expect(text.pages).toHaveLength(1);
  });

  test('a chart with four billion points, and a shadow as large as the earth', async () => {
    const list = '<c:strLit><c:ptCount val="4294967295"/><c:pt idx="4294967294"><c:v>x</c:v></c:pt></c:strLit>';
    const chart = `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea>${`<c:barChart><c:ser><c:cat>${list}</c:cat><c:val>${list.replaceAll('strLit', 'numLit').replace('>x<', '>1<')}</c:val></c:ser></c:barChart>`.repeat(2)}</c:plotArea></c:chart></c:chartSpace>`;
    const frame = '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="c"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="5000000" cy="5000000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="c1"/></a:graphicData></a:graphic></p:graphicFrame>';
    const shadow = shape(RECT, `${INK}<a:effectLst><a:outerShdw blurRad="2147483647" dist="2147483647"><a:srgbClr val="000000"/></a:outerShdw></a:effectLst>`);
    const { pages } = await through('slides', 'x.pptx', pptx(frame + shadow, { name: 'ppt/charts/chart1.xml', type: 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml', rel: 'chart', id: 'c1', data: chart }));
    expect(JSON.stringify(pages[0]!.scene)).toContain('"blur":400');
  });
});

describe('drawings', () => {
  const page = (shapes: string, before = ''): Uint8Array => bytes(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core">${before}<Pages><Page ID="0"><PageSheet/><Shapes>${shapes}</Shapes></Page></Pages></VisioDocument>`);

  test('groups in groups, deeper than the stack', async () => {
    const group = '<Shape Type="Group"><XForm><Width>1</Width><Height>1</Height></XForm><Shapes>';
    expect((await through('visio', 'x.vdx', page(nested(400, group, '<Shape/>', '</Shapes></Shape>')), ['vdx', 'vsdx'])).pages).toHaveLength(1);
    await expect(through('visio', 'x.vdx', page(nested(20_000, group, '', '</Shapes></Shape>')))).rejects.toThrow(DocumentError);
  });

  test('hundreds of copies of a group of hundreds', async () => {
    const master = `<Masters><Master ID="1"><PageSheet/><Shapes><Shape ID="1" Type="Group"><Shapes>${times(500, (i) => `<Shape ID="${i + 2}"/>`)}</Shapes></Shape></Shapes></Master></Masters>`;
    await expect(through('visio', 'x.vdx', page(times(400, (i) => `<Shape ID="${i}" Type="Group" Master="1"/>`), master))).rejects.toThrow(DocumentError);
  });

  test('thousands of parts of a binary drawing that are one and the same', async () => {
    const again: Node = { ...part(0x15), pointer: [64, 1e5] }, data = fileOf(11, list(0x14, [list(0x27, [part(0x15, new Uint8Array(1e5)), ...Array.from({ length: 5000 }, () => again)])]));
    await expect(through('visio', 'x.vsd', data)).rejects.toThrow(DocumentError);
  });
});
