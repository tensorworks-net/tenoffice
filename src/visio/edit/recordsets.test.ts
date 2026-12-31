import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { Package } from '../../core/package/opc.ts';
import { child, elements, parseXml } from '../../core/package/xml.ts';
import { read, write } from '../files.ts';
import { placeOf } from '../formula/parse.ts';
import type { VisioDocument } from '../model.ts';
import { DOCUMENT_PART, relationshipOf } from '../vsdx/names.ts';
import { deletePages, deleteShapes, duplicatePage, editDrawing, recordsetsIn, selectShapes, settled, updateRecordset, viewAt, type RecordsetChange } from './index.ts';

const sample = (overwrite = false): Uint8Array => new TextEncoder().encode(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core"
  xmlns:vx="http://schemas.microsoft.com/visio/2006/extension">
  <Pages><Page ID="0"><Shapes>
    <Shape ID="3"><Shapes><Shape ID="4">
      <Prop NameU="_VisDM_Price"><Type>2</Type><Value>7</Value></Prop>
      <Prop NameU="Color"><Value Unit="STR" F="SETATREF(User.Saved)">blue</Value></Prop>
      <Prop NameU="Manual"><DataLinked>0</DataLinked><Value>keep</Value></Prop>
      <Prop NameU="Protected"><Value Unit="STR" F='IF(TRUE,GUARD("safe"),"")'>safe</Value></Prop>
      <User NameU="Saved"><Value Unit="STR">blue</Value></User>
    </Shape></Shapes></Shape>
    <Shape ID="9"><Prop NameU="_VisDM_Price"><Type>2</Type><Value>7</Value></Prop>
      <User NameU="Total"><Value F="Sheet.4!Prop._VisDM_Price*2">14</Value></User></Shape>
  </Shapes></Page></Pages>
  <vx:DataConnections><vx:DataConnection ID="2" Command="never run"/></vx:DataConnections>
  <vx:DataRecordSets><vx:DataRecordSet ID="17" ConnectionID="2" Name="Orders" RefreshOverwriteAll="${Number(overwrite)}">
    <vx:ADOData><xml xmlns:s="uuid:BDC6E3F0-6DA3-11d1-A2A3-00AA00C14882" xmlns:rset="urn:schemas-microsoft-com:rowset" xmlns:z="#RowsetSchema">
      <s:Schema id="RowsetSchema"><s:ElementType name="row">
        <s:AttributeType name="c0" rset:name="_Visio_RowID_"/><s:AttributeType name="c1" rset:name="Unit cost"/>
        <s:AttributeType name="Color"/><s:AttributeType name="Manual"/><s:AttributeType name="Protected"/>
      </s:ElementType></s:Schema>
      <rset:data><z:row c0="8" c1="7" Color="blue" Manual="keep" Protected="safe"/><z:row c0="3" c1="9"/></rset:data>
    </xml></vx:ADOData>
    <vx:DataColumns>
      <vx:DataColumn ColumnNameID="Unit cost" Name="_VisDM_Price" Label="Price" DataType="2"/>
      <vx:DataColumn ColumnNameID="Color" Name="Color"/><vx:DataColumn ColumnNameID="Manual" Name="Manual"/>
      <vx:DataColumn ColumnNameID="Protected" Name="Protected"/>
    </vx:DataColumns>
    <vx:RowMap RowID="8" PageID="0" ShapeID="4"/><vx:RowMap RowID="8" PageID="0" ShapeID="9"/>
  </vx:DataRecordSet></vx:DataRecordSets>
</VisioDocument>`);

const inner = (doc: VisioDocument) => viewAt(doc, ['pages', 0, 'shapes', 0, 'shapes', 0])!;
const value = (name: string) => placeOf('Value', 'Property', name);

test('the ADO field, the universal shape property and its caption each have their own name', async () => {
  const doc = await read(sample()), [set] = recordsetsIn(doc);
  expect(set).toMatchObject({ id: '17', name: 'Orders' });
  expect(set!.columns[0]).toEqual({ id: 'Unit cost', property: '_VisDM_Price', label: 'Price' });
  expect(set!.rows).toEqual([
    { id: '8', values: { 'Unit cost': '7', Color: 'blue', Manual: 'keep', Protected: 'safe' }, links: [{ page: '0', shape: '4' }, { page: '0', shape: '9' }] },
    { id: '3', values: { 'Unit cost': '9' }, links: [] },
  ]);
  expect(JSON.stringify(set)).not.toContain('never run');
  expect(updateRecordset(doc, undefined, '17', [{ id: '8', values: { Color: 'blue' } }]).ops).toEqual([]);
  const invalid: RecordsetChange[] = [{ id: '1', values: { Color: 'orange' } }, { id: '8', values: { c0: 1 } }, { id: '8', values: { 'Unit cost': 'bad' } }];
  for (const change of invalid) {
    expect(() => updateRecordset(doc, undefined, '17', [change])).toThrow(RangeError);
  }
});

test('one undoable edit updates nested and repeated links, follows SETATREF and keeps guarded and detached cells', async () => {
  const editor = editDrawing(await read(await write(await read(sample())))), before = editor.document;
  const color = '="green" & <red>';
  const change = updateRecordset(before, 0, '17', [
    { id: '8', values: { 'Unit cost': 12.5, Color: color, Protected: 'other', Manual: 'other' } },
    { id: '3', values: { 'Unit cost': null, Color: 'pink' } },
  ]);
  editor.apply(settled(before, change).ops);
  const after = editor.document;
  expect(after.kept!.parts['/visio/data/connections.xml']).toBe(before.kept!.parts['/visio/data/connections.xml']);
  for (const doc of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    const [set] = recordsetsIn(doc), first = inner(doc), other = viewAt(doc, ['pages', 0, 'shapes', 1])!;
    expect(set!.rows.map((row) => row.values)).toEqual([
      { 'Unit cost': '12.5', Color: color, Protected: 'other', Manual: 'other' }, { Color: 'pink' },
    ]);
    expect(first.number(value('_VisDM_Price'))).toBe(12.5);
    expect(other.number(value('_VisDM_Price'))).toBe(12.5);
    expect(other.number(placeOf('Value', 'User', 'Total'))).toBe(25);
    expect(first.string(placeOf('Value', 'User', 'Saved'))).toBe(color);
    expect(first.string(value('Color'))).toBe(color);
    expect(first.find(value('Color'))?.formula).toBe('SETATREF(User.Saved)');
    expect(first.string(value('Manual'))).toBe('keep');
    expect(first.string(value('Protected'))).toBe('safe');
  }
  editor.undo();
  expect(recordsetsIn(editor.document)).toEqual(recordsetsIn(before));
  expect(inner(editor.document).number(value('_VisDM_Price'))).toBe(7);
});

test('RefreshOverwriteAll updates detached properties but still respects GUARD', async () => {
  const doc = await read(sample(true));
  const changed = updateRecordset(doc, undefined, '17', [{ id: '8', values: { Manual: 'changed', Protected: 'changed' } }]);
  const result = inner(applyAll(doc, settled(doc, changed).ops));
  expect(result.string(value('Manual'))).toBe('changed');
  expect(result.string(value('Protected'))).toBe('safe');
});

test('only embedded recordsets can be read or changed', async () => {
  const pkg = Package.read(await write(await read(sample()))), list = pkg.related(DOCUMENT_PART, 'recordsets')!;
  const { id } = pkg.relationships(list)[0]!;
  pkg.unrelate(list, id);
  pkg.relate(list, 'recordset', 'https://example.invalid/rows.xml', { uri: relationshipOf('recordset'), external: true, id });
  const doc = await read(pkg.write());
  expect(recordsetsIn(doc)).toEqual([]);
  expect(() => updateRecordset(doc, undefined, '17', [])).toThrow(RangeError);
});

test('an existing template property can be linked by its inherited label, only when the match is unique', async () => {
  const original = new TextDecoder().decode(sample());
  for (const twice of [true, false]) {
    const names = twice ? ['Cost', 'Price'] : ['Cost'];
    const encode = (prop: (name: string) => string) => names.map((name) => `<Prop NameU="${name}">${prop(name)}</Prop>`).join('');
    const source = original.replace('<Pages>', `<Masters><Master ID="5"><Shapes><Shape ID="1">
      ${encode(() => '<Label>Price</Label><Type>2</Type>')}
      </Shape></Shapes></Master></Masters><Pages>`)
      .replace('<Shape ID="4">', '<Shape ID="4" Master="5">')
      .replace('<Prop NameU="_VisDM_Price"><Type>2</Type><Value>7</Value></Prop>', encode(() => '<Value>7</Value><DataLinked>1</DataLinked>'));
    const doc = await read(new TextEncoder().encode(source));
    const changed = updateRecordset(doc, undefined, '17', [{ id: '8', values: { 'Unit cost': 30 } }]);
    const after = applyAll(doc, settled(doc, changed).ops);
    expect(inner(after).number(value('Cost'))).toBe(twice ? 7 : 30);
    expect(inner(after).hasRow('Property', '_VisDM_Price')).toBe(false);
  }
});

test('saved row text is converted to the type of each shape property', async () => {
  const fields = { Cost: 7, Approved: 3, Started: 5, Duration: 6 };
  const source = new TextDecoder().decode(sample()).replace('<Shape ID="4">', '<Shape ID="4">' + Object.entries(fields)
    .map(([key, type]) => `<Prop NameU="${key}"><Type>${type}</Type></Prop>`).join(''))
    .replace('<vx:DataColumns>', '<vx:DataColumns>' + Object.keys(fields)
      .map((key) => `<vx:DataColumn Name="${key}" ColumnNameID="${key}" Currency="11"/>`).join(''));
  const doc = await read(new TextEncoder().encode(source));
  const edit = updateRecordset(doc, undefined, '17', [{ id: '8', values: { Cost: '3.2500', Approved: true, Started: '2024-02-29', Duration: 0.5 } }]);
  const changed = applyAll(doc, settled(doc, edit).ops);
  for (const after of [changed, await read(await write(changed)), await read(await write(changed, 'vdx'))]) {
    const view = inner(after);
    expect(view.find(value('Cost'))!.cell).toMatchObject({ value: '3.2500USD', unit: 'CY' });
    expect(view.number(value('Approved'))).toBe(1);
    expect(view.find(value('Started'))!.cell).toMatchObject({ value: '2024-02-29T00:00:00', unit: 'DATE' });
    expect(view.number(value('Duration'))).toBe(0.5);
    expect(recordsetsIn(after)[0]!.rows[0]!.values).toMatchObject({ Cost: '3.2500', Approved: '1', Started: '2024-02-29', Duration: '0.5' });
  }
  expect(() => updateRecordset(doc, undefined, '17', [{ id: '8', values: { Started: '2023-02-29' } }])).toThrow(RangeError);
  expect(() => updateRecordset(doc, undefined, '17', [{ id: '8', values: { Color: 'a\0b' } }])).toThrow(RangeError);
});

test('each primary key column stores one value per linked row, including nulls, after conversion and edits', async () => {
  const source = new TextDecoder().decode(sample()).replace('</vx:DataColumns>',
    '</vx:DataColumns><vx:PrimaryKey>Unit cost</vx:PrimaryKey><vx:PrimaryKey>Color</vx:PrimaryKey>');
  const editor = editDrawing(await read(new TextEncoder().encode(source))), before = editor.document;
  const keys = (doc: VisioDocument) => {
    const root = parseXml(doc.kept!.parts['/visio/data/recordsets.xml']!.data);
    return elements(child(root, 'vis:DataRecordSet'), 'vis:PrimaryKey').map((key) =>
      [key.attributes['ColumnNameID'], elements(key, 'vis:RowKeyValue').map((one) => one.attributes)]);
  };
  expect(keys(before)).toEqual([['Unit cost', [{ RowID: '8', Value: '7' }]], ['Color', [{ RowID: '8', Value: 'blue' }]]]);
  const change = updateRecordset(before, undefined, '17', [
    { id: '8', values: { 'Unit cost': 12, Color: null } }, { id: '3', values: { Color: 'unlinked' } },
  ]);
  editor.apply(settled(before, change).ops);
  const after = editor.document;
  for (const doc of [after, await read(await write(after)), await read(await write(after, 'vdx'))]) {
    expect(keys(doc)).toEqual([['Unit cost', [{ RowID: '8', Value: '12' }]], ['Color', [{ RowID: '8', Value: 'Null' }]]]);
  }
  editor.undo();
  expect(keys(editor.document)).toEqual(keys(before));
});

test('a copied page stays linked to the saved rows and only the last shape deletion drops its stored key', async () => {
  const source = new TextDecoder().decode(sample()).replace('</vx:DataColumns>', '</vx:DataColumns><vx:PrimaryKey>Unit cost</vx:PrimaryKey>');
  const editor = editDrawing(await read(new TextEncoder().encode(source))), before = editor.document;
  const links = (doc: VisioDocument) => recordsetsIn(doc)[0]!.rows[0]!.links;
  const keys = (doc: VisioDocument) => {
    const root = parseXml(doc.kept!.parts['/visio/data/recordsets.xml']!.data);
    return elements(child(root, 'vis:DataRecordSet', 'vis:PrimaryKey'), 'vis:RowKeyValue').map((node) => node.attributes['Value']);
  };
  editor.apply(settled(before, duplicatePage(before, undefined, 0)).ops);
  const twice = editor.document, page = twice.pages[1]!.id;
  expect(links(twice)).toHaveLength(4);
  expect(keys(twice)).toEqual(['7']);
  const changed = updateRecordset(twice, undefined, '17', [{ id: '8', values: { 'Unit cost': 12 } }]);
  editor.apply(settled(twice, changed).ops);
  const updated = editor.document;
  expect(inner(updated).number(value('_VisDM_Price'))).toBe(12);
  expect(viewAt(updated, ['pages', 1, 'shapes', 1])?.number(placeOf('Value', 'User', 'Total'))).toBe(24);
  editor.apply(settled(updated, deletePages(updated, undefined, [0])).ops);
  const single = editor.document;
  expect(links(single)).toEqual([{ page, shape: '4' }, { page, shape: '9' }]);
  const removeFirst = (doc: VisioDocument) => settled(doc, deleteShapes(doc, selectShapes(['pages', 0, 'shapes', 0]))).ops;
  editor.apply(removeFirst(single));
  const last = editor.document;
  editor.apply(removeFirst(last));
  const none = editor.document;
  for (const doc of [last, await read(await write(last)), await read(await write(last, 'vdx'))]) {
    expect(links(doc)).toEqual([{ page, shape: '9' }]);
    expect(keys(doc)).toEqual(['12']);
  }
  for (const doc of [none, await read(await write(none)), await read(await write(none, 'vdx'))]) {
    expect(links(doc)).toEqual([]);
    expect(keys(doc)).toEqual([]);
    expect(recordsetsIn(doc)[0]!.rows[0]!.values['Unit cost']).toBe('12');
  }
  for (let i = 0; i < 5; i++) editor.undo();
  expect(editor.document).toEqual(before);
});

test('a shape linked to two VDX recordsets keeps both sets of properties active', async () => {
  const source = new TextDecoder().decode(sample()).replace('</vx:DataRecordSets>', `<vx:DataRecordSet ID="18">
    <vx:DataColumns><vx:DataColumn ColumnNameID="Color" Name="Color"/></vx:DataColumns>
    <vx:RowMap PageID="0" ShapeID="4" RowID="1"/></vx:DataRecordSet></vx:DataRecordSets>`);
  const before = await read(new TextEncoder().encode(source)), view = inner(before);
  expect(view.number(placeOf('DataLinked', 'Property', '_VisDM_Price'))).toBe(1);
  expect(view.number(placeOf('DataLinked', 'Property', 'Color'))).toBe(1);
  const changed = updateRecordset(before, undefined, '17', [{ id: '8', values: { 'Unit cost': 22 } }]);
  expect(inner(applyAll(before, settled(before, changed).ops)).number(value('_VisDM_Price'))).toBe(22);
});
