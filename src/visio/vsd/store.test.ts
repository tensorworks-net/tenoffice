import { expect, test } from 'vitest';
import { readCfb, readStream, writeCfb, type CfbSource } from '../../core/package/cfb.ts';
import { Package } from '../../core/package/opc.ts';
import { read, write } from '../files.ts';
import { DOCUMENT_PART } from '../vsdx/names.ts';
import { drawingWith } from './testing.ts';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const properties = (id: string): Uint8Array => bytes(`<p:datastoreItem xmlns:p="http://schemas.openxmlformats.org/officeDocument/2006/customXml" p:itemID="{af921ac0-10d3-4205-a252-21caacc1445${id}}"/>`);
const item = (data: Uint8Array, id: string): CfbSource => ({ entries: [['Item', data], ['Properties', properties(id)]] });
const drawing = (entries: CfbSource['entries']): Uint8Array => writeCfb({ entries: [
  ['VisioDocument', readStream(readCfb(drawingWith(11, ['Stock'])), 'VisioDocument')!], ['MsoDataStore', { entries }],
] });

test('a binary drawing carries both XML items and their identifiers through repeated VSDX saves', async () => {
  const forms = bytes('<?mso-contentType?><FormTemplates xmlns="urn:example"><Display>Stocks</Display></FormTemplates>');
  const schema = bytes('<c:schema xmlns:c="urn:schema"><c:name>Pièces</c:name></c:schema>');
  const warnings: string[] = [], options = { onWarning: ({ message }: { message: string }) => warnings.push(message) };
  let doc = await read(drawing([['A', item(forms, 'a')], ['B', item(schema, 'b')]]), options);
  for (let pass = 0; pass < 2; pass++) {
    const saved = await write(doc, 'vsdx', options), file = Package.read(saved);
    const links = file.relationships(DOCUMENT_PART).filter(({ type }) => type === 'customXml');
    expect(links).toHaveLength(2);
    const pairs = links.map(({ target }) => {
      const metadata = file.related(target, 'customXmlProps')!;
      expect(file.type(target)).toBe('application/xml');
      expect(file.type(metadata)).toContain('customXmlProperties+xml');
      return [file.data(target), file.data(metadata)];
    });
    expect(pairs).toEqual(expect.arrayContaining([[forms, properties('a')], [schema, properties('b')]]));
    doc = await read(saved, options);
  }
  expect(warnings).toEqual([]);
  await write(doc, 'vdx', options);
  expect(warnings).toEqual([expect.stringContaining('custom XML')]);
});

test('a damaged or duplicate XML item does not hide a valid sibling', async () => {
  const warnings: string[] = [], data = bytes('<stock/>');
  const doc = await read(drawing([
    ['A', item(data, 'a')], ['B', item(bytes('<incomplete>'), 'b')], ['C', item(data, 'A')],
    ['D', item(data, '!')], ['E', { entries: [['Item', data]] }], ['F', item(data, 'f')],
  ]), { onWarning: ({ message }) => { warnings.push(message); } });
  expect(warnings).toHaveLength(4);
  expect(doc.pages[0]?.shapes).toHaveLength(1);
  expect(Object.keys(doc.kept!.parts)).toHaveLength(4);
});
