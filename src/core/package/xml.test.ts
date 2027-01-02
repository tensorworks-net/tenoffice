import { expect, test } from 'vitest';
import { TooLarge } from '../error.ts';
import { LIMITS, setLimits } from '../limits.ts';
import { attribute, child, decodePieces, decodeXml, elements, fragmentWithin, parseXml, scanXml, serialize, textContent, writeXml, xml, XmlError } from './xml.ts';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

test('names get this library’s prefixes, whatever the file calls them', () => {
  const usual = parseXml(`<w:p xmlns:w="${W}" w:id="1"><w:r/></w:p>`);
  expect(usual).toEqual({ name: 'w:p', attributes: { 'w:id': '1' }, children: [{ name: 'w:r', attributes: {}, children: [] }] });
  expect(parseXml(`<ns0:p xmlns:ns0="${W}" ns0:id="1"><ns0:r/></ns0:p>`)).toEqual(usual);
  expect(parseXml(`<p xmlns="${W}" xmlns:q="${W}" q:id="1"><r/></p>`)).toEqual(usual);
  expect(parseXml('<w:p xmlns:w="http://purl.oclc.org/ooxml/wordprocessingml/main" w:id="1"><w:r/></w:p>')).toEqual(usual);
});

test('short attributes stay unqualified across declarations, pieces and escaped values', () => {
  const input = `<p N="Name" x='&amp;' V="1&lt;2" q:x="q" xmlns:q="${W}" xmlns="${W}" v = '3'/>`;
  const expected = { name: 'w:p', attributes: { N: 'Name', x: '&', V: '1<2', 'w:x': 'q', v: '3' }, children: [] };
  expect(parseXml(input)).toEqual(expected);
  expect(parseXml([...input], { ownStrings: 'shared' })).toEqual(expected);
  expect(() => parseXml('<p N="Name" V=1/>')).toThrow(XmlError);
});

test('finishing XML subtrees early keeps namespace declarations and qualified attributes on the root', () => {
  for (const node of [
    xml('w:p', null, xml('w:t', null, 'plain text with w: in it')),
    xml('w:p', { 'w:id': 7 }, xml('a:r', { 'r:id': 'rId2' })),
    xml('w:p', null, xml('mc:Choice', { Requires: 'w14' }, xml('w14:checkbox'))),
    parseXml('<w:p xmlns:w="' + W + '"><q:item xmlns:q="urn:unknown"/></w:p>'),
  ]) {
    const original = writeXml(xml('w:doc', null, node), { prefix: 'w' });
    const compact = writeXml(xml('w:doc', null, fragmentWithin('w', node)), { prefix: 'w' });
    expect(compact).toEqual(original);
  }
});

test('an unknown namespace stays declared, and never passes for a known one', () => {
  const root = parseXml('<w:p xmlns:w="urn:other"><q:r xmlns:q="urn:q"/></w:p>');
  expect(root.name).toBe('w_:p');
  expect(serialize(root)).toBe('<w_:p xmlns:w_="urn:other"><q:r xmlns:q="urn:q"/></w_:p>');
  const none = '<a xmlns="urn:a"><b xmlns=""/></a>';
  expect(serialize(parseXml(none))).toBe(none);
  expect(parseXml(serialize(root))).toEqual(root);
});

test('a namespace declared inside an element ends with it', () => {
  const root = parseXml(`<a><b xmlns="${W}"/><b/></a>`);
  expect([...elements(root)].map((element) => element.name)).toEqual(['w:b', 'b']);
});

test('text: entities, CDATA, comments and whitespace', () => {
  const root = parseXml('<?xml version="1.0"?><!-- c --><a b="&quot;&#x41;"> x &lt; &amp;amp; <!-- c --><![CDATA[<&amp;>]]>&me;\r\n</a>');
  expect(textContent(root)).toBe(' x < &amp; <&amp;>&me;\n');
  expect(attribute(root, 'b')).toBe('"A');
});

