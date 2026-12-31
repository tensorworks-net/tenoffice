import { expect, test } from 'vitest';
import { Package } from '../../core/package/opc.ts';
import { child, elements, parseXml, textContent } from '../../core/package/xml.ts';
import { read, write } from '../files.ts';
import { fileOf, holder, list, part, stream } from '../vsd/testing.ts';
import { DOCUMENT_PART, relationshipOf, typeOf } from '../vsdx/names.ts';

const validation = `<v14:Validation><v14:ValidationProperties ShowIgnored="0"/>
  <v14:RuleSets><v14:RuleSet ID="1" NameU="Flowchart"><v14:Rule ID="2" NameU="HasText">
    <v14:RuleTest FormulaU="LEN(SHAPETEXT(TheText))&gt;0"/>
  </v14:Rule></v14:RuleSet></v14:RuleSets><v14:Issues><v14:Issue ID="23" Ignored="1"/></v14:Issues></v14:Validation>`;
const custom = '<SolutionXML Name="CustomPropertySets" xmlns="urn:custom"><Set Name="Cost">€ &amp; £</Set></SolutionXML>';
const legacy = new TextEncoder().encode(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core"
  xmlns:v14="http://schemas.microsoft.com/office/visio/2010/extension" xmlns:n="urn:private">
  <Pages><Page ID="0"/></Pages><SolutionXML Name="Mine"><Tree ID="2"/><n:item Key="three"/></SolutionXML>${custom}${validation}
</VisioDocument>`);

test('validation rules, ignored issues and separate solution namespaces survive both formats', async () => {
  let drawing = await read(legacy);
  for (let round = 0; round < 2; round++) {
    const saved = await write(drawing), file = Package.read(saved);
    const path = file.related(DOCUMENT_PART, 'validation')!, solutions = file.related(DOCUMENT_PART, 'solutions')!;
    expect(file.type(path)).toBe(typeOf('validation'));
    const rules = parseXml(file.data(path)!);
    expect(child(child(rules, 'vis:Issues'), 'vis:Issue')?.attributes).toEqual({ ID: '23', Ignored: '1' });
    const set = child(child(rules, 'vis:RuleSets'), 'vis:RuleSet');
    expect(child(child(set, 'vis:Rule'), 'vis:RuleTest')?.attributes['FormulaU']).toBe('LEN(SHAPETEXT(TheText))>0');
    const entries = elements(parseXml(file.data(solutions)!), 'vis:Solution');
    expect(entries.map((one) => one.attributes['Name'])).toEqual(['Mine', 'CustomPropertySets']);
    const [mine, props] = entries.map((entry) => {
      const link = file.relationship(solutions, child(entry, 'vis:Rel')!.attributes['r:id']!)!;
      expect(link.uri).toBe(relationshipOf('solution'));
      expect(file.type(link.target)).toBe(typeOf('solution'));
      return parseXml(file.data(link.target)!);
    });
    expect(mine?.name).toBe('SolutionXML');
    expect(child(mine, 'Tree')?.attributes['ID']).toBe('2');
    expect(mine?.attributes['xmlns:n']).toBe('urn:private');
    expect(child(mine, 'n:item')?.attributes['Key']).toBe('three');
    expect(props?.attributes['xmlns']).toBe('urn:custom');
    expect(textContent(child(props, 'Set')!)).toBe('€ & £');
    const copy = await write(await read(saved), 'vdx'), root = parseXml(copy);
    expect(elements(root, 'v14:Validation')).toHaveLength(1);
    expect(elements(root).filter((one) => one.name.endsWith('SolutionXML'))).toHaveLength(2);
    drawing = await read(copy);
  }
});

test('external solution references are skipped independently', async () => {
  const file = Package.read(await write(await read(legacy))), solutions = file.related(DOCUMENT_PART, 'solutions')!;
  const { id } = file.relationships(solutions)[0]!;
  file.unrelate(solutions, id);
  file.relate(solutions, 'solution', 'https://example.invalid/private.xml', { external: true, id, uri: relationshipOf('solution') });
  const warnings: string[] = [];
  const root = parseXml(await write(await read(file.write()), 'vdx', { onWarning: ({ message }) => warnings.push(message) }));
  expect(elements(root).filter((one) => one.name.endsWith('SolutionXML')).map((one) => one.attributes['Name'])).toEqual(['CustomPropertySets']);
  expect(warnings).toEqual(['A solution has no saved XML to include']);
});

test('binary XML objects carry validation rules, custom properties and recordset IDs beside the pages', async () => {
  const object = (id: number, name: string, data: string) => part(0xd1, (out) => {
    out.u32(id).u32(0).u8(0xc0).zeros(6).u8(0x46);
    for (const value of [name, data]) out.u32((value.length + 1) * 2).utf16(value + '\0');
  }, { isPacked: true });
  const page = stream(0x15, holder(0x15, 0, [], (out) => { out.u32(-1 >>> 0).zeros(20); }));
  const binary = fileOf(11, list(0x14, [
    object(0x00d00171, 'v14:Validation', validation), object(0x00d00170, 'CustomPropertySets', custom),
    object(0x00d00171, 'vx:DataRecordSets', '<vx:DataRecordSets NextID="6" ActiveRecordsetID="3"/>'),
    object(0x00d00172, 'xmlns:v14', 'http://schemas.microsoft.com/office/visio/2010/extension'),
    object(0x00d00170, 'Bad', '<'), part(0xd1, (out) => { out.u32(0x00d00170).u32(0).u8(0xc0).zeros(6).u8(0x46).u32(100).zeros(20); }),
    list(0x27, [page], { order: [0] }),
  ]));
  const warnings: string[] = [], drawing = await read(binary, { onWarning: ({ message }) => warnings.push(message) });
  expect(warnings).toEqual(['An XML extension in the drawing could not be read']);
  expect(drawing.pages).toHaveLength(1);
  const root = parseXml(await write(await read(await write(drawing)), 'vdx'));
  expect(child(child(root, 'v14:Validation'), 'v14:ValidationProperties')?.attributes['ShowIgnored']).toBe('0');
  expect(textContent(child(child(root, 'SolutionXML'), 'Set')!)).toBe('€ & £');
  expect(child(root, 'vx:DataRecordSets')?.attributes).toEqual({ NextID: '6', ActiveRecordsetID: '3' });
});
