import { expect, test } from 'vitest';
import type { DocumentProperties } from './document.ts';
import { readOdfProperties, writeOdfProperties } from './odf-properties.ts';
import { parseXml, writeXml } from '../package/xml.ts';

const NAMES = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xlink="http://www.w3.org/1999/xlink"';
const read = (content: string) => readOdfProperties(parseXml(`<office:document-meta ${NAMES}><office:meta>${content}</office:meta></office:document-meta>`));
const again = (properties: DocumentProperties) => readOdfProperties(parseXml(writeXml(writeOdfProperties(properties))));

test('all properties come back, and the file says that it is ours', () => {
  const full: DocumentProperties = {
    title: 'Q&A', subject: 'x', author: 'Ann', lastAuthor: 'Bob', keywords: 'a, b', description: 'd', category: 'c', status: 'Draft', language: 'en-US',
    revision: 7, created: '2020-01-02T03:04:05', modified: '2021-01-02T03:04:05.039000000', printed: '2019-01-01T00:00:00Z',
    application: 'LibreOffice/25.8', company: 'C', manager: 'M', template: 'T',
    custom: { text: 'a<b', number: -3.5, yes: true, no: false, on: '2020-01-02', long: 'PT5M', empty: '' },
  };
  expect(again(full)).toEqual({ ...full, application: 'Tenoffice' });
});

test('nothing gives nothing', () => {
  expect(readOdfProperties(undefined)).toEqual({});
  expect(read('')).toEqual({});
  expect(again({})).toEqual({ application: 'Tenoffice' });
});

test('each keyword is an element, and custom values have a type', () => {
  expect(read('<meta:keyword>a</meta:keyword><meta:keyword>b</meta:keyword>').keywords).toBe('a, b');
  const written = writeXml(writeOdfProperties({ keywords: 'a,b', custom: { on: '2020-01-02', long: 'PT5M', n: 1 } }));
  expect(written).toContain('<meta:keyword>a</meta:keyword><meta:keyword>b</meta:keyword>');
  for (const type of ['date', 'time', 'float']) expect(written).toContain(`meta:value-type="${type}"`);
});

test('a flat file has them in the document itself', () => {
  expect(readOdfProperties(parseXml(`<office:document ${NAMES}><office:meta><dc:title>T</dc:title></office:meta><office:body/></office:document>`))).toEqual({ title: 'T' });
});

test('what the model does not have is kept, what was counted is not', () => {
  expect(read('<meta:editing-duration/>')).toEqual({});
  const properties = read('<meta:editing-duration>PT3M7S</meta:editing-duration><meta:document-statistic meta:table-count="1"/>');
  expect(properties).toEqual({ extra: '<office:meta><meta:editing-duration>PT3M7S</meta:editing-duration></office:meta>' });
  expect(again(properties)).toMatchObject(properties);
});

test('what is kept comes back in one order, wherever the template was', () => {
  const properties = read('<meta:editing-duration>PT3M</meta:editing-duration><meta:template xlink:title="T" xlink:href="../t.ott"/>');
  expect(readOdfProperties(writeOdfProperties(properties))).toMatchObject(properties);
  const untitled = read('<meta:template xlink:title="" xlink:href="Normal.dotm"/>');
  expect(readOdfProperties(writeOdfProperties(untitled))).toMatchObject(untitled);
  expect(untitled.extra).toContain('Normal.dotm');
});

test('a template keeps its address until it is another', () => {
  const properties = read('<meta:template xlink:type="simple" xlink:title="T" xlink:href="../t.ott"/>');
  expect(properties.template).toBe('T');
  expect(writeXml(writeOdfProperties(properties))).toContain('xlink:href="../t.ott"');
  const other = writeXml(writeOdfProperties({ ...properties, template: 'U' }));
  expect(other).toContain('xlink:title="U"');
  expect(other).not.toContain('t.ott');
});
