import { expect, test } from 'vitest';
import { Package } from './opc.ts';
import { keepReferences, restoreReferences } from './references.ts';
import { parseXml, serialize } from './xml.ts';

const MEDIA = 'http://schemas.microsoft.com/office/2007/relationships/media';

function file() {
  const result = new Package();
  result.set('/ppt/slides/slide1.xml', 'application/xml', '<a/>');
  result.relate('/ppt/slides/slide1.xml', 'tags', '/ppt/tags/tag1.xml', { id: 'rId3' });
  result.relate('/ppt/slides/slide1.xml', 'hyperlink', 'https://example.com/?a=1&b=2|3', { id: 'rId4', external: true });
  result.relate('/ppt/slides/slide1.xml', 'media', '/ppt/media/media1.mp4', { id: 'rId5', uri: MEDIA });
  return result;
}
const keep = (text: string, parts: string[] = []) =>
  serialize(keepReferences(parseXml(text), file(), '/ppt/slides/slide1.xml', (part) => parts.push(part)));

test('kept references say what they lead to, and which parts have to be kept', () => {
  const parts: string[] = [];
  expect(keep('<q r:id="rId3" id="rId3"><s r:link="rId4"/><t r:embed="rId5"/></q>', parts)).toBe(
    `<q r:id="tags|/ppt/tags/tag1.xml" id="rId3"><s r:link="hyperlink||https://example.com/?a=1&amp;b=2|3"/><t r:embed="${MEDIA}|/ppt/media/media1.mp4"/></q>`);
  expect(parts).toEqual(['/ppt/tags/tag1.xml', '/ppt/media/media1.mp4']);
});

test('every attribute that is a relationship id is one', () => {
  const names = ['r:id', 'r:embed', 'r:link', 'r:pict', 'r:dm', 'r:lo', 'r:qs', 'r:cs', 'r:blip', 'r:href', 'o:relid'];
  for (const name of names) expect(keep(`<q ${name}="rId3"/>`)).toBe(`<q ${name}="tags|/ppt/tags/tag1.xml"/>`);
});

test('a reference that led nowhere does not come to mean something else', () => {
  expect(keep('<q r:id="rId99"/>')).toBe('<q r:id=""/>');
});

test('orphaned click sounds and tags disappear without taking the action or other data with them', () => {
  const click = '<a:hlinkClick r:id="" action="ppaction://hlinkshowjump?jump=nextslide"';
  expect(keep(`<q>${click}><a:snd r:embed="rId9"/></a:hlinkClick><p:custDataLst><p:tags r:id="rId8"/></p:custDataLst></q>`)).toBe(`<q>${click}/></q>`);
  const kept = keep('<q><p:custDataLst><p:custData r:id="rId5"/><p:tags r:id="rId3"/></p:custDataLst></q>');
  expect(restoreReferences(kept, new Package(), '/a.xml', (part) => part.includes('tags') ? undefined : part)).toBe(
    '<q><p:custDataLst><p:custData r:id="rId1"/></p:custDataLst></q>');
  expect(restoreReferences(kept, new Package(), '/a.xml')).toContain('<p:tags r:id="rId2"/>');
});

test('written into another part, they are ids of relationships there', () => {
  const to = new Package(), source = '/ppt/slides/slide7.xml';
  to.relate(source, 'slideLayout', '/ppt/slideLayouts/slideLayout1.xml');
  const text = `${keep('<q r:id="rId3"/>')}${keep('<q r:link="rId4"/>')}${keep('<q r:embed="rId5"/>')}`;
  expect(restoreReferences(text, to, source, (part) => part.replace('media1', 'media8'))).toBe('<q r:id="rId2"/><q r:link="rId3"/><q r:embed="rId4"/>');
  expect(to.relationships(source).slice(1)).toEqual([
    { id: 'rId2', type: 'tags', target: '/ppt/tags/tag1.xml' },
    { id: 'rId3', type: 'hyperlink', target: 'https://example.com/?a=1&b=2|3', external: true },
    { id: 'rId4', type: 'media', target: '/ppt/media/media8.mp4', uri: MEDIA },
  ]);
});

test('a part that is gone takes its relationship with it, and other text with bars is left alone', () => {
  const to = new Package();
  expect(restoreReferences('<q r:id="tags|/ppt/tags/tag1.xml" w="a|b">r:id="x|y"</q>', to, '/a.xml', () => undefined)).toBe('<q r:id="" w="a|b">r:id="x|y"</q>');
  expect(to.relationships('/a.xml')).toEqual([]);
});
