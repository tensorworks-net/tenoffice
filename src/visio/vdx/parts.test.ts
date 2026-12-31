import { expect, test } from 'vitest';
import { Package } from '../../core/package/opc.ts';
import { child, elements, parseXml, textContent } from '../../core/package/xml.ts';
import { read, write } from '../files.ts';
import { drawingOf } from '../testing.ts';
import { DOCUMENT_PART, relationshipOf, typeOf } from '../vsdx/names.ts';

const data = new TextEncoder().encode(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core"
  xmlns:vx="http://schemas.microsoft.com/visio/2006/extension" xmlns:z="#RowsetSchema">
  <Pages><Page ID="9"><PageSheet/><Shapes><Shape ID="7"/><Shape ID="8"/></Shapes></Page></Pages>
  <Windows ClientWidth="900"><Window ID="3" WindowType="Drawing" Page="9" ViewScale="0.75"><ShowGrid>1</ShowGrid></Window></Windows>
  <vx:DataConnections NextID="6"><vx:DataConnection ID="5" Command="Orders &amp; costs"/></vx:DataConnections>
  <vx:DataRecordSets NextID="19" ActiveRecordsetID="17">${[17, 18].map((id) => `
    <vx:DataRecordSet ID="${id}" ConnectionID="5" NextRowID="2">
      <vx:ADOData><xml xmlns:rs="urn:schemas-microsoft-com:rowset"><rs:data><z:row c0="1" Name="R &amp; D ${id}"/></rs:data></xml></vx:ADOData>
      <vx:DataColumns><vx:DataColumn Name="Name" ColumnNameID="Name" Label="Caption" LangID="1033"/></vx:DataColumns>
      <vx:PrimaryKey>Name</vx:PrimaryKey><vx:RowMap PageID="9" RowID="1" ShapeID="${id - 10}"/>
    </vx:DataRecordSet>`).join('')}
  </vx:DataRecordSets>
</VisioDocument>`);

test('legacy recordsets become package parts with independent ADO rows and retain their shape links', async () => {
  const input = await read(data), saved = await write(input), file = Package.read(saved);
  const connection = file.related(DOCUMENT_PART, 'connections')!, sets = file.related(DOCUMENT_PART, 'recordsets')!;
  expect(file.type(connection)).toBe(typeOf('connections'));
  expect(file.type(sets)).toBe(typeOf('recordsets'));
  expect(child(parseXml(file.data(connection)!), 'vis:DataConnection')?.attributes).toEqual({ ID: '5', Command: 'Orders & costs' });
  const list = parseXml(file.data(sets)!), rows = elements(list, 'vis:DataRecordSet');
  expect(list.attributes['ActiveRecordsetID']).toBe('17');
  expect(rows).toHaveLength(2);
  for (const [i, row] of rows.entries()) {
    const id = child(row, 'vis:Rel')!.attributes['r:id'], link = file.relationship(sets, id)!;
    expect(link.uri).toBe(relationshipOf('recordset'));
    expect(file.type(link.target)).toBe(typeOf('recordset'));
    const record = parseXml(file.data(link.target)!);
    expect(record.name).toBe('xml');
    expect(record.attributes['xmlns:z']).toBe('#RowsetSchema');
    expect(child(child(record, 'rs:data'), 'z:row')?.attributes['Name']).toBe(`R & D ${17 + i}`);
    expect(child(child(row, 'vis:DataColumns'), 'vis:DataColumn')?.attributes['LangID']).toBe('en-US');
    const key = child(row, 'vis:PrimaryKey');
    expect(key?.attributes['ColumnNameID']).toBe('Name');
    expect(child(key, 'vis:RowKeyValue')?.attributes).toEqual({ RowID: '1', Value: `R & D ${17 + i}` });
    expect(child(row, 'vis:RowMap')?.attributes).toEqual({ PageID: '9', RowID: '1', ShapeID: String(7 + i) });
  }
  for (const doc of [input, await read(saved)]) {
    const legacy = parseXml(await write(doc, 'vdx')), copies = elements(child(legacy, 'vx:DataRecordSets'), 'vx:DataRecordSet');
    expect(copies).toHaveLength(2);
    expect(child(legacy, 'vx:DataConnections')?.attributes['NextID']).toBe('6');
    for (const [i, row] of copies.entries()) {
      const body = child(child(row, 'vx:ADOData'), 'vdx:xml');
      expect(child(child(body, 'rs:data'), 'z:row')?.attributes['Name']).toBe(`R & D ${17 + i}`);
      expect(child(child(row, 'vx:DataColumns'), 'vx:DataColumn')?.attributes['LangID']).toBe('1033');
      expect(textContent(child(row, 'vx:PrimaryKey')!)).toBe('Name');
      expect(child(row, 'vx:RowMap')?.attributes['ShapeID']).toBe(String(7 + i));
    }
  }
});

test('an external rowset target is never followed, other saved rows remain available', async () => {
  const file = Package.read(await write(await read(data))), sets = file.related(DOCUMENT_PART, 'recordsets')!;
  const first = file.relationships(sets)[0]!;
  file.unrelate(sets, first.id);
  file.relate(sets, 'recordset', 'https://example.invalid/private.xml', { external: true, id: first.id, uri: relationshipOf('recordset') });
  const warnings: string[] = [];
  const legacy = parseXml(await write(await read(file.write()), 'vdx', { onWarning: ({ message }) => warnings.push(message) }));
  const [one, two] = elements(child(legacy, 'vx:DataRecordSets'), 'vx:DataRecordSet');
  expect(child(one, 'vx:ADOData')).toBeUndefined();
  expect(child(two, 'vx:ADOData')).toBeDefined();
  expect(warnings).toEqual(['A recordset has no saved rows to include']);
});

test('the drawing window and view settings survive conversions, and a new drawing gets a window on its top page', async () => {
  const input = await read(data), saved = await write(input), file = Package.read(saved);
  const part = file.related(DOCUMENT_PART, 'windows')!;
  expect(file.type(part)).toBe(typeOf('windows'));
  expect(child(parseXml(file.data(part)!), 'vis:Window')?.attributes['ViewScale']).toBe('0.75');
  const copy = parseXml(await write(await read(saved), 'vdx')), window = child(child(copy, 'vdx:Windows'), 'vdx:Window');
  expect(window?.attributes['Page']).toBe('9');
  expect(textContent(child(window, 'vdx:ShowGrid')!)).toBe('1');

  const blank = drawingOf([]), pages = ['5', '11'].map((id) => ({ ...blank.pages[0]!, id }));
  const created = await write({ ...blank, pages, settings: { topPage: '11' } });
  const other = Package.read(created);
  expect((await read(created)).kept).toBeUndefined();
  const view = parseXml(other.data(other.related(DOCUMENT_PART, 'windows')!)!);
  expect(child(view, 'vis:Window')?.attributes).toMatchObject({ WindowType: 'Drawing', Page: '11' });
});

test('VDX windows inherit space preservation and omit the negative no-parent sentinel', async () => {
  const file = Package.read(await write(await read(data))), part = file.related(DOCUMENT_PART, 'windows')!;
  file.set(part, typeOf('windows'), `<Windows xmlns="http://schemas.microsoft.com/office/visio/2012/main" xml:space="preserve">
    <Window ID="0" WindowType="Drawing" ParentWindow="-1" Page="9"/>
    <Window ID="1" WindowType="Stencil" ParentWindow="0"/>
  </Windows>`);
  const source = await read(file.write()), legacy = parseXml(await write(source, 'vdx'));
  const windows = child(legacy, 'vdx:Windows')!, [first, second] = elements(windows, 'vdx:Window');
  expect(legacy.attributes['xml:space']).toBe('preserve');
  expect(windows.attributes['xml:space']).toBeUndefined();
  expect(first!.attributes['ParentWindow']).toBeUndefined();
  expect(second!.attributes['ParentWindow']).toBe('0');
  const preserved = Package.read(await write(source));
  expect(child(parseXml(preserved.data(part)!), 'vis:Window')?.attributes['ParentWindow']).toBe('-1');
});

test('shape links use the page, nested shape ID and universal property name, even when the column label differs', async () => {
  const property = `<Prop NameU="_VisDM_Tasks" Name="Aufgaben"><Label>Tasks</Label><Value>Test</Value></Prop>
    <Prop NameU="Tasks"><Label>Tasks</Label></Prop><Prop NameU="Excluded"><DataLinked>0</DataLinked></Prop>`;
  const group = `<Shapes><Shape ID="3">${property}<Shapes><Shape ID="4">${property}</Shape></Shapes></Shape></Shapes>`;
  const input = new TextEncoder().encode(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core" xmlns:vx="http://schemas.microsoft.com/visio/2006/extension">
    <Pages><Page ID="0">${group}</Page><Page ID="1">${group}</Page></Pages>
    <vx:DataRecordSets><vx:DataRecordSet ID="2" NextRowID="9"><vx:DataColumns>
      <vx:DataColumn Name="_VisDM_Tasks" Label="Tasks" ColumnNameID="Tasks"/>
      <vx:DataColumn Name="Excluded" ColumnNameID="Other"/>
    </vx:DataColumns><vx:RowMap RowID="8" PageID="0" ShapeID="4"/></vx:DataRecordSet></vx:DataRecordSets>
  </VisioDocument>`);
  const original = await read(input), modern = await read(await write(original));
  const legacy = await read(await write(modern, 'vdx'));
  for (const { pages } of [original, modern, legacy]) {
    const outer = pages[0]!.shapes[0]!, inner = outer.shapes![0]!, other = pages[1]!.shapes[0]!.shapes![0]!;
    expect(outer.sections['Property']?.rows['_VisDM_Tasks']?.cells['DataLinked']).toBeUndefined();
    expect(other.sections['Property']?.rows['_VisDM_Tasks']?.cells['DataLinked']).toBeUndefined();
    const rows = inner.sections['Property']!.rows;
    expect(rows['_VisDM_Tasks']!.cells['DataLinked']?.value).toBe(1);
    expect(rows['Tasks']!.cells['DataLinked']).toBeUndefined();
    expect(rows['Excluded']!.cells['DataLinked']?.value).toBe(0);
  }
});
