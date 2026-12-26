import { expect, test } from 'vitest';
import type { DocumentProperties, Warning } from './document.ts';
import { readProperties, writeProperties } from './ooxml-properties.ts';
import { Package } from '../package/opc.ts';

const full: DocumentProperties = {
  title: 'Q&A', subject: 'x', author: 'Ann', lastAuthor: 'Bob', keywords: 'a, b', description: 'd', category: 'c', status: 'Draft', language: 'en-US',
  revision: 7, created: '2020-01-02T03:04:05Z', modified: '2021-01-02T03:04:05Z', printed: '2019-01-01T00:00:00Z',
  application: 'Microsoft Office PowerPoint', company: 'C', manager: 'M', template: 'T.potx',
  custom: { text: 'a<b', whole: -3, large: 1e12, half: 0.5, yes: true, no: false, on: '2020-01-02T03:04:05Z', empty: '' },
};
const written = (properties: DocumentProperties) => {
  const file = new Package();
  writeProperties(file, properties);
  return file;
};

test('all properties come back from a file', () => {
  expect(readProperties(Package.read(written(full).write()))).toEqual(full);
});

test('nothing to say, no parts', () => {
  expect(written({}).names).toEqual([]);
  expect(readProperties(new Package())).toEqual({});
});

test('a date that is none is left out, for Office would refuse the file', () => {
  expect(readProperties(written({ title: 't', created: 'yesterday' }))).toEqual({ title: 't' });
});

test('a time has its zone, which other formats leave out', () => {
  const { created, modified } = readProperties(written({ created: '2020-01-02T03:04:05.123456', modified: '2020-01-02' }));
  expect([created, modified]).toEqual(['2020-01-02T03:04:05.123456Z', '2020-01-02']);
});

// Asked of Word 2021, which said that the files with the dates as they were are corrupted.
test.each([
  ['2007-06-20T07:59:00-13:00', '2007-06-20T20:59:00Z'], ['2007-06-20T07:59:00+14:00', '2007-06-19T17:59:00Z'], ['2007-06-20T07:59Z', '2007-06-20T07:59:00Z'], ['2007-06-20T24:00:00Z', '2007-06-21T00:00:00Z'],
])('a time that Office does not read is written as it does: %s', (date, written_) => {
  expect(readProperties(written({ created: date, printed: date, custom: { on: date } }))).toMatchObject({ created: written_, printed: written_ });
});

test('a date before 1601, where the count of Office begins, is left out, or a text', () => {
  const file = written({ title: 't', created: '1500-10-13T18:06:00Z', custom: { on: '1500-10-13T18:06:00Z' } });
  expect(readProperties(file)).toEqual({ title: 't', custom: { on: '1500-10-13T18:06:00Z' } });
  expect([...file.text('/docProps/custom.xml')].join('')).toContain('vt:lpwstr');
});

test('parts are found by the relationships of strict files too', () => {
  const file = new Package();
  file.set('/p/app.xml', 'application/xml', '<Properties xmlns="http://purl.oclc.org/ooxml/officeDocument/extendedProperties"><Company>C</Company></Properties>');
  file.relate('', 'extendedProperties', '/p/app.xml');
  expect(readProperties(file)).toEqual({ company: 'C' });
});

test('a damaged part is a warning, and costs only what it holds', () => {
  const file = written({ title: 't', company: 'C' }), warnings: Warning[] = [];
  file.set('/docProps/core.xml', 'application/xml', '<broken');
  expect(readProperties(file, (warning) => warnings.push(warning))).toEqual({ company: 'C' });
  expect(warnings).toHaveLength(1);
});

const VT = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes';
const custom = (inner: string) => {
  const file = new Package();
  file.set('/docProps/custom.xml', 'application/xml', `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="${VT}">${inner}</Properties>`);
  file.relate('', 'custom-properties', '/docProps/custom.xml');
  return file;
};
const text = (file: Package, part: string) => new TextDecoder().decode(file.data(part));

test('custom properties of rarer types go back as they were, until they are changed', () => {
  const read = readProperties(custom('<property pid="9" name="price"><vt:cy>1.5</vt:cy></property><property pid="4" name="link" linkTarget="Mark"><vt:lpwstr>x</vt:lpwstr></property>'
    + '<property pid="5" name="list"><vt:vector size="1" baseType="i4"><vt:i4>1</vt:i4></vt:vector></property>'));
  expect(read.custom).toEqual({ price: 1.5, link: 'x' });
  const same = text(written(read), '/docProps/custom.xml');
  expect(same).toMatch(/name="price" pid="2"><vt:cy>1.5<.*name="link" linkTarget="Mark" pid="3"><vt:lpwstr>x<.*name="list" pid="4"><vt:vector size="1" baseType="i4">/);
  expect(readProperties(written(read))).toEqual(read);
  const changed = text(written({ ...read, custom: { price: 2 } }), '/docProps/custom.xml');
  expect(changed).toContain('name="price" pid="2"><vt:i4>2<');
  expect(changed).not.toContain('Mark');
  expect(changed).toContain('vt:vector');
});

test('what the model has no property for survives, what the application counts does not', () => {
  const file = written({ title: 't', company: 'C' });
  file.set('/docProps/app.xml', 'application/xml', '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Pages>3</Pages><TitlesOfParts/><HyperlinkBase>https://example.com/</HyperlinkBase></Properties>');
  file.set('/docProps/core.xml', 'application/xml', '<c:coreProperties xmlns:c="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"><c:version>4</c:version></c:coreProperties>');
  const again = written(readProperties(file));
  expect(text(again, '/docProps/app.xml')).toMatch(/<ep:Properties [^>]*><ep:HyperlinkBase>https:\/\/example.com\/<\/ep:HyperlinkBase><\/ep:Properties>/);
  expect(text(again, '/docProps/core.xml')).toContain('<cp:version>4</cp:version>');
});
