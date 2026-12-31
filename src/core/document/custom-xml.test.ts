import { expect, test } from 'vitest';
import { child, elements, parseXml } from '../package/xml.ts';
import { customXmlId, customXmlOf } from './custom-xml.ts';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const id = '{130B290B-B75D-47F5-8D68-B02F74A24017}';

test('recover a doubled opening tag in a binary Office data store while retaining the schema list', () => {
  const properties = bytes(`<ds:datastoreItem ds:itemID="${id}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml">
    <ds:schemaRefs><ds:schemaRefs><ds:schemaRef ds:uri="urn:one"/><ds:schemaRef ds:uri="urn:two"/></ds:schemaRefs>
  </ds:datastoreItem>`);
  expect(customXmlId(properties)).toBeUndefined();
  const parts = customXmlOf([{ data: bytes('<inventory/>'), properties }], '/ppt/presentation.xml');
  const restored = parts['/customXml/itemProps1.xml']!.data;
  expect(customXmlId(restored)).toBe(id);
  const schemas = child(parseXml(restored), 'ds:schemaRefs')!;
  expect(elements(schemas, 'ds:schemaRef').map(({ attributes }) => attributes['ds:uri'])).toEqual(['urn:one', 'urn:two']);
});
