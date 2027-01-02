import { afterEach, describe, expect, test } from 'vitest';
import { bytes, docx, INK, NAMESPACES, odf, OOXML, p, picture, pptx, RECT, rows, shape, times, xlsx } from '../../tools/fuzz/files.ts';
import * as sheets from '../sheets/index.ts';
import * as slides from '../slides/index.ts';
import * as word from '../word/index.ts';
import { LIMITS, setLimits } from './limits.ts';

afterEach(() => { setLimits(LIMITS); });

const large = expect.objectContaining({ name: 'DocumentError', reason: 'large' });
const numbers = (count: number): string => rows(count, (i) => `<c r="A${i}"><v>${i}</v></c>`);
const cellsOf = (book: sheets.Workbook): number => book.sheets.reduce((sum, { grid }) => sum + [...grid.cells()].length, 0);

// What is read for somebody who only looks, and how often it was said that this is not all.
async function looked<D>(read: (options: object) => Promise<D>): Promise<{ document: D; told: number }> {
  let told = 0;
  return { document: await read({ onTooLarge: () => { told++; } }), told };
}

describe('cells', () => {
  test.each([
    ['x.xlsx', xlsx(numbers(50))],
    ['x.csv', bytes('1\n'.repeat(50))],
    ['x.slk', bytes(`ID;P\n${times(50, (i) => `C;Y${i + 1};X1;K${i}\n`)}E\n`)],
    ['x.ods', odf('spreadsheet', `<table:table table:name="A">${'<table:table-row><table:table-cell office:value-type="float" office:value="1"/></table:table-row>'.repeat(50)}</table:table>`)],
  ])('%s: a workbook with more of them than it may have is refused, and shown as far as that to whoever only looks', async (name, data) => {
    setLimits({ cells: 50 });
    expect(cellsOf(await sheets.read(data, { name }))).toBe(50);
    setLimits({ cells: 49 });
    await expect(sheets.read(data, { name })).rejects.toEqual(large);
    const { document, told } = await looked((options) => sheets.read(data, { name, ...options }));
    expect([cellsOf(document), told]).toEqual([49, 1]);
  });

  test('a sheet that is too much is not left out with a warning, for saving the workbook would take it away', async () => {
    const warnings: unknown[] = [], data = xlsx(numbers(30), { sheets: 2 }); // both are counted
    setLimits({ cells: 50 });
    await expect(sheets.read(data, { name: 'x.xlsx', onWarning: (warning) => warnings.push(warning) })).rejects.toEqual(large);
    expect(warnings).toEqual([]);
  });

  test('a formula counts as several, and so does a cell that stands alone', async () => {
    const read = (sheet: string) => sheets.read(xlsx(sheet), { name: 'x.xlsx' });
    setLimits({ cells: 10 });
    await expect(read(rows(2, (i) => `<c r="A${i}"><f>1+${i}</f></c>`))).resolves.toBeDefined();
    await expect(read(rows(3, (i) => `<c r="A${i}"><f>1+${i}</f></c>`))).rejects.toEqual(large);
    await expect(read('<sheetData><row r="250"><c r="A250"><v>1</v></c></row></sheetData>')).rejects.toEqual(large);
  });

  test('what is in a sheet beside its cells are elements of the file', async () => {
    const merged = (count: number): Uint8Array => xlsx(`${numbers(1)}<mergeCells>${times(count, (i) => `<mergeCell ref="A${2 * i + 1}:B${2 * i + 1}"/>`)}</mergeCells>`);
    setLimits({ elements: 300 });
    await expect(sheets.read(merged(10), { name: 'x.xlsx' })).resolves.toBeDefined();
    await expect(sheets.read(merged(300), { name: 'x.xlsx' })).rejects.toEqual(large);
  });
});

describe('elements', () => {
  test('are counted over all parts of a file', async () => {
    const file = (count: number): Uint8Array => docx(
      `${p()}<w:sectPr>${['default', 'first', 'even'].slice(0, count).map((type, i) => `<w:headerReference w:type="${type}" r:id="h${i}"/>`).join('')}</w:sectPr>`,
      ...Array.from({ length: count }, (_, i) => ({ name: `word/header${i}.xml`, type: `${OOXML}.wordprocessingml.header+xml`, rel: 'header', id: `h${i}`, data: `<w:hdr ${NAMESPACES}>${'<w:p/>'.repeat(100)}</w:hdr>` })),
    );
    setLimits({ elements: 280 });
    await expect(word.read(file(2), { name: 'x.docx' })).resolves.toBeDefined();
    await expect(word.read(file(3), { name: 'x.docx' })).rejects.toEqual(large);
  });

  test('a document with more of them than it may have is shown as far as that to whoever only looks', async () => {
    setLimits({ elements: 1000 });
    const data = docx(p().repeat(2000)), { document, told } = await looked((options) => word.read(data, { name: 'x.docx', ...options }));
    expect(told).toBe(1);
    expect(document.body.blocks.length).toBeGreaterThan(200);
    expect(document.body.blocks.length).toBeLessThan(1000);
  });

  test('presentations have the same, and paragraphs of formats without elements count as such', async () => {
    setLimits({ elements: 1000 });
    await expect(slides.read(pptx(shape(RECT, INK).repeat(500)), { name: 'x.pptx' })).rejects.toEqual(large);
    await expect(word.read(odf('text', '<text:p/>'.repeat(1001)), { name: 'x.odt' })).rejects.toEqual(large);
    await expect(word.read(bytes(`{\\rtf1 ${'\\par '.repeat(1001)}}`), { name: 'x.rtf' })).rejects.toEqual(large);
    const old = await word.write(await word.read(bytes(`{\\rtf1 ${'\\par '.repeat(900)}}`), { name: 'x.rtf' }), 'doc');
    await expect(word.read(old, { name: 'x.doc' })).resolves.toBeDefined();
    setLimits({ elements: 500 });
    await expect(word.read(old, { name: 'x.doc' })).rejects.toEqual(large);
  });

  test('attributes without number count as well', async () => {
    setLimits({ elements: 1000 });
    await expect(word.read(docx(`<w:p ${times(20_000, (i) => `a${i}="" `)}/>`), { name: 'x.docx' })).rejects.toEqual(large);
  });
});

describe('what a file unpacks to', () => {
  const sheet = xlsx(numbers(40_000));
  const pictures = docx(`${p()}${picture('a')}${picture('b')}`, ...['a', 'b'].map((id) => ({ name: `word/media/${id}.bmp`, type: 'image/bmp', rel: 'image', id, data: new Uint8Array(1e6) })));

  test('a sheet or a picture that is more than there is room for is not left out, for saving the file would take it away', async () => {
    setLimits({ unpacked: 1.5e6 });
    await expect(sheets.read(sheet, { name: 'x.xlsx' })).rejects.toEqual(large);
    await expect(word.read(pictures, { name: 'x.docx' })).rejects.toEqual(large);
    setLimits({ unpacked: 1e7 });
    await expect(sheets.read(sheet, { name: 'x.xlsx' })).resolves.toBeDefined();
    await expect(word.read(pictures, { name: 'x.docx' })).resolves.toBeDefined();
  });

  test('whoever only looks has the rest, and is told once', async () => {
    setLimits({ unpacked: 1.5e6 });
    const text = await looked((options) => word.read(pictures, { name: 'x.docx', ...options }));
    expect([text.document.body.blocks.length, text.told]).toEqual([3, 1]);
    expect((await looked((options) => sheets.read(sheet, { name: 'x.xlsx', ...options }))).told).toBe(1);
  });
});
