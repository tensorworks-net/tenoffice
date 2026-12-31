import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { writeXml, xml } from '../../core/package/xml.ts';
import { richText } from '../../core/text/text.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { drawingOf, PLACED, shapeOf } from '../testing.ts';
import { DOCUMENT_PART, relationshipOf, typeOf } from '../vsdx/names.ts';
import { addPage, checkDiagram, editDrawing, recheckValidation, updateValidation, validationIn } from './index.ts';

const then = '2025-04-12T16:03:01', now = '2026-09-20T10:13:38';
type Test = readonly [filter: string, test: string, target?: number];
type Saved = readonly [rule: number, shape: number, ignored?: boolean];
function diagram(tests: Test[], saved: Saved[] = []): VisioDocument {
  const validation = xml('vis:Validation', null, xml('vis:ValidationProperties', { LastValidated: then, ShowIgnored: false }),
    xml('vis:RuleSets', null, xml('vis:RuleSet', { ID: '1', NameU: 'Review' }, xml('vis:RuleSetFlags'),
      tests.map(([filter, test, RuleTarget], i) => xml('vis:Rule', { ID: i + 1, NameU: `Check${i + 1}`, RuleTarget },
        xml('vis:RuleFilter', null, filter), xml('vis:RuleTest', null, test))))),
    xml('vis:Issues', null, saved.map(([RuleID, ShapeID, Ignored], i) => xml('vis:Issue', { ID: i + 21, Ignored },
      xml('vis:IssueTarget', { PageID: 0, ShapeID }), xml('vis:RuleInfo', { RuleSetID: 1, RuleID })))));
  const from = { source: DOCUMENT_PART, type: 'validation', uri: relationshipOf('validation'), id: 'rCheck' };
  const part = { from, type: typeOf('validation'), data: new TextEncoder().encode(writeXml(validation)) };
  const line = { ...PLACED, BeginX: 1, BeginY: 2, EndX: 3, EndY: 2, ObjType: 2 };
  const draft = drawingOf([
    shapeOf('1', { ...PLACED, LayerMember: '0' }, { name: 'Order', text: richText('One\nTwo'), sections: {
      User: { rows: { msvShapeCategories: { cells: { Value: { value: 'Flowchart;Start/End' } } } } },
    } }),
    shapeOf('2', { ...PLACED, Relationships: [0, 'SUM(DEPENDSON(4,Sheet.5!SheetRef()),DEPENDSON(9,Sheet.5!SheetRef()))'] }, { name: 'Task' }),
    shapeOf('3', line), shapeOf('4', line),
    shapeOf('5', { ...PLACED, SelectMode: 0 }, { type: 'group', shapes: [shapeOf('6')], sections: {
      User: { rows: { msvStructureType: { cells: { Value: { value: 'Container' } } } } },
    } }),
  ], { kept: { format: 'vsdx', parts: { '/visio/validation.xml': part } } });
  const page = draft.pages[0]!;
  const sheet = { ...page.sheet, sections: { Layer: { rows: { '0': { cells: { Name: { value: 'Flowchart' } } } } } } };
  const connects = ['3', '4'].flatMap((from) => [{ from, fromCell: 'BeginX', to: '1', toCell: 'PinX' }, { from, fromCell: 'EndX', to: '2', toCell: 'PinX' }]);
  return { ...draft, pages: [{ ...page, id: '0', sheet, connects }] };
}

const copies = async (doc: VisioDocument) => [doc, await read(await write(doc)), await read(await write(doc, 'vdx'))];