test('quotes and angle brackets in attributes do not end the tag', () => {
  expect(parseXml(`<a b='"x">' c = "'/>" />`).attributes).toEqual({ b: '"x">', c: "'/>" });
});

test('damage is an error', () => {
  for (const bad of ['', 'x', '<a>', '<a', '<a b>', '<a b=c/>', '</a>', '<a><b></a>', '<!-- ']) expect(() => parseXml(bad), bad).toThrow(XmlError);
});

test('damage after the root element does not matter', () => {
  for (const end of ['</a>', 'orksheet>', '\0\0', '<', '<b']) expect(parseXml(`<a><b/></a>${end}`).children).toHaveLength(1);
});

test('white space in attributes is spaces, unless it is written as references', () => {
  expect(parseXml('<a b="1\r\n2\t3&#10;4"/>').attributes['b']).toBe('1 2 3\n4');
});

test('declarations count for the whole tag, wherever they are in it, and for nothing after it', () => {
  const root = parseXml(`<a><q:b q:c="1" xmlns:q="${W}" d='2'/><q:b/></a>`);
  expect(serialize(root)).toBe('<a><w:b w:c="1" d="2"/><q:b/></a>');
});

test('entities that a document defines stand for nothing', () => {
  const root = parseXml('<!DOCTYPE a [<!ENTITY e "ha"><!ENTITY f "&e;&e;"><!ENTITY x SYSTEM "file:///etc/passwd">]><a b="&e;">&f;&x;</a>');
  expect([textContent(root), attribute(root, 'b')]).toEqual(['&f;&x;', '&e;']);
});

test('what cannot be meant: endless nesting, namespaces without number, more elements than there is room for, markup without an end', () => {
  expect(() => parseXml('<a>'.repeat(100_000))).toThrow(/too deep/);
  expect(() => parseXml(`<a ${Array.from({ length: 5000 }, (_, i) => `xmlns:n${i}="${i}"`).join(' ')}/>`)).toThrow(/namespaces/);
  setLimits({ elements: 100 });
  try {
    expect(() => parseXml(`<a>${'<b/>'.repeat(100)}</a>`)).toThrow(/elements/);
    expect(() => parseXml(`<a>${'<b/>'.repeat(100)}</a>`, { ownStrings: 'shared' })).toThrow(/elements/);
    let rows = 0;
    parseXml(`<a>${'<b><c/></b>'.repeat(100)}</a>`, { isPiece: (name) => name === 'b', take: () => { rows++; } });
    expect(rows).toBe(100);                // those that are handed over are not in the tree
  } finally { setLimits(LIMITS); }
  for (const start of ['<!DOCTYPE a', '<!DOCTYPE a [', '<!DOCTYPE a "', '<!DOCTYPE a [<!--', '<!', '<?xml']) expect(() => parseXml(start), start).toThrow(XmlError);
});

test('a document type may hold anything', () => {
  const root = parseXml('<!DOCTYPE a PUBLIC "-//x>" "y" [<!-- ]> \' --><!ENTITY f \'"]>\'><!ELEMENT a (#PCDATA)>]><a>f</a>');
  expect(textContent(root)).toBe('f');
});

test('references', () => {
  expect(textContent(parseXml('<a>&lt;&amp;lt;&#65;&#x1F600;&#xFFFFFFFF; &nbsp;&&amp;; a&b &amp</a>'))).toBe('<&lt;A\u{1f600}\ufffd &nbsp;&&; a&b &amp');
});

test('end tags with other names, with more in them, or cut off at the end', () => {
  expect(serialize(parseXml('<a><b>1</b></a'))).toBe('<a><b>1</b></a>');
  expect(() => parseXml('<a><b>1</b')).toThrow(/not closed/);
  expect(serialize(parseXml('<abc><d></x >1</d\n><e></eeee></abc>'))).toBe('<abc><d/>1</abc>');
});

