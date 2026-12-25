import { expect, test } from 'vitest';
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

test('targets are written relative to their source', () => {
  const rels = readZip(sample().write()).get('word/_rels/document.xml.rels')!.read();
  expect(new TextDecoder().decode(rels)).toContain('Target="../docProps/core.xml"');
  expect(new TextDecoder().decode(rels)).toContain('Target="media/image1.png"');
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