test('rule sets distinguish parallel lines, distinct neighbors, and selectable members', async () => {
  const doc = diagram([
    ['ROLE()=1', 'AND(AGGCOUNT(GLUEDSHAPES(4))=1,AGGCOUNT(GLUEDSHAPES(5))=1)'],
    ['ONLAYER("flowchart")', 'AGGCOUNT(GLUEDSHAPES(2))=1'],
    ['STRSAME(NAME(),"Task")', 'AGGCOUNT(CONNECTEDSHAPES(1))=1'],
    ['STRSAME(NAME(),"Task")', 'AGGCOUNT(FILTERSET(ONBOUNDARYOF(),"ROLE()=2"))=0'],
    ['ROLE()=2', 'AGGCOUNT(CONTAINERMEMBERS())=1'],
    ['', 'AGGCOUNT(SHAPESONPAGE())=5', 1],
    ['', 'AGGCOUNT(FILTERSET(ThePage!SHAPESONPAGE(),"HASCATEGORY(""Flowchart"")"))=0', 1],
    ['', 'PAGECOUNT()=2', 2],
  ]);
  for (const drawing of await copies(doc)) {
    const report = checkDiagram(drawing);
    expect(report.skipped).toEqual([]);
    expect(report.checked).toBe(28);
    expect(report.issues.map(({ rule, page, shape }) => [rule, page, shape])).toEqual([
      ['8', undefined, undefined], ['7', '0', undefined], ['2', '0', '1'], ['4', '0', '2'],
    ]);
  }
});

test('validation uses numeric comparisons, lazy logic, binding errors, and Windows line breaks', () => {
  const doc = diagram([
    ['"A"="B"', 'FALSE'], ['OR(TRUE,1/0)', 'FALSE'], ['OR(TRUE,Prop.Missing)', 'FALSE'],
    ['HASCATEGORY("Flowchart")', 'LEN(SHAPETEXT(TheText))=8'], ['HASCATEGORY("flowchart")', 'FALSE'],
    ['TYPE()=71', 'FALSE'], ['ISERROR(EndX)', 'FALSE'], ['ISERROR(Prop.Missing)', 'FALSE'],
    ['STRSAME(NAME(),"Order")', 'AGGCOUNT(FILTERSET(SHAPESONPAGE(),"bad(("))=0'],
  ]);
  const result = checkDiagram(doc);
  expect(result.skipped).toEqual([]);
  expect(result.issues.filter(({ rule }) => rule === '6').map(({ shape }) => shape)).toEqual(['5']);
  expect(result.issues.filter(({ rule }) => rule === '7').map(({ shape }) => shape)).toEqual(['1', '2', '5']);
  expect(result.issues).toHaveLength(14);
});

test('only an explicit recheck changes saved results and dates, with stable issue IDs and one undo', async () => {
  const doc = diagram([['ROLE()=0', 'LEN(SHAPETEXT(TheText))>0'], ['', 'FALSE', 1], ['', 'FALSE', 2]], [[1, 2, true], [1, 1]]);
  const editor = editDrawing(doc), changed = recheckValidation(doc, 'here', now);
  expect(changed.selection).toBe('here');
  expect(validationIn(doc)?.issues).toHaveLength(2);
  expect(changed.issues).toHaveLength(3);
  editor.apply(changed.ops);
  expect(recheckValidation(editor.document, undefined, now).ops).toEqual([]);
  for (const drawing of await copies(editor.document)) {
    const current = validationIn(drawing)!;
    expect(current.lastValidated).toBe(now);
    expect(current.issues).toMatchObject([
      { rule: '1', id: '21', shape: '2', ignored: true, visible: false },
      { rule: '3', id: '23' }, { rule: '2', id: '24', page: '0' },
    ]);
    expect(current.issues[1]!.page).toBeUndefined();
    expect(current.issues[2]!.shape).toBeUndefined();
  }
  editor.undo();
  expect(editor.document.kept).toEqual(doc.kept);
  expect(() => recheckValidation(doc, undefined, 'now')).toThrow(RangeError);
  expect(() => recheckValidation(doc, undefined, '2026-02-30T10:13:38')).toThrow(RangeError);
});

