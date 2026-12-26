import { expect, test } from 'vitest';
import { readZip, writeZip } from '../../core/package/zip.ts';
import { isParagraph } from '../../core/text/text.ts';
import { html } from '../../core/html/write.ts';
import { createDocument, read, write, type WordDocument } from '../index.ts';
import { PictureFiles } from './pictures.ts';
import { Classes } from './styles.ts';
import { Pages } from './xhtml.ts';

const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==';
const page = (html: string): Promise<WordDocument> => read(new TextEncoder().encode(`<!DOCTYPE html><html lang="de"><title>Buch</title>${html}</html>`));
const filesOf = (data: Uint8Array): Map<string, string> => new Map([...readZip(data)].map(([name, entry]) => [name, new TextDecoder().decode(entry.read())]));
const textOf = async (document: WordDocument): Promise<string> => new TextDecoder().decode(await write(document, 'txt')).trim();
const written = async (document: WordDocument, options?: object): Promise<Map<string, string>> => filesOf(await write(document, 'epub', options));
const zip = (files: Record<string, string>): Uint8Array => writeZip(Object.entries(files).map(([name, text]) => ({ name, data: new TextEncoder().encode(text) })));

test('a chapter for each heading of the highest level, and a table of contents of all of them', async () => {
  const files = await written(await page('<h1>One</h1><p>first</p><h2>One a</h2><p>second</p><h1>Two</h1><p>third</p>'));
  expect([...files.keys()].slice(0, 2)).toEqual(['mimetype', 'META-INF/container.xml']);
  expect([...files.keys()].filter((name) => name.includes('chapter'))).toEqual(['EPUB/chapter1.xhtml', 'EPUB/chapter2.xhtml']);
  expect(files.get('EPUB/chapter2.xhtml')).toMatch(/<title>Two<\/title>[^]*<h1[^>]*>Two<\/h1>[^]*third/);
  expect(files.get('EPUB/nav.xhtml')).toMatch(/<ol><li><a href="chapter1.xhtml#\w+">One<\/a><ol><li><a href="chapter1.xhtml#\w+">One a<\/a><\/li><\/ol><\/li><li><a href="chapter2.xhtml#\w+">Two</);
  expect(files.get('EPUB/package.opf')).toMatch(/<dc:title>Buch<\/dc:title><dc:language>de<\/dc:language>/);
});

test('links find the chapter that they lead to, and those that lead nowhere are text', async () => {
  const files = await written(await page('<h1>One</h1><p><a href="#there">go</a> <a href="#nowhere">lost</a> <a href="other.docx">beside</a> <a href="https://example.com/a b">out</a></p><h1>Two</h1><p id="there">here</p>'));
  const first = files.get('EPUB/chapter1.xhtml')!;
  expect(first).toContain('<a href="chapter2.xhtml#there"');
  expect(first).toContain('href="https://example.com/a%20b"');
  expect(first.match(/<a /g)).toHaveLength(2);
  expect(files.get('EPUB/chapter2.xhtml')).toContain('id="there"');
});

test('looks are in the style sheet, in lengths that go with the size of the text', async () => {
  const files = await written(await page('<style>body { font-size: 10pt }</style><p>o</p><p style="margin: 0 5pt; color: #ff0000">a</p><p style="margin: 0 5pt; color: #ff0000">b</p><p>c</p>')), chapter = files.get('EPUB/chapter1.xhtml')!, name = /<p class="(\w+)">a/.exec(chapter)?.[1];
  expect(chapter).not.toContain('style="');
  expect(chapter).toContain(`<p class="${name}">b`);
  expect(files.get('EPUB/style.css')).toMatch(new RegExp(`\\.${name} \\{ [^}]*color: #ff0000[^}]*0\\.5rem`));
});

test('what books may not have is said in another way: the direction in styles, lists in a line of text', async () => {
  const files = await written(await page('<p>a</p><p dir="rtl">\u05d0</p>')), chapter = files.get('EPUB/chapter1.xhtml')!;
  expect(chapter).toMatch(/<p [^>]*dir="rtl"[^>]*>\u05d0/);
  expect(files.get('EPUB/style.css')).not.toContain('direction');
  const pages = new Pages([], new Classes(12), new PictureFiles({}, undefined)), list = html('ul', null, html('li', null, 'x')), { text } = pages.write({ name: 'a.xhtml', nodes: [html('h2', null, 'a', html('span', { style: 'float: left' }, list)), html('p', null, html('span', null, 'b'))] }, '', 'en', false);
  expect(text).toMatch(/<div id="heading1" role="heading" aria-level="2">a<div class="s1"><ul><li>x<\/li><\/ul><\/div><\/div>\s*<p><span>b<\/span><\/p>/);
});

test('notes are at the end of their chapter, and are counted on', async () => {
  const note = (id: string): string => `<sup><a href="#${id}">x</a></sup>`, list = '<section role="doc-endnotes"><ol><li id="n1">first note</li><li id="n2">second note</li></ol></section>';
  const files = await written(await page(`<h1>One</h1><p>a${note('n1')}</p><h1>Two</h1><p>b${note('n2')}</p>${list}`)), second = files.get('EPUB/chapter2.xhtml')!;
  expect(files.get('EPUB/chapter1.xhtml')).toContain('first note');
  expect(second).toMatch(/epub:type="noteref"[^>]*>ii<\/a>/);
  expect(second).toMatch(/<ol type="i" start="2"><li id="\w+"><p[^>]*>second note/);
});