test('encodings', () => {
  const utf16 = new Uint8Array(new Uint16Array([0xfeff, ...'<a>é</a>'].map((c) => (typeof c === 'number' ? c : c.charCodeAt(0)))).buffer);
  expect(decodeXml(utf16)).toBe('<a>é</a>');
  const latin = new Uint8Array([...'<?xml version="1.0" encoding="windows-1252"?><a>'].map((c) => c.charCodeAt(0)).concat(0x80, 0x3c, 0x2f, 0x61, 0x3e));
  expect(textContent(parseXml(latin))).toBe('€');
});

// All that is called back, or the error.
function events(document: string | Iterable<string>): string[] {
  const out: string[] = [];
  try {
    scanXml(document, { open: (name, attributes) => out.push(`<${name} ${JSON.stringify(attributes)}`), close: (name) => out.push(`>${name}`), text: (text) => out.push(text) });
  } catch (error) {
    if (!(error instanceof XmlError)) throw error;
    out.push(error.message);
  }
  return out;
}

test('a document in pieces is the same, wherever it is cut', () => {
  const documents = [
    `<?xml version="1.0"?><!DOCTYPE a [<!ENTITY me "<Eve>">]><!-- <a> <b --><a b="&quot;<x>" c = '>'> x &lt; <!-- c<d --><![CDATA[<&amp;]]]>]]>&me;\r\n<b xmlns="${W}" xmlns:q="urn:q" q:d="1"><c/ ></b ></a>`,
    `<a><q:b q:c="<1" xmlns:q="${W}" d='2'/><q:b/></x\n>`, '<abc><d></x >1</d\n><e></eeee></abc>junk<', '<a><b>1</b></a',
    '', 'x', '<a', '<a b', '<a b=', '<a b=c/>', '<a b="<c', '</a>', '<a><b></a>', '<a><!-- <b> ', '<a><![CDATA[<', '<!DOCTYPE a [<!--', '<!', '<?xml', '<a>text',
  ];
  for (const document of documents) {
    const whole = events(document);
    for (let size = 1; size < 12; size++) expect(events(document.match(new RegExp(`[^]{1,${size}}`, 'g')) ?? []), `${document} by ${size}`).toEqual(whole);
    for (let at = 0; at <= document.length; at++) expect(events([document.slice(0, at), '', document.slice(at)]), `${document} at ${at}`).toEqual(whole);
  }
});

test('something long in many pieces is not gone through again with each', () => {
  function* pieces() { yield '<a><![CDATA['; for (let i = 0; i < 20_000; i++) yield '<'.repeat(1000); yield ']]></a>'; }
  const start = performance.now();
  expect(textContent(parseXml(pieces()))).toHaveLength(20_000_000);
  expect(performance.now() - start).toBeLessThan(10_000); // it takes a tenth of a second, or many minutes
});