test('unsupported commands, missing tests and partial previews keep saved issues without claiming a successful run', async () => {
  const doc = diagram([['', 'RUNADDON("ignored")'], ['', ''], ['ID()=2', 'FALSE']], [[1, 1], [2, 1]]);
  const result = recheckValidation(doc, undefined, now);
  expect(result.skipped).toEqual([{ ruleSet: '1', rule: '1', reason: expect.stringContaining('RUNADDON') }]);
  const after = applyAll(doc, result.ops);
  expect(validationIn(after)?.lastValidated).toBe(then);
  expect(validationIn(after)?.issues.map(({ rule }) => rule)).toEqual(['1', '2', '3']);
  const disabled = applyAll(after, updateValidation(after, undefined, [{ ruleSet: '1', enabled: false }]).ops);
  expect(recheckValidation(disabled, undefined, now).ops).toEqual([]);
  const two = applyAll(doc, addPage(doc, undefined).ops), preview = await read(await write(two), { first: 1 });
  const onPreview = recheckValidation(preview, undefined, now);
  expect(onPreview.ops).toEqual([]);
  expect(onPreview.skipped[0]?.reason).toContain('foreground pages');
});

test('point glue is directional and requires matching pin expressions', async () => {
  const source = diagram([['ID()=1', 'AGGCOUNT(GLUEDSHAPES(4))=1'], ['ID()=2', 'AGGCOUNT(GLUEDSHAPES(5))=1']]);
  const page = source.pages[0]!, pin = (axis: string) =>
    `PNT${axis}(LOCTOPAR(PNT(Order!Connections.Top.X,Order!Connections.Top.Y),Order!EventXFMod,EventXFMod))+0.5DL`;
  const withPins = (x: string, y: string) => {
    const shapes = page.shapes.slice();
    shapes[1] = shapeOf('2', { ...PLACED, PinX: [1, x], PinY: [2, y] });
    return { ...source, pages: [{ ...page, shapes }] };
  };
  for (const doc of await copies(withPins(pin('X'), pin('Y')))) expect(checkDiagram(doc).issues).toEqual([]);
  const asText = withPins(`LEN("${pin('X')}")`, pin('Y'));
  expect(checkDiagram(asText).issues).toHaveLength(2);
});

test('saved and recomputed reports stay read-only, and edits invalidate only the changed results', () => {
  const doc = diagram([['ID()=1', 'FALSE']], [[1, 1]]);
  const report = checkDiagram(doc);
  expect(Object.isFrozen(report.issues[0])).toBe(true);
  expect(Object.isFrozen(validationIn(doc)?.issues[0])).toBe(true);
  expect(checkDiagram(doc)).toBe(report);
  const muted = applyAll(doc, updateValidation(doc, undefined, [{ issue: '21', ignored: true }]).ops);
  expect(checkDiagram(muted).issues[0]?.visible).toBe(false);
  expect(report.issues[0]?.visible).toBe(true);
});

test('an unavailable predicate encountered on a later target invalidates earlier findings for that rule', () => {
  const doc = diagram([
    ['', 'AGGCOUNT(FILTERSET(SHAPESONPAGE(),IF(ID()=1,"FALSE","UNSUPPORTED()")))>0'],
    ['ID()=1', 'FALSE'],
  ], [[1, 2]]);
  const checked = recheckValidation(doc, undefined, now);
  expect(checked.skipped).toEqual([{ ruleSet: '1', rule: '1', reason: expect.stringContaining('UNSUPPORTED') }]);
  expect(checked.issues.map(({ rule }) => rule)).toEqual(['2']);
  expect(validationIn(applyAll(doc, checked.ops))?.issues.map(({ rule, shape }) => [rule, shape])).toEqual([['1', '2'], ['2', '1']]);
});

test('Lucidchart connectors identified by part number participate in validation', async () => {
  const drawing = diagram([
    ['ID()=1', 'AGGCOUNT(CONNECTEDSHAPES(2))=1'],
    ['ID()=2', 'AGGCOUNT(GLUEDSHAPES(1))=1'],
    ['ID()=3', 'AGGCOUNT(GLUEDSHAPES(3))=2'],
  ]);
  const connects = [{ from: '3', fromPart: 9, to: '1', toPart: 101 }, { from: '3', fromPart: 12, to: '2', toPart: 100 }];
  for (const doc of await copies({ ...drawing, pages: [{ ...drawing.pages[0]!, connects }] })) {
    const result = checkDiagram(doc);
    expect(result.checked).toBe(15);
    expect(result.issues).toEqual([]);
    expect(result.skipped).toEqual([]);
  }
});