test('pictures are files, and the first is the cover if there is no text before it', async () => {
  const picture = `<img alt="A dot" src="data:image/png;base64,${PIXEL}">`, files = await written(await page(`<p>${picture}</p><h1>One</h1><p>${picture}</p>`));
  expect([...files.keys()].filter((name) => name.includes('images/'))).toEqual(['EPUB/images/1.png']);
  expect(files.get('EPUB/chapter1.xhtml')).toContain('<img src="images/1.png" alt="A dot"');
  expect(files.get('EPUB/package.opf')).toContain('media-type="image/png" properties="cover-image"');
  expect((await written(await page(`<p>Text ${picture}</p>`))).get('EPUB/package.opf')).not.toContain('cover-image');
});

test('hidden text is not in the book, and that is said', async () => {
  const told: string[] = [], onWarning = ({ message }: { readonly message: string }): number => told.push(message);
  const files = await written(await page('<p>seen <span style="mso-hide: all">unseen</span></p>'), { onWarning });
  expect(files.get('EPUB/chapter1.xhtml')).toMatch(/seen/);
  expect(files.get('EPUB/chapter1.xhtml')).not.toContain('unseen');
  expect(told.join()).toContain('Hidden text');
});

test('the same document is the same book, and one that was read keeps its name', async () => {
  const document = createDocument('Hello'), idOf = (files: Map<string, string>) => /<dc:identifier[^>]*>([^<]*)/.exec(files.get('EPUB/package.opf')!)![1];
  expect(idOf(await written(document))).toBe(idOf(await written(document)));
  expect(idOf(await written(document))).toMatch(/^urn:uuid:[\da-f]{8}-[\da-f]{4}-5/);
  expect(idOf(await written({ ...document, properties: { custom: { identifier: 'isbn:1' } } }))).toBe('isbn:1');
});

const BOOK = {
  mimetype: 'application/epub+zip',
  'META-INF/container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="O E/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  'O E/book.opf': `<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Tales</dc:title><dc:creator>A</dc:creator><dc:creator>B</dc:creator><dc:language>en</dc:language><dc:identifier>x1</dc:identifier></metadata>
    <manifest><item id="a" href="text/a%201.xhtml" media-type="application/xhtml+xml"/><item id="b" href="text/b.xhtml" media-type="application/xhtml+xml"/><item id="s" href="s.css" media-type="text/css"/><item id="n" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest>
    <spine toc="n"><itemref idref="a"/><itemref idref="b"/></spine></package>`,
  'O E/s.css': 'p { color: #00ff00 }',
  'O E/toc.ncx': '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint><content src="text/b.xhtml#c"/></navPoint></navMap></ncx>',
  'O E/text/a 1.xhtml': '<html xmlns="http://www.w3.org/1999/xhtml"><head><title/><link rel="stylesheet" href="../s.css"/></head><body><p><a id="x"/>first <a href="b.xhtml#x">on</a></p></body></html>',
  'O E/text/b.xhtml': '<html xmlns="http://www.w3.org/1999/xhtml"><head><style>p { color: #0000ff }</style></head><body><p id="c">A chapter</p><p id="x">second</p></body></html>',
};

test('the pages of a book become one document, in the order in which they are read, each with its own styles', async () => {
  const document = await read(zip(BOOK));
  expect(await textOf(document)).toMatch(/^first on\s+A chapter\s+second$/);
  expect(document.properties).toMatchObject({ title: 'Tales', author: 'A, B', language: 'en', custom: { identifier: 'x1' } });
  const [first, second, third] = document.body.blocks.filter(isParagraph);
  expect(second!.props).toMatchObject({ style: 'Heading1', pageBreakBefore: true });
  expect(JSON.stringify(first)).toContain('00FF00');
  expect(JSON.stringify(first)).not.toContain('0000FF');
  expect(JSON.stringify(third)).toContain('0000FF');
  // Both pages have a place called x, and the link leads to the one it means.
  const target = /"anchor":"([^"]+)"/.exec(JSON.stringify(first))?.[1];
  expect(target).toBeTruthy();
  expect(third!.content.some(({ embed }) => embed?.type === 'bookmarkStart' && JSON.stringify(embed).includes(`"${target}"`))).toBe(true);
});

test('a book that is encrypted says so', async () => {
  const encryption = '<encryption xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:CipherData><enc:CipherReference URI="O%20E/text/b.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>';
  await expect(read(zip({ ...BOOK, 'META-INF/encryption.xml': encryption }))).rejects.toThrow('protected against copying');
});

test('what is written is read again', async () => {
  const text = '<h1>One</h1><p>a <b>bold</b> word</p><ol><li>x</li><li>y</li></ol><h1>Two</h1><table><tr><td>1</td><td>2</td></tr></table><p>end</p>';
  const document = await page(text), again = await read(await write(document, 'epub'));
  expect(await textOf(again)).toBe(await textOf(document));
  expect(again.body.blocks.map(({ type }) => type)).toEqual(document.body.blocks.map(({ type }) => type));
});
