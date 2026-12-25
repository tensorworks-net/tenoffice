// What we write for pages is harmless in one, whatever the document says. test/harmless.browser.ts opens such output of
// whole documents in Chromium and sees what runs or is fetched; here are the ways that were open once.
import { expect, test } from 'vitest';
import type { Picture } from '../src/core/drawing/model.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { toPdf } from '../src/core/paint/pdf.ts';
import { latin } from '../src/core/paint/pdf/testing.ts';
import type { Page } from '../src/core/paint/scene.ts';
import { toSvg } from '../src/core/paint/svg.ts';
import { paragraph, run } from '../src/core/text/text.ts';
import { createWorkbook, write as writeSheets } from '../src/sheets/index.ts';
import { createDocument, write as writeWord, type InlineDrawing, type WordDocument } from '../src/word/index.ts';
import { type WriteHtmlOptions, write as writeHtml } from '../src/word/html/write.ts';

const BAD = `"><script>ran(1)</script>' onerror=ran(1) x='`, LINKS = ['javascript:ran(1)', ' java\nscript:ran(1)', 'data:text/html,<script>ran(1)</script>', 'file:///etc/passwd', '\\\\server\\share'];
const text = (data: Uint8Array): string => new TextDecoder().decode(data);
const html = async (document: WordDocument, options?: WriteHtmlOptions): Promise<string> => text(await writeHtml(document, options));
// The tags of a page with their attributes; what is in the text or in a value does no harm.
const tagsOf = (page: string): string[] => [...page.replace(/<style[^>]*>[^]*?<\/style>/g, '').matchAll(/<\/?([a-z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>/gi)].map(([, name = '', attributes = '']) => `${name}${attributes.replace(/="[^"]*"/g, '')}`);

const picture = (image: Picture['image']): InlineDrawing => ({ type: 'drawing', drawing: { type: 'picture', id: '1', name: BAD, description: BAD, frame: { x: 0, y: 0, width: 10, height: 10 }, image } }) as unknown as InlineDrawing;

test('markup in texts, names and properties is text', async () => {
  const document = createDocument([paragraph([run(BAD, { font: { latin: BAD }, link: { url: `https://a.example/${BAD}`, tooltip: BAD } })], { style: BAD })], {
    styles: { [BAD]: { type: 'paragraph', name: BAD, character: { font: { latin: `x\n;background:url(//elsewhere.test/a)` } } } }, properties: { title: `</title>${BAD}`, author: BAD }, settings: { ...createDocument().settings, themeLanguages: { latin: BAD } },
  });
  const workbook = createWorkbook({ sheets: [{ name: 'x', rows: [[{ value: BAD, format: { font: { font: { latin: BAD } }, number: `"${BAD}"0` } }]] }] });
  for (const page of [await html(document), text(await writeSheets({ ...workbook, sheets: workbook.sheets.map((sheet) => ({ ...sheet, name: BAD })) }, 'html'))]) {
    expect(tagsOf(page).filter((tag) => /^script|\bon\w+/i.test(tag))).toEqual([]);
    expect(page).not.toMatch(/url\(/); // a font is a string with quotation marks, whatever it is called
    expect(page).toContain('&lt;script');
  }
});

test('links that would run or open something are left out, in HTML, SVG and PDF', async () => {
  for (const url of LINKS) {
    expect(await html(createDocument([paragraph([run('x', { link: { url } })])]))).not.toContain('href');
    const page: Page = { width: 100, height: 100, scene: [{ type: 'group', items: [], link: { url, bounds: { x: 0, y: 0, width: 9, height: 9 } } }] };
    expect(toSvg(page, { images: new Map(), fonts: fixedFonts() })).not.toContain('href');
    expect(latin(toPdf([page]))).not.toMatch(/\/URI|\/Launch|\/JavaScript/);
  }
});

test('a picture that is elsewhere is not fetched, unless the application says so', async () => {
  const address = 'https://elsewhere.test/x.png', document = createDocument([paragraph([{ embed: picture({ type: 'image', url: address } as Picture['image']), props: {} }])]), warnings: string[] = [];
  const page = await html(document, { onWarning: ({ message }) => warnings.push(message) });
  expect(page).toContain(`data-src="${address}"`);
  expect(page).not.toMatch(/\ssrc=/);
  expect(warnings).toHaveLength(1);
  expect(await html(document, { linked: true })).toContain(` src="${address}"`);
  expect(await html(createDocument([paragraph([{ embed: picture({ type: 'image', url: 'javascript:ran(1)' } as Picture['image']), props: {} }])]), { linked: true })).not.toMatch(/\ssrc=/);
});

test('macros of a document do not come along into the kinds of file that have none', async () => {
  const kept = { format: 'docx', parts: { '/word/vbaProject.bin': { type: 'application/vnd.ms-office.vbaProject', data: new Uint8Array(20), from: { source: '/word/document.xml', id: 'v1', type: 'http://schemas.microsoft.com/office/2006/relationships/vbaProject' } } } };
  const document: WordDocument = { ...createDocument('x'), kept };
  expect(latin(await writeWord(document, 'docm'))).toContain('vbaProject.bin');
  expect(latin(await writeWord(document, 'docx'))).not.toContain('vbaProject.bin');
});
