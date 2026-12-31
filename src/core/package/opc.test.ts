import { expect, test, vi } from 'vitest';
import { chooseAlternates, Package } from './opc.ts';
import { parseXml, serialize, xml } from './xml.ts';
import { readZip } from './zip.ts';

function sample(): Package {
  const pack = new Package();
  pack.set('/word/document.xml', 'application/main+xml', xml('w:document'));
  pack.set('/word/media/image1.png', 'image/png', new Uint8Array([1, 2]));
  pack.set('/docProps/core.xml', 'application/core+xml', '<x/>');
  pack.relate('', 'officeDocument', '/word/document.xml');
  pack.relate('', 'core-properties', '/docProps/core.xml');
  pack.relate('/word/document.xml', 'image', '/word/media/image1.png');
  pack.relate('/word/document.xml', 'hyperlink', 'https://example.com/a#b', { external: true });
  pack.relate('/word/document.xml', 'custom', '/docProps/core.xml', { uri: 'urn:x/custom' });
  return pack;
}

test('addresses have no spaces, which Office takes for damage', () => {
  const pack = new Package();
  pack.set('/a.xml', 'application/xml', '<x/>');
  for (const target of ['https://example.com/power cut.gif', 'file:///C:\\My%20files\\a.doc', '?a=[1]']) pack.relate('/a.xml', 'hyperlink', target, { external: true });
  expect(Package.read(pack.write()).relationships('/a.xml').map(({ target }) => target)).toEqual(['https://example.com/power%20cut.gif', 'file:///C:\\My%20files\\a.doc', '?a=[1]']);
});

test('cached file names with brackets are escaped once, preserving IPv6 hosts and query syntax', () => {
  const pack = new Package();
  pack.set('/a.xml', 'application/xml', '<x/>');
  for (const target of ['file:///D:\\Talks\\seg2[1].mpg', 'image[1]', 'https://[::1]:9000/file[2]?a=[3]#part[4]', '//[::1]/already%5B1%5D'])
    pack.relate('/a.xml', 'image', target, { external: true });
  expect(Package.read(Package.read(pack.write()).write()).relationships('/a.xml').map(({ target }) => target)).toEqual([
    'file:///D:\\Talks\\seg2%5B1%5D.mpg', 'image%5B1%5D', 'https://[::1]:9000/file%5B2%5D?a=[3]#part[4]', '//[::1]/already%5B1%5D',
  ]);
});

test('only the last @ separates the host, leaving paths and mail addresses alone', () => { // 888246.rtf
  const pack = new Package();
  pack.set('/a.xml', 'application/xml', '<x/>');
  const rest = ['https://a@b.test:9000/path@a.org?copy=b@c', 'mailto:a@b.org,c@d.org'];
  for (const target of ['http://user@site or more@host.test/', '//x@y@z@host.test/x@y', ...rest])
    pack.relate('/a.xml', 'hyperlink', target, { external: true });
  expect(Package.read(pack.write()).relationships('/a.xml').map(({ target }) => target)).toEqual([
    'http://user%40site%20or%20more@host.test/', '//x%40y%40z@host.test/x@y', ...rest,
  ]);
});

test('OpenOffice package image links escape the colons in the archive URL exactly once', () => {
  const pack = new Package();
  pack.set('/a.xml', 'application/xml', '<x/>');
  const link = 'vnd.sun.star.pkg://file:%2F%2F%2FC:%2FProgram%2520Files%2Fimages.zip/sw/menu:icon.png';
  for (const target of [link, 'https://example.org:8080/image']) pack.relate('/a.xml', 'image', target, { external: true });
  const saved = Package.read(Package.read(pack.write()).write());
  expect(saved.relationships('/a.xml').map(({ target }) => target)).toEqual([
    'vnd.sun.star.pkg://file%3A%2F%2F%2FC%3A%2FProgram%2520Files%2Fimages.zip/sw/menu:icon.png', 'https://example.org:8080/image',
  ]);
});

test('Mac workbook links keep their colons without implying a URI scheme (tdf#127720, tdf#122226)', () => {
  const pack = new Package();
  pack.set('/chart.xml', 'application/xml', '<x/>');
  const others = ['mailto:one@example.org', 'ms-excel:ofe|u|file:///A.xlsx', 'folder/name:2.xlsx', '#name:1', '?id=1:2'];
  for (const target of ['Mac HD:Documents:Data.xlsx', "Owner's%20Disk:One.xlsx", ...others])
    pack.relate('/chart.xml', 'oleObject', target, { external: true });
  const back = Package.read(Package.read(pack.write()).write());
  expect(back.relationships('/chart.xml').map(({ target }) => target)).toEqual([
    './Mac%20HD:Documents:Data.xlsx', "./Owner's%20Disk:One.xlsx", ...others.map((s) => s.replaceAll('|', '%7C')),
  ]);
});

