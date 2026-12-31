import { expect, test } from 'vitest';
import { findStorage, readCfb, writeCfb } from '../package/cfb.ts';
import { CUSTOM_XML_PROPERTIES, customXmlId, readCustomXml } from './custom-xml.ts';
import type { KeptPart } from './document.ts';
import { writeCustomXml } from './write-custom-xml.ts';

const bytes = (xml: string) => new TextEncoder().encode(xml);
const definition = bytes('<ds:datastoreItem xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml" ds:itemID="{51BDA924-830B-48BC-9ED8-F78B62D63531}"><ds:schemaRefs><ds:schemaRef ds:uri="urn:test"/></ds:schemaRefs></ds:datastoreItem>');
const property = { type: CUSTOM_XML_PROPERTIES, data: definition };
const item = (id: string, target?: string, external?: boolean): KeptPart => ({
  type: 'application/xml', data: bytes(`<?xml version="1.0"?><label>${id}</label>`), from: { type: 'customXml', source: '/word/document.xml', id },
  ...(target && { relationships: [{ type: 'customXmlProps', target, id: 'rProps', ...(external && { external }) }] }),
});

test('only a custom XML relationship starts a data store', () => {
  expect(writeCustomXml(undefined)).toEqual([]);
  expect(writeCustomXml({ format: 'docx', parts: { a: property, b: { type: 'application/xml', data: bytes('<b/>') } } })).toEqual([]);
});

test('data and properties take separate streams, with a distinct ID even when the input has no usable one', () => {
  const parts = { p: property, one: item('one', 'p'), two: item('two', 'p'), three: item('three'),
    four: item('four', 'q'), q: { ...property, data: definition.slice() }, five: item('five', 'r', true), r: { ...property, data: bytes('<external/>') } };
  const root = readCfb(writeCfb({ entries: writeCustomXml({ format: 'docx', parts }) }));
  expect(findStorage(root, 'MsoDataStore')!.entries.has('JKÆÝUQÎDÏEÂ4ÖP4LYÍYÕMQ==')).toBe(true); // PowerPoint 16
  const kept = Object.values(readCustomXml(root, '/word/document.xml'));
  expect(kept.filter((part) => part.from).map(({ data }) => data)).toEqual(expect.arrayContaining(['one', 'two', 'three', 'four', 'five'].map((id) => item(id).data)));
  const properties = kept.filter(({ type }) => type === CUSTOM_XML_PROPERTIES);
  expect(properties.map(({ data }) => data)).toContainEqual(definition);
  expect(new Set(properties.map(({ data }) => customXmlId(data))).size).toBe(5);
});
