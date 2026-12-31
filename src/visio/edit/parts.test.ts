import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { child, elements, parseXml } from '../../core/package/xml.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { deletePages, deleteShapes, editDrawing, selectShapes } from './index.ts';

const fixture = new TextEncoder().encode(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core"
  xmlns:v14="http://schemas.microsoft.com/office/visio/2010/extension">
  <DocumentSettings TopPage="0"/>
  <Pages>
    <Page ID="0"><Shapes><Shape ID="6" Type="Group"><Shapes><Shape ID="7"/></Shapes></Shape><Shape ID="8"/></Shapes></Page>
    <Page ID="2" Background="1"/><Page ID="4"><Shapes><Shape ID="7"/></Shapes></Page>
  </Pages>
  <Windows ClientHeight="901">
    <Window WindowType="Drawing" ID="1" ContainerType="Page" Page="0"><ShowGrid>1</ShowGrid></Window>
    <Window WindowType="Drawing" ID="2" Page="4" ViewScale="2"/>
    <Window WindowType="Sheet" ID="3" ContainerType="Page" Container="0" Sheet="7"/>
    <Window WindowType="Sheet" ID="4" ContainerType="Page" Container="0" Sheet="8"/>
    <Window WindowType="Sheet" ID="5" ContainerType="Master" Container="0" Sheet="7"/>
    <Window WindowType="Stencil" ID="6" ParentWindow="1"/>
  </Windows>
  <v14:Validation><v14:ValidationProperties ShowIgnored="1"/>
    <v14:RuleSets><v14:RuleSet ID="1" NameU="Review"><v14:Rule ID="1" NameU="Check"/></v14:RuleSet></v14:RuleSets>
    <v14:Issues>
      <v14:Issue ID="1"><v14:IssueTarget PageID="4294967295" ShapeID="4294967295"/></v14:Issue>
      <v14:Issue ID="2"><v14:IssueTarget PageID="0" ShapeID="4294967295"/></v14:Issue>
      <v14:Issue ID="3"><v14:IssueTarget PageID="0" ShapeID="7"/></v14:Issue>
      <v14:Issue ID="4"><v14:IssueTarget PageID="0" ShapeID="8"/></v14:Issue>
      <v14:Issue ID="5" Ignored="1"><v14:IssueTarget PageID="4" ShapeID="7"/></v14:Issue>
    </v14:Issues>
  </v14:Validation>
</VisioDocument>`);
const part = (doc: VisioDocument, type: string) => parseXml(Object.values(doc.kept!.parts).find(({ from }) => from?.type === type)!.data);
const cases = async (doc: VisioDocument) => [doc, await read(await write(doc)), await read(await write(doc, 'vdx'))];

test('deleting a group retires only its own validation targets and ShapeSheet windows, including descendants', async () => {
  const editor = editDrawing(await read(fixture)), before = editor.document;
  editor.apply(deleteShapes(before, selectShapes(['pages', 0, 'shapes', 0])).ops);
  for (const doc of await cases(editor.document)) {
    const issues = elements(child(part(doc, 'validation'), 'vis:Issues'), 'vis:Issue');
    expect(issues.map(({ attributes }) => attributes['ID'])).toEqual(['1', '2', '4', '5']);
    expect(issues.at(-1)?.attributes['Ignored']).toBe('1');
    expect(elements(part(doc, 'windows'), 'vis:Window').map(({ attributes }) => attributes['ID'])).toEqual(['1', '2', '4', '5', '6']);
  }
  editor.undo();
  expect(editor.document.kept).toEqual(before.kept);
});

test('deleting the active page retargets its drawing window to a foreground page while keeping its grid and stencils', async () => {
  const before = await read(await write(await read(fixture)));
  const after = applyAll(before, deletePages(before, undefined, [0]).ops);
  for (const doc of await cases(after)) {
    const rules = part(doc, 'validation'), windows = part(doc, 'windows');
    expect(child(child(rules, 'vis:RuleSets'), 'vis:RuleSet')?.attributes['NameU']).toBe('Review');
    expect(elements(child(rules, 'vis:Issues'), 'vis:Issue').map(({ attributes }) => attributes['ID'])).toEqual(['1', '5']);
    expect(windows.attributes['ClientHeight']).toBe('901');
    const views = elements(windows, 'vis:Window');
    expect(views.map(({ attributes }) => attributes['ID'])).toEqual(['1', '2', '5', '6']);
    expect(views[0]!.attributes['Page']).toBe('4');
    expect(child(views[0], 'vis:ShowGrid')?.children).toEqual(['1']);
    expect(views[1]!.attributes['ViewScale']).toBe('2');
  }
});