test('a package survives writing and reading', () => {
  const pack = Package.read(sample().write());
  expect(pack.names.sort()).toEqual(['/_rels/.rels', '/docProps/core.xml', '/word/_rels/document.xml.rels', '/word/document.xml', '/word/media/image1.png']);
  expect(pack.related('', 'officeDocument')).toBe('/word/document.xml');
  expect(pack.relationships('/word/document.xml')).toEqual([
    { id: 'rId1', type: 'image', target: '/word/media/image1.png' },
    { id: 'rId2', type: 'hyperlink', target: 'https://example.com/a#b', external: true },
    { id: 'rId3', type: 'custom', target: '/docProps/core.xml', uri: 'urn:x/custom' },
  ]);
  expect(pack.type('/WORD/media/image1.PNG')).toBe('image/png');
  expect(pack.data('/word/media/image1.png')).toEqual(new Uint8Array([1, 2]));
});

test('compact XML preserves long, repeated and unique attributes across compression blocks', () => {
  const rows = Array.from({ length: 4200 }, (_, i) =>
    `<row id="${i}" n="Repeated &amp; quoted &#34;value&#34;" v="${i % 3 ? '東京 😀' : '12.25'}">one&#13;two</row>`);
  const address = '/visio/pages/page1.xml', pack = new Package();
  pack.set(address, 'application/xml', `<page xmlns="urn:example" name="${'A'.repeat(300)}">${rows.join('')}</page>`);
  pack.set('/empty.xml', 'application/xml', '');
  const file = Package.read(pack.write());
  expect(serialize(file.xml(address.toUpperCase(), { compact: true })!)).toBe(serialize(file.xml(address)!));
  expect(file.xml('/empty.xml', { compact: true })).toBeUndefined();
  expect(file.xml('/missing.xml', { compact: true })).toBeUndefined();
});

test('a package in one XML file', () => {
  const pack = sample(), flat = pack.writeFlat('Word.Document'), again = Package.read(flat);
  const parts = (from: Package) => Object.fromEntries(from.names.sort().map((name) => [name, [from.type(name), name.endsWith('.png') ? from.data(name) : serialize(from.xml(name)!)]]));
  expect(new TextDecoder().decode(flat)).toContain('<pkg:part pkg:name="/word/document.xml" pkg:contentType="application/main+xml"><pkg:xmlData><w:document ');
  expect(parts(again)).toEqual(parts(Package.read(pack.write())));
});

test('targets are written relative to their source', () => {
  const rels = readZip(sample().write()).get('word/_rels/document.xml.rels')!.read();
  expect(new TextDecoder().decode(rels)).toContain('Target="../docProps/core.xml"');
  expect(new TextDecoder().decode(rels)).toContain('Target="media/image1.png"');
});

test('names with spaces, signs and other letters are encoded in the file, and only there', () => {
  const pack = new Package(), name = '/word/media/Bild ü #1 100%.png';
  pack.set('/word/document.xml', 'application/main+xml', '<x/>');
  pack.set(name, 'image/x', new Uint8Array([1]));
  pack.relate('/word/document.xml', 'image', name);
  const file = pack.write(), again = Package.read(file), encoded = 'media/Bild%20%C3%BC%20%231%20100%25.png';
  expect([...readZip(file).keys()]).toContain(`word/${encoded}`);
  expect(new TextDecoder().decode(readZip(file).get('word/_rels/document.xml.rels')!.read())).toContain(`Target="${encoded}"`);
  expect(again.related('/word/document.xml', 'image')).toBe(name);
  expect(again.type(name)).toBe('image/x');
  expect(Package.read(pack.writeFlat('x')).has(name)).toBe(true);
});

test('relating twice gives the same id', () => {
  const pack = sample();
  expect(pack.relate('/word/document.xml', 'image', '/word/media/image1.png')).toBe('rId1');
  expect(pack.relate('/word/document.xml', 'image', '/word/media/image2.png')).toBe('rId4');
});

test('alternate content: the first choice that is understood, else the fallback', () => {
  const root = parseXml('<a xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:AlternateContent><mc:Choice Requires="wps v9"><one/></mc:Choice><mc:Choice Requires="wps"><two/></mc:Choice><mc:Fallback><three/></mc:Fallback></mc:AlternateContent><b/></a>');
  expect(serialize(chooseAlternates(root, new Set(['wps'])))).toBe('<a><two/><b/></a>');
  expect(serialize(chooseAlternates(root, new Set()))).toBe('<a><three/><b/></a>');
});

