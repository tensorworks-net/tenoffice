import { expect, test } from 'vitest';
import { apply } from '../../core/document/op.ts';
import { parseXml, serialize } from '../../core/package/xml.ts';
import { plainText } from '../../core/text/text.ts';
import type { ControlStart, WordDocument } from '../model.ts';
import { fileOf, readPackage, written } from './testing.ts';

const STORE = '{11111111-2222-3333-4444-555555555555}', CORE = '{6C3C8BC8-F283-45AE-878A-BAB7291924A1}';
const bound = (path: string, kind: string, text: string, { store = STORE, prefixes = '', more = '' } = {}): string =>
  `<w:sdt><w:sdtPr>${more}<w:dataBinding${prefixes && ` w:prefixMappings="${prefixes}"`} w:xpath="${path}" w:storeItemID="${store}"/>${kind}</w:sdtPr><w:sdtContent><w:r><w:rPr><w:b/></w:rPr><w:t>${text}</w:t></w:r></w:sdtContent></w:sdt>`;
function open(control: string, item = ''): WordDocument {
  const file = fileOf(`<w:p>${control}</w:p>`);
  file.set('/customXml/item1.xml', 'application/xml', item || '<none/>');
  file.set('/customXml/itemProps1.xml', 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml', `<ds:datastoreItem ds:itemID="${STORE}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"/>`);
  file.relate('/word/document.xml', 'customXml', '/customXml/item1.xml');
  file.relate('/customXml/item1.xml', 'customXmlProps', '/customXml/itemProps1.xml');
  file.set('/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml',
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Title</dc:title></cp:coreProperties>');
  file.relate('', 'core-properties', '/docProps/core.xml');
  return readPackage(file);
}
const said = ({ body }: WordDocument): string => plainText(body).trim();
const controlOf = ({ body }: WordDocument): ControlStart => (body.blocks[0] as unknown as { content: { embed: ControlStart }[] }).content[0]!.embed;
const itemOf = (document: WordDocument): string => serialize(parseXml(written(document).data('/customXml/item1.xml')!));
// The control's text is replaced: the marker before it counts as one character.
const typed = (document: WordDocument, text: string, start: Partial<ControlStart> = {}): WordDocument =>
  apply(document, { path: ['body'], delta: [{ insert: { ...controlOf(document), ...start } }, { insert: text }, { delete: 1 + said(document).length }] } as never);

test('a control shows what its custom XML says, looking as before', () => {
  const document = open(bound('/root[1]/item[2]/name[1]', '<w:text/>', 'old'), '<root><item><name>one</name></item><item><name>two</name></item></root>');
  expect(document.body.blocks[0]).toMatchObject({ content: [{ embed: { binding: { shown: 'two' } } }, { text: 'two', props: { bold: true } }, { embed: { type: 'controlEnd' } }] });
  expect(itemOf(document)).toBe('<root><item><name>one</name></item><item><name>two</name></item></root>');
});

test('what is typed into it goes back there', () => {
  const document = open(bound('/n:root[1]/n:a[1]/@b', '<w:text/>', 'x', { prefixes: "xmlns:n='urn:own'" }), '<root xmlns="urn:own"><a b="x"/><c xmlns="">y</c></root>');
  expect(itemOf(typed(document, 'new'))).toBe('<root xmlns="urn:own"><a b="new"/><c xmlns="">y</c></root>');
  const anywhere = open(bound('//b', '<w:text/>', 'x'), '<root><a><b>x</b></a><b>z</b></root>');
  expect(itemOf(typed(anywhere, 'new'))).toBe('<root><a><b>new</b></a><b>z</b></root>');
});

test('names count with their namespace, and what cannot be found is left alone', () => {
  for (const [path, item] of [['/root[1]/a[1]', '<root xmlns="urn:own"><a>z</a></root>'], ['/root[1]/a[2]', '<root><a>z</a></root>'], ['/root[1]', '<root><a>z</a></root>'], ['count(//a)', '<root><a>z</a></root>']] as const) {
    const document = open(bound(path, '<w:text/>', 'x'), item);
    expect([said(document), controlOf(document).binding?.shown]).toEqual(['x', undefined]);
    expect(itemOf(typed(document, 'new'))).toBe(item);
  }
  // One that no part goes by is as good as none: Word looks in all of them.
  expect(said(open(bound('/root/a', '<w:text/>', 'x', { store: '{other}' }), '<root><a>z</a></root>'))).toBe('z');
});

test('name() matches the literal prefix and an attribute predicate selects the right record (tdf#147724)', () => {
  const item = '<f:fields xmlns:f="urn:test" xmlns:g="urn:test"><g:field ref="a" text="other"/><f:field ref="b" text="first"/><f:field ref="a" text="right"/></f:fields>';
  const path = "/*[name()='f:fields']/*[name() = &quot;f:field&quot; and @ref = 'a']/@text";
  const doc = open(bound(path, '<w:text/>', 'old', { prefixes: "xmlns:f='urn:older'" }), item);
  expect(said(doc)).toBe('right');
  expect(itemOf(typed(doc, 'A & B'))).toBe(item.replace('text="right"', 'text="A &amp; B"'));
  expect(said(open(bound(path + '[1]', '<w:text/>', 'old'), item))).toBe('right');
  for (const unsupported of [path.replace('and', 'or'), path.replace("'a'", "'missing'"), path + '[2]', path + '[unknown()]']) {
    const same = open(bound(unsupported, '<w:text/>', 'old'), item);
    expect(said(same)).toBe('old');
    expect(itemOf(typed(same, 'changed'))).toBe(item);
  }
});

test('a positional predicate of zero never displays or replaces the first record', () => {
  const item = '<root><a id="1">first</a><a id="2">second</a></root>';
  for (const path of ['/root/a[0]', '/root/a[00]', '/root/a/@id[0]']) {
    const doc = open(bound(path, '<w:text/>', 'cached'), item);
    expect(said(doc)).toBe('cached');
    expect(itemOf(typed(doc, 'edit'))).toBe(item);
  }
});

test('equal XPath expressions in two data stores stay independent on edit and reopen', () => {
  const path = "/*[name()='doc']/*[name()='item' and @key='1']/@v";
  const one = bound(path, '<w:text/>', 'stale'), two = bound(path, '<w:text/>', 'stale', { store: '{TWO}' });
  const file = fileOf('<w:p>' + one + two + '</w:p>');
  for (const [i, store] of [STORE, '{TWO}'].entries()) {
    const name = '/customXml/item' + i + '.xml', props = '/customXml/itemProps' + i + '.xml';
    file.set(name, 'application/xml', `<doc><item key="1" v="value${i}"/></doc>`);
    file.set(props, 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml',
      `<ds:datastoreItem ds:itemID="${store}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"/>`);
    file.relate('/word/document.xml', 'customXml', name);
    file.relate(name, 'customXmlProps', props);
  }
  const doc = readPackage(file);
  expect(said(doc)).toBe('value0value1');
  const edited = apply(doc, { path: ['body'], delta: [{ retain: 1 }, { insert: 'first' }, { delete: 6 }] } as never);
  const saved = written(edited);
  expect(serialize(saved.xml('/customXml/item0.xml')!)).toContain('v="first"');
  expect(serialize(saved.xml('/customXml/item1.xml')!)).toContain('v="value1"');
  expect(said(readPackage(saved))).toBe('firstvalue1');
  expect(said(doc)).toBe('value0value1');
});

test('properties of the document, as on cover pages', () => {
  const path = '/ns1:coreProperties[1]/ns0:title[1]', prefixes = "xmlns:ns0='http://purl.org/dc/elements/1.1/' xmlns:ns1='http://schemas.openxmlformats.org/package/2006/metadata/core-properties' ";
  const document = open(bound(path, '<w:text/>', 'old', { store: CORE, prefixes }));
  expect(said(document)).toBe('Title');
  expect(readPackage(written(typed(document, 'Mine'))).properties.title).toBe('Mine');
  // A property that was changed itself is not undone by the text.
  expect(said(readPackage(written({ ...document, properties: { title: 'Theirs' } })))).toBe('Theirs');
});

test('lists, checkboxes and dates store something else than they show', () => {
  const list = open(bound('/r/a', '<w:dropDownList><w:listItem w:displayText="One" w:value="1"/><w:listItem w:displayText="Two" w:value="2"/></w:dropDownList>', 'One'), '<r><a>2</a></r>');
  expect([said(list), itemOf(typed(list, 'One'))]).toEqual(['Two', '<r><a>1</a></r>']);
  const box = open(bound('/r/a', '<w14:checkbox><w14:checked w14:val="0"/><w14:checkedState w14:val="0058"/><w14:uncheckedState w14:val="004F"/></w14:checkbox>', 'O'), '<r><a>true</a></r>');
  expect([said(box), controlOf(box).checked, itemOf(typed(box, 'O', { checked: false }))]).toEqual(['X', true, '<r><a>false</a></r>']);
  const date = open(bound('/r/a', '<w:date w:fullDate="2001-01-01T00:00:00Z"><w:dateFormat w:val="d.M.yyyy"/><w:lid w:val="de-DE"/><w:storeMappedDataAs w:val="date"/></w:date>', '1.1.2001'), '<r><a>2024-05-06</a></r>');
  expect([said(date), controlOf(date).date?.value]).toEqual(['6.5.2024', '2024-05-06T00:00:00Z']);
  const later = typed(date, '7.5.2024', { date: { ...controlOf(date).date, value: '2024-05-07' } });
  expect(itemOf(later)).toBe('<r><a>2024-05-07</a></r>');
  expect(serialize(written(later).xml('/word/document.xml')!)).toContain('w:fullDate="2024-05-07T00:00:00Z"');
});

test('a placeholder is no text, and gives way to one', () => {
  const placeholder = { more: '<w:showingPlcHdr/>' };
  const empty = open(bound('/r/a', '<w:text/>', 'Click here', placeholder), '<r><a/></r>');
  expect([said(empty), itemOf(empty)]).toEqual(['Click here', '<r><a/></r>']);
  const filled = open(bound('/r/a', '<w:text/>', 'Click here', placeholder), '<r><a>x</a></r>');
  expect(filled.body.blocks[0]).toMatchObject({ content: [{ embed: { type: 'controlStart' } }, { text: 'x', props: {} }, {}] });
  expect(controlOf(filled).placeholder).toBeUndefined();
});
