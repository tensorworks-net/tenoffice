import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { Package } from '../../core/package/opc.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { DOCUMENT_PART, relationshipOf, typeOf } from '../vsdx/names.ts';
import {
  addValidationIssue, addValidationRule, addValidationRuleSet, copyValidationRuleSet,
  deleteValidationIssue, deleteValidationRule, deleteValidationRuleSet, editDrawing, recheckValidation, updateValidation, validationIn,
} from './index.ts';

const fixture = async (include = true) => read(new TextEncoder().encode(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core"
  xmlns:v14="http://schemas.microsoft.com/office/visio/2010/extension" xmlns:other="urn:other">
  <Pages><Page ID="0"><Shapes><Shape ID="5"/></Shapes></Page></Pages>
  ${include ? `<v14:Validation><v14:ValidationProperties LastValidated="2026-09-27T08:21:41" ShowIgnored="0"/>
    <v14:RuleSets>
      <v14:RuleSet ID="1" NameU="Checks" Name="Prüfung" Description="Status &amp; flags">
        <v14:RuleSetFlags/>
        <v14:Rule ID="1" NameU="HasText" Description="Missing label" Category="Text">
          <v14:RuleFilter>OneD=FALSE</v14:RuleFilter><v14:RuleTest>LEN(SHAPETEXT(TheText))&gt;0</v14:RuleTest>
          <other:extra>unique to this file</other:extra>
        </v14:Rule>
        <v14:Rule ID="2" NameU="Page" RuleTarget="1"><v14:RuleFilter/><v14:RuleTest FormulaU="FALSE"/></v14:Rule>
      </v14:RuleSet>
      <v14:RuleSet ID="2" NameU="Hidden" Enabled="0"><v14:RuleSetFlags Hidden="1"/>
        <v14:Rule ID="1" NameU="Document" RuleTarget="2"/>
      </v14:RuleSet>
    </v14:RuleSets>
    <v14:Issues>
      <v14:Issue ID="9"><v14:IssueTarget PageID="0" ShapeID="5"/><v14:RuleInfo RuleSetID="1" RuleID="1"/></v14:Issue>
      <v14:Issue ID="10"><v14:IssueTarget PageID="0" ShapeID="4294967295"/><v14:RuleInfo RuleSetID="1" RuleID="2"/></v14:Issue>
      <v14:Issue ID="11"><v14:IssueTarget PageID="4294967295" ShapeID="4294967295"/><v14:RuleInfo RuleSetID="2" RuleID="1"/></v14:Issue>
    </v14:Issues>
  </v14:Validation>` : ''}</VisioDocument>`));

const copies = async (doc: VisioDocument) => [doc, await read(await write(doc)), await read(await write(doc, 'vdx'))];

test('inspect saved validation rules and their shape, page and document issues', async () => {
  expect(validationIn(await fixture(false))).toBeUndefined();
  for (const doc of await copies(await fixture())) {
    const result = validationIn(doc)!;
    expect(result.lastValidated).toBe('2026-09-27T08:21:41');
    expect(result.ruleSets[0]).toMatchObject({ name: 'Prüfung', universalName: 'Checks', description: 'Status & flags', enabled: true, hidden: false });
    expect(result.ruleSets[1]).toMatchObject({ enabled: false, hidden: true });
    expect(result.ruleSets[0]?.rules).toMatchObject([
      { target: 'shape', filter: 'OneD=FALSE', test: 'LEN(SHAPETEXT(TheText))>0', category: 'Text' }, { target: 'page', filter: '', test: 'FALSE' },
    ]);
    expect(result.ruleSets[1]?.rules[0]?.target).toBe('document');
    expect(result.issues).toEqual([
      { id: '9', page: '0', shape: '5', ruleSet: '1', rule: '1', ignored: false, visible: true },
      { id: '10', page: '0', ruleSet: '1', rule: '2', ignored: false, visible: true },
      { id: '11', ruleSet: '2', rule: '1', ignored: false, visible: true },
    ]);
  }
});

test('ignore a rule separately from an issue, show ignored results, and undo a batch', async () => {
  const before = await fixture(), editor = editDrawing(before);
  const changes = [{ issue: '9', ignored: true }, { ruleSet: '1', rule: '2', ignored: true }, { ruleSet: '2', enabled: true }];
  editor.apply(updateValidation(before, undefined, changes).ops);
  const after = editor.document;
  expect(updateValidation(after, undefined, changes).ops).toEqual([]);
  for (const doc of await copies(after)) {
    const result = validationIn(doc)!;
    expect(result.issues.map(({ ignored, visible }) => [ignored, visible])).toEqual([[true, false], [false, false], [false, true]]);
    expect(result.ruleSets[0]?.rules[1]?.ignored).toBe(true);
    expect(result.ruleSets[1]?.enabled).toBe(true);
    const shown = applyAll(doc, updateValidation(doc, undefined, [{ showIgnored: true }]).ops);
    expect(validationIn(shown)?.issues.every(({ visible }) => visible)).toBe(true);
    const restored = applyAll(shown, updateValidation(shown, undefined, [
      { showIgnored: false }, { issue: '9', ignored: false }, { ruleSet: '1', rule: '2', ignored: false }, { ruleSet: '2', enabled: false },
    ]).ops);
    expect(validationIn(restored)).toEqual(validationIn(before));
    expect(new TextDecoder().decode(await write(restored, 'vdx'))).toContain('unique to this file');
  }
  editor.undo();
  expect(editor.document.kept).toEqual(before.kept);
  expect(() => updateValidation(before, undefined, [...changes, { issue: '404', ignored: true }])).toThrow(RangeError);
  expect(() => updateValidation(before, undefined, [{ ruleSet: '2', rule: '2', ignored: true }])).toThrow(RangeError);
});

test('copy rules by universal name, without carrying issue flags or replacing unrelated rules', async () => {
  const doc = await fixture(), source = applyAll(doc, updateValidation(doc, undefined, [{ ruleSet: '1', rule: '2', ignored: true }]).ops);
  const copy = copyValidationRuleSet(doc, undefined, source, '1');
  expect(copy.id).toBe('3');
  for (const result of await copies(applyAll(doc, copy.ops))) {
    const data = validationIn(result)!;
    expect(data.ruleSets.map(({ id }) => id)).toEqual(['2', '3']);
    expect(data.ruleSets[1]).toEqual({ ...validationIn(doc)!.ruleSets[0], id: '3' });
    expect(data.issues.map(({ id }) => id)).toEqual(['11']);
    expect(new TextDecoder().decode(await write(result, 'vdx'))).not.toContain('unique to this file');
  }
  const blank = await fixture(false), add = copyValidationRuleSet(blank, undefined, source, '2', 'Audit');
  const added = applyAll(blank, add.ops), pkg = Package.read(await write(added)), part = pkg.related(DOCUMENT_PART, 'validation')!;
  expect(pkg.type(part)).toBe(typeOf('validation'));
  expect(pkg.relationships(DOCUMENT_PART).find(({ target }) => target === part)?.uri).toBe(relationshipOf('validation'));
  for (const result of await copies(added)) {
    expect(validationIn(result)).toMatchObject({ showIgnored: false, issues: [], ruleSets: [{ id: '1', name: 'Audit', universalName: 'Audit', enabled: false, hidden: true }] });
  }
  expect(() => copyValidationRuleSet(doc, undefined, source, '3')).toThrow(RangeError);
  expect(() => copyValidationRuleSet(doc, undefined, source, '2', ' ')).toThrow(RangeError);
});

test('create rule sets with localized names and manual issues at all three scopes', async () => {
  const before = await fixture(false), editor = editDrawing(before);
  const added = addValidationRuleSet(before, 'here', {
    universalName: 'Checks & "Rules"', name: 'Prüfung', description: 'Rules <for> tests',
    rules: [{ name: 'Text', category: 'Text', description: 'Shape has no text' }, { name: 'Page', target: 'page' }],
  });
  expect(added.selection).toBe('here');
  expect(added.id).toBe('1');
  editor.apply(added.ops);
  const apply = (edit: ReturnType<typeof addValidationRuleSet>) => { editor.apply(edit.ops); return edit.id; };
  const other = apply(addValidationRuleSet(editor.document, undefined, { universalName: 'Other', hidden: true, enabled: false }));
  expect(apply(addValidationRule(editor.document, undefined, other, { name: 'Doc', target: 'document' }))).toBe('1');
  const onShape = apply(addValidationIssue(editor.document, undefined, { ruleSet: added.id, rule: '1', page: '0', shape: '5', ignored: true }));
  const onPage = apply(addValidationIssue(editor.document, undefined, { ruleSet: added.id, rule: '2', page: '0' }));
  const onFile = apply(addValidationIssue(editor.document, undefined, { ruleSet: other, rule: '1' }));
  expect(recheckValidation(editor.document, undefined, '2025-03-03T01:01:01').ops).toEqual([]);
  for (const drawing of await copies(editor.document)) {
    const data = validationIn(drawing)!;
    expect(data.lastValidated).toBeUndefined();
    expect(data.ruleSets[0]).toMatchObject({ name: 'Prüfung', universalName: 'Checks & "Rules"', description: 'Rules <for> tests' });
    expect(data.ruleSets[0]?.rules[1]).toMatchObject({ description: 'Unknown', filter: '', test: '', ignored: false, target: 'page' });
    expect(data.ruleSets[1]).toMatchObject({ id: '2', name: 'Other', hidden: true, enabled: false });
    expect(data.issues).toEqual([
      { id: onShape, ruleSet: '1', rule: '1', page: '0', shape: '5', ignored: true, visible: false },
      { id: onPage, ruleSet: '1', rule: '2', page: '0', ignored: false, visible: true },
      { id: onFile, ruleSet: '2', rule: '1', ignored: false, visible: true },
    ]);
  }
  editor.undo();
  expect(validationIn(editor.document)?.issues).toHaveLength(2);
});

test('author a working local rule and reject missing, duplicate and incorrectly scoped targets', async () => {
  let drawing = await fixture(false);
  drawing = applyAll(drawing, addValidationRuleSet(drawing, undefined, { universalName: 'Review', rules: [
    { name: 'Label', filter: 'ID()=5', test: 'LEN(SHAPETEXT(TheText))>0' }, { name: 'Page', target: 'page' }, { name: 'Document', target: 'document' },
  ] }).ops);
  expect(() => addValidationRuleSet(drawing, undefined, { universalName: 'REVIEW' })).toThrow(RangeError);
  expect(() => addValidationRule(drawing, undefined, '1', { name: ' ' })).toThrow(RangeError);
  for (const issue of [{ rule: '1' }, { rule: '1', page: '0' }, { rule: '1', shape: '5' }, { rule: '1', page: '0', shape: '6' },
    { rule: '2', page: '1' }, { rule: '2', page: '0', shape: '5' }, { rule: '3', page: '0' }, { rule: '4' }])
    expect(() => addValidationIssue(drawing, undefined, { ruleSet: '1', ...issue })).toThrow(RangeError);
  const report = recheckValidation(drawing, undefined, '2025-03-03T01:01:01');
  expect(report.issues).toMatchObject([{ ruleSet: '1', rule: '1', page: '0', shape: '5' }]);
});

test('deleting issues, rules and sets removes just their own findings and is undoable', async () => {
  const doc = await fixture(), editor = editDrawing(doc);
  editor.apply(deleteValidationIssue(editor.document, undefined, '9').ops);
  expect(validationIn(editor.document)?.ruleSets[0]?.rules).toHaveLength(2);
  editor.undo();
  editor.apply(deleteValidationRule(editor.document, undefined, '1', '1').ops);
  expect(validationIn(editor.document)?.issues.map(({ id }) => id)).toEqual(['10', '11']);
  editor.apply(deleteValidationRuleSet(editor.document, undefined, '1').ops);
  for (const drawing of await copies(editor.document)) {
    const current = validationIn(drawing)!;
    expect(current.ruleSets.map(({ id }) => id)).toEqual(['2']);
    expect(current.issues.map(({ id }) => id)).toEqual(['11']);
    expect(current.lastValidated).toBe('2026-09-27T08:21:41');
  }
  editor.undo();
  editor.undo();
  expect(editor.document.kept).toEqual(doc.kept);
});
