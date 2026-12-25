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
