import { expect, test } from 'vitest';
import { attribute, child, decodeXml, elements, parseXml, serialize, textContent, writeXml, xml, XmlError } from './xml.ts';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

test('names get this library’s prefixes, whatever the file calls them', () => {
  const usual = parseXml(`<w:p xmlns:w="${W}" w:id="1"><w:r/></w:p>`);
  expect(usual).toEqual({ name: 'w:p', attributes: { 'w:id': '1' }, children: [{ name: 'w:r', attributes: {}, children: [] }] });
  expect(parseXml(`<ns0:p xmlns:ns0="${W}" ns0:id="1"><ns0:r/></ns0:p>`)).toEqual(usual);
  expect(parseXml(`<p xmlns="${W}" xmlns:q="${W}" q:id="1"><r/></p>`)).toEqual(usual);
  expect(parseXml('<w:p xmlns:w="http://purl.oclc.org/ooxml/wordprocessingml/main" w:id="1"><w:r/></w:p>')).toEqual(usual);
});

test('an unknown namespace stays declared, and never passes for a known one', () => {
  const root = parseXml('<w:p xmlns:w="urn:other"><q:r xmlns:q="urn:q"/></w:p>');
  expect(root.name).toBe('w_:p');
  expect(serialize(root)).toBe('<w_:p xmlns:w_="urn:other"><q:r xmlns:q="urn:q"/></w_:p>');
  expect(parseXml(serialize(root))).toEqual(root);
});

test('a namespace declared inside an element ends with it', () => {
  const root = parseXml(`<a><b xmlns="${W}"/><b/></a>`);
  expect([...elements(root)].map((element) => element.name)).toEqual(['w:b', 'b']);
});

test('text: entities, CDATA, comments and whitespace', () => {
  const root = parseXml('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY me "Eve">]><!-- c --><a b="&quot;&#x41;"> x &lt; &amp;amp; <!-- c --><![CDATA[<&amp;>]]>&me;\r\n</a>');
  expect(textContent(root)).toBe(' x < &amp; <&amp;>Eve\n');
  expect(attribute(root, 'b')).toBe('"A');
});

test('quotes and angle brackets in attributes do not end the tag', () => {
  expect(parseXml(`<a b='"x">' c = "'/>" />`).attributes).toEqual({ b: '"x">', c: "'/>" });
});

test('damage is an error', () => {
  for (const bad of ['', 'x', '<a>', '<a', '<a b>', '<a b=c/>', '</a>', '<a><b></a>', '<!-- ']) expect(() => parseXml(bad), bad).toThrow(XmlError);
});

test('encodings', () => {
  const utf16 = new Uint8Array(new Uint16Array([0xfeff, ...'<a>é</a>'].map((c) => (typeof c === 'number' ? c : c.charCodeAt(0)))).buffer);
  expect(decodeXml(utf16)).toBe('<a>é</a>');
  const latin = new Uint8Array([...'<?xml version="1.0" encoding="windows-1252"?><a>'].map((c) => c.charCodeAt(0)).concat(0x80, 0x3c, 0x2f, 0x61, 0x3e));
  expect(textContent(parseXml(latin))).toBe('€');
});

test('building and writing', () => {
  const root = xml('x:row', { r: 1, hidden: true, s: undefined }, [xml('x:c', { 'r:id': 'a"<b' }, 'x & y\r'), null, false], { raw: '<x14:q a14:z="1"/>' });
  const text = writeXml(root, { prefix: 'x', declaration: false });
  expect(text).toMatch(/^<row xmlns="[^"]+" xmlns:r="[^"]+" xmlns:x14="[^"]+" xmlns:a14="[^"]+" r="1" hidden="1"><c r:id="a&quot;&lt;b">x &amp; y&#13;<\/c><x14:q a14:z="1"\/><\/row>$/);
  const back = parseXml(text);
  expect(child(back, 'x:c')?.attributes['r:id']).toBe('a"<b');
  expect(child(back, 'x14:q')?.attributes['a14:z']).toBe('1');
  expect(textContent(child(back, 'x:c'))).toBe('x & y\r');
});

test('characters XML cannot hold are dropped, surrogate pairs are kept', () => {
  expect(serialize(xml('a', null, 'a\0b\ud800c😀'))).toBe('<a>abc😀</a>');
});