test('the package’s own kinds of relationship keep their addresses', () => {
  const pack = new Package();
  for (const type of ['core-properties', 'thumbnail', 'officeDocument']) pack.relate('', type, `/${type}.x`);
  const rels = new TextDecoder().decode(readZip(pack.write()).get('_rels/.rels')!.read());
  expect([...rels.matchAll(/Type="([^"]*)"/g)].map((match) => match[1]!.split('/').slice(-2).join('/'))).toEqual(['metadata/core-properties', 'metadata/thumbnail', 'relationships/officeDocument']);
});

test('a link to a place in the document itself keeps its target', () => {
  const pack = sample();
  const id = pack.relate('/word/document.xml', 'hyperlink', '#Sheet2!A1');
  expect(Package.read(pack.write()).relationship('/word/document.xml', id)?.target).toBe('#Sheet2!A1');
});

test('a part without an extension has a type of its own', () => {
  const pkg = new Package();
  pkg.set('/ppt/metadata', 'application/binary', new Uint8Array([1]));
  const data = pkg.write();
  expect(new TextDecoder().decode(readZip(data).get('[Content_Types].xml')!.read())).toContain('<Override PartName="/ppt/metadata" ContentType="application/binary"/>');
  expect(Package.read(data).type('/ppt/metadata')).toBe('application/binary');
});

test('of damaged relationships those before the damage count, and any namespace will do', () => {
  const pack = new Package(), id = (rels: string): (string | undefined)[] => {
    pack.set('/word/_rels/document.xml.rels', 'application/xml', rels);
    return Package.read(pack.write()).relationships('/word/document.xml').map((relationship) => relationship.id);
  };
  pack.set('/word/document.xml', 'application/xml', '<a/>');
  const one = '<Relationship Id="a" Type="x/styles" Target="styles.xml"/>';
  expect(id(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${one}<Relationship Id="b" Ty`)).toEqual(['a']);
  expect(id(`<Relationships>${one}</Relationships>`)).toEqual(['a']);
  expect(id(`<x:Relationships xmlns:x="urn:x">${one.replace('<', '<x:')}</x:Relationships>`)).toEqual(['a']);
});

test('native compression uses a bounded number of streams while keeping medium parts in their original order', async () => {
  const Native = globalThis.CompressionStream;
  let opened = 0, active = 0, peak = 0;
  class Counted {
    readonly writable;
    readonly readable;
    constructor(format: CompressionFormat) {
      const stream = new Native(format);
      opened++;
      peak = Math.max(peak, ++active);
      this.writable = stream.writable;
      this.readable = stream.readable.pipeThrough(new TransformStream({ flush() { active--; } }));
    }
  }
  const file = new Package(), contents = new Map<string, Uint8Array>();
  for (let i = 0; i < 12; i++) {
    const data = new Uint8Array(32 * 1024 + 9).fill(65 + i).subarray(7, -2), name = `visio/masters/master${i}.xml`;
    contents.set(name, data);
    file.set('/' + name, 'application/xml', data);
  }
  file.set('/short.xml', 'application/xml', 's'.repeat(5 * 1024));
  await file.setText('/streamed.xml', 'application/xml', ['t'.repeat(32 * 1024)]);
  try {
    vi.stubGlobal('CompressionStream', Counted);
    const packed = await file.writeAside(), entries = readZip(packed);
    expect(opened).toBe(contents.size);
    expect(peak).toBe(4);
    expect(active).toBe(0);
    expect([...entries.keys()]).toEqual(['[Content_Types].xml', ...contents.keys(), 'short.xml', 'streamed.xml']);
    for (const [name, data] of contents) expect(entries.get(name)!.read().every((x, i) => x === data[i])).toBe(true);
    const first = 'visio/masters/master0.xml';
    expect((await file.writeAside()).length).toEqual(packed.length);
    expect(opened).toBe(contents.size);
    contents.get(first)![0] = 89;
    expect(readZip(await file.writeAside()).get(first)!.read()[0]).toBe(89);
  } finally { vi.unstubAllGlobals(); }
});

test('medium parts can still be written without a native compression or fetch API', async () => {
  for (const feature of ['CompressionStream', 'Response']) {
    const file = new Package();
    file.set('/page.xml', 'application/xml', 'abc'.repeat(16 * 1024));
    try {
      vi.stubGlobal(feature, undefined);
      expect(await file.writeAside()).toEqual(file.write());
    } finally { vi.unstubAllGlobals(); }
  }
});