test('encodings in pieces', () => {
  const bytes = new TextEncoder().encode(`<?xml version="1.0" encoding="utf-8"?>${' '.repeat(100)}<a>é€😀\ufeff</a>`), wide = new Uint8Array(new Uint16Array([...'\ufeff<a>é€</a>'].map((c) => c.charCodeAt(0))).buffer);
  for (let at = 100; at < bytes.length; at++) expect(textContent(parseXml(decodePieces([bytes.subarray(0, at), bytes.subarray(at)])))).toBe('é€😀\ufeff');
  expect(textContent(parseXml(decodePieces([wide.subarray(0, 9), wide.subarray(9)])))).toBe('é€');
  expect([...decodePieces([])]).toEqual([]);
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

test('the default namespace also gets a prefix when a nested attribute uses it', () => {
  const write = (one: ReturnType<typeof xml> | { raw: string }) =>
    writeXml(xml('x:sheet', null, xml('x:row', null, one), xml('x:tail')), { prefix: 'x', declaration: false });
  expect(write(xml('x:c', { t: 'é.中' }))).not.toContain('xmlns:x=');
  for (const tag of [xml('x:c', { 'x:id': 2 }), { raw: '<c x:id="2"/>' }]) {
    const result = write(tag);
    expect(result).toContain('xmlns:x=');
    expect(child(parseXml(result), 'x:row', 'x:c')?.attributes['x:id']).toBe('2');
  }
});

test('long text in pieces keeps entities, escaped attributes and carriage returns', () => {
  const content = 'A'.repeat(100_000), title = '«表» = 5%\r\n<>&"\t';
  const node = xml('a', { title }, xml('b', null, content + ' &\r' + content));
  const encoded = writeXml(node, { declaration: false });
  expect(parseXml([encoded.slice(0, 30), encoded.slice(30, 100_000), encoded.slice(100_000)])).toEqual(node);
  expect(textContent(node)).toBe(content + ' &\r' + content);
});

test('prefixes that nothing is known of are declared, for the text has to be well-formed', () => {
  expect(writeXml(xml('a', { 'ex:one': 1 }), { declaration: false })).toBe('<a xmlns:ex="urn:unknown:ex" ex:one="1"/>');
  expect(writeXml(xml('a', null, { raw: '<b xmlns:ex="urn:ex" ex:one="1"/> not: this' }), { declaration: false })).toBe('<a><b xmlns:ex="urn:ex" ex:one="1"/> not: this</a>');
});

test('prefixes that are only in the lists of markup compatibility are declared', () => {
  const chart = xml('x', { 'mc:Ignorable': 'x14 w14' }, xml('mc:AlternateContent', null, xml('mc:Choice', { Requires: 'cx1' }, xml('cx:chart'))));
  expect([...writeXml(chart).matchAll(/ xmlns:(\w+)=/g)].map(([, prefix]) => prefix).sort()).toEqual(['cx', 'cx1', 'mc', 'w14', 'x14']);
});

test('characters XML cannot hold are dropped, surrogate pairs are kept', () => {
  expect(serialize(xml('a', null, 'a\0b\ud800c😀'))).toBe('<a>abc😀</a>');
});

test('prefixes in the lists of markup compatibility are ours too', () => {
  const root = parseXml('<x:a xmlns:x="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:shape="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:new="urn:new" x:Ignorable="shape  new"><x:Choice Requires="shape"/></x:a>');
  expect(root.attributes['mc:Ignorable']).toBe('wps new');
  expect(child(root, 'mc:Choice')!.attributes['Requires']).toBe('wps');
});

test('pieces are taken while a file is read, and are not in the tree', () => {
  const taken: unknown[] = [], source = '<a><row n="1"><row n="inner"/>x</row><b><row n="2"/></b><c/></a>';
  const root = parseXml(source, {
    isPiece: (name, parents) => name === 'row' && parents.length === 1,
    take: (piece, parents) => { taken.push([piece.attributes['n'], piece.children.length, parents.map(({ name }) => name)]); },
  });
  expect(taken).toEqual([['1', 2, ['a']]]);
  expect(serialize(root)).toBe('<a><b><row n="2"/></b><c/></a>');
});

test('elements that were taken do not count towards how many there may be', () => {
  setLimits({ elements: 10 });
  try {
    const rows = '<row><c/><c/></row>'.repeat(20);
    expect(() => parseXml(`<a>${rows}</a>`)).toThrow(TooLarge);
    const pieces = { isPiece: (name: string) => name === 'row', take: () => {} };
    expect(parseXml(`<a>${rows}</a>`, pieces).children).toEqual([]);
    expect(() => parseXml(`<a>${rows}</a>`, { ...pieces, keepCount: true })).toThrow(TooLarge);
  } finally {
    setLimits(LIMITS);
  }
});

test('text that says which prefixes it has is not searched for them', () => {
  const declared = (prefixes?: readonly string[]) => [...writeXml(xml('table:a', null, { raw: '<text:p x:y="1"/>', ...(prefixes && { prefixes }) })).matchAll(/ xmlns:(\w+)=/g)].map(([, prefix]) => prefix);
  expect([declared(), declared(['text'])]).toEqual([['table', 'text', 'x'], ['table', 'text']]);
});
