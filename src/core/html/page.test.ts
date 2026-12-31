import { expect, test } from 'vitest';
import { child, textContent, xml } from '../package/xml.ts';
import { openPage } from './page.ts';
import { writeHtml } from './write.ts';

const bytes = (text: string): Uint8Array => Uint8Array.from(text, (character) => character.charCodeAt(0));
const textOf = (source: string | Uint8Array): string => textContent(child(openPage(source).root, 'body')).trim();

const MHT = `MIME-Version: 1.0
Content-Type: multipart/related;
\tboundary="----=_a"; type="text/html"

This is a web archive.

------=_a
Content-Location: file:///C:/x/doc.htm
Content-Transfer-Encoding: quoted-printable
Content-Type: text/html; charset="us-ascii"

<html><body><p class=3DMsoNormal>Caf&eacute; =
1</p><img src=3D"doc_files/a%20b.png"></body></html>

------=_a
Content-Location: file:///C:/x/doc_files/a%20b.png
Content-ID: <pic@x>
Content-Transfer-Encoding: base64
Content-Type: image/png

AQID

------=_a--
`;

test('a web archive with its pictures', () => {
  for (const source of [MHT, MHT.replaceAll('\n', '\r\n')]) {
    const page = openPage(bytes(source));
    expect(textContent(child(page.root, 'body')).trim()).toBe('Café 1');
    expect(page.resource('doc_files/a%20b.png')).toMatchObject({ type: 'image/png', data: new Uint8Array([1, 2, 3]) });
    expect(page.resource('cid:pic@x')?.type).toBe('image/png');
    expect(page.resource('other.png')).toBeUndefined();
  }
});

test('a mail with long folded headers', () => {
  const folded = `DKIM-Signature: a=1;\n${`${' '.repeat(40)}b=${'c'.repeat(20)}\n`.repeat(20)}`;
  expect(textOf(bytes(`${folded}Content-Type: text/html\n\n<b>x</b>`))).toBe('x');
  expect(textOf(bytes(`${folded}Subject: s\n\n<b>x</b>`))).toContain('x'); // says nowhere what it is
});

test('a child of an archive has its own encoding and resolves only included resources relative to its location', () => {
  const source = MHT.replace('------=_a--', `------=_a
Content-Location: file:///C:/x/doc_files/sheet.htm
Content-Type: text/html; charset=windows-1251

<p>\xcf\xf0<![if supportMisalignedColumns]>extra<![endif]></p>

------=_a--`);
  for (const prefix of ['file:///C:/x/', 'https://example.org/x/', '']) {
    const page = openPage(bytes(source.replaceAll('file:///C:/x/', prefix)), [], ['supportMisalignedColumns']);
    const childPage = page.subpage?.('doc_files/sheet.htm');
    expect(textContent(childPage!.root).trim()).toBe('Пр');
    expect(childPage!.resource('./a%20b.png')?.data).toEqual(new Uint8Array([1, 2, 3]));
    expect(childPage!.resource('cid:pic@x')?.type).toBe('image/png');
    expect(childPage!.resource('https://example.com/external.png')).toBeUndefined();
    expect(page.subpage?.('https://example.com/external.htm')).toBeUndefined();
    expect(page.subpage?.('doc_files/a%20b.png')).toBeUndefined();
  }
});

test('conditions that are wanted, open ones and many', () => {
  const page = (text: string): string => textContent(child(openPage(text, ['supportFields']).root, 'body')).trim();
  expect(page('a<!--[if supportFields]>b<![endif]-->c<!--[if gte mso 9]>d<![endif]-->e')).toBe('abce');
  expect(page(`a${'<!--[if supportFields]>'.repeat(20_000)}`)).toBe('a');
});

test('data addresses', () => {
  const { resource } = openPage('');
  expect(resource('data:image/gif;base64,AQID')).toEqual({ type: 'image/gif', data: new Uint8Array([1, 2, 3]) });
  expect(resource('data:image/svg+xml;utf8,%3Csvg/>')).toEqual({ type: 'image/svg+xml', data: bytes('<svg/>') });
});

test('the encoding a page declares', () => {
  expect(textOf(bytes('<meta http-equiv=Content-Type content="text/html; charset=windows-1251"><p>\xcf\xf0'))).toBe('Пр');
  expect(textOf(bytes('<meta charset=utf-8><p>\xc3\xa9'))).toBe('é');
  expect(textOf(bytes('<p>caf\xe9'))).toBe('café');
});

test('the lines the clipboard of Windows puts first', () => {
  expect(textOf('Version:1.0\r\nStartHTML:0000000105\r\n<html><body><!--StartFragment--><b>x</b><!--EndFragment--></body></html>')).toBe('x');
});

test('writing', () => {
  expect(writeHtml(xml('p', { title: 'a "b" <c>', hidden: '' }, 'x\u00a0& <y>', xml('br'), xml('img', { alt: '' }), xml('style', null, 'a > b {}')))).toBe(
    '<p title="a &quot;b&quot; &lt;c&gt;" hidden>x&nbsp;&amp; &lt;y&gt;<br><img alt=""><style>a > b {}</style></p>');
});

test('what is too much for one text is said to be', () => {
  const raw = 'x'.repeat(2 ** 20);
  expect(() => writeHtml({ name: 'p', attributes: {}, children: Array.from({ length: 300 }, () => ({ raw })) })).toThrow('too much for a file');
});
