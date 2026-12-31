import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { child, elements, parseXml, textContent } from '../../core/package/xml.ts';
import { blankDrawing } from '../blank.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { editDrawing, rulersOf, setRulers } from './index.ts';

const cases = async (drawing: VisioDocument) => [drawing, await read(await write(drawing)), await read(await write(drawing, 'vdx'))];

test('showing rulers and hiding guides creates a reversible, portable drawing window', async () => {
  const start = blankDrawing(), editor = editDrawing(start);
  expect(rulersOf(start, 0)).toMatchObject({ shown: false, guides: true, points: 72, unit: 'in', origin: [0, 612] });
  editor.apply(setRulers(start, undefined, 0, { shown: true, guides: false }).ops);
  for (const drawing of await cases(editor.document)) {
    expect(rulersOf(drawing, 0)).toMatchObject({ shown: true, guides: false });
    expect(setRulers(drawing, undefined, 0, { shown: true }).ops).toEqual([]);
  }
  editor.undo();
  expect(editor.document).toEqual(start);
});

test('saved windows retain independent visibility, units, origins, snap settings and other window state', async () => {
  const start = await read(new TextEncoder().encode(`<VisioDocument xmlns="http://schemas.microsoft.com/visio/2003/core">
    <DocumentSettings TopPage="0"><SnapSettings>295</SnapSettings><GlueSettings>9</GlueSettings></DocumentSettings>
    <Pages><Page ID="0"><PageSheet><PageProps><PageWidth>528</PageWidth><PageHeight>408</PageHeight><PageScale Unit="IN">0.25</PageScale><DrawingScale Unit="FT">12</DrawingScale></PageProps>
      <RulerGrid><XRulerOrigin>48</XRulerOrigin><YRulerOrigin>12</YRulerOrigin></RulerGrid></PageSheet></Page><Page ID="4"/></Pages>
    <Windows><Window ID="1" WindowType="Stencil" Document="Example.vss"/>
    <Window ID="3" WindowType="Drawing" ContainerType="Page" Page="0" ViewScale="0.75"><ShowGrid>1</ShowGrid><ShowGuides>0</ShowGuides><GlueSettings>32777</GlueSettings><SnapSettings>32772</SnapSettings></Window>
    <Window ID="5" WindowType="Drawing" Page="4"><ShowRulers>1</ShowRulers><ShowGuides>1</ShowGuides></Window></Windows>
    </VisioDocument>`));
  expect(rulersOf(start, 0)).toEqual({ shown: false, guides: false, unit: 'ft', points: 18, origin: [72, 594], glueGuides: false, snapGuides: false });
  const saved = applyAll(start, setRulers(start, undefined, 0, { shown: true, guides: true }).ops);
  for (const drawing of await cases(saved)) {
    expect(rulersOf(drawing, 0)).toMatchObject({ shown: true, guides: true, unit: 'ft', points: 18, origin: [72, 594], glueGuides: false, snapGuides: false });
    expect(rulersOf(drawing, 1)).toMatchObject({ shown: true, guides: true, glueGuides: true, snapGuides: true });
    const root = parseXml(Object.values(drawing.kept!.parts).find((p) => p.from?.type === 'windows')!.data), windows = elements(root, 'vis:Window');
    expect(windows.map((node) => node.attributes['ID'])).toEqual(['1', '3', '5']);
    expect(windows[0]!.attributes['Document']).toBe('Example.vss');
    expect(windows[1]!.attributes['ViewScale']).toBe('0.75');
    expect(textContent(child(windows[1], 'vis:ShowGrid'))).toBe('1');
    expect(elements(windows[1]).map((node) => node.name)).toEqual(['vis:ShowRulers', 'vis:ShowGrid', 'vis:ShowGuides', 'vis:GlueSettings', 'vis:SnapSettings']);
  }
});

test('document-level snap masks survive an XML conversion and the page may inhibit guide snapping', async () => {
  const start = blankDrawing(), page = start.pages[0]!;
  const settings = { ...start.settings, extra: '<vis:GlueSettings>8</vis:GlueSettings><vis:SnapSettings>291</vis:SnapSettings>' };
  const drawing = { ...start, settings };
  for (const saved of await cases(drawing)) expect(rulersOf(saved, 0)).toMatchObject({ snapGuides: false, glueGuides: false });
  const sheet = { ...page.sheet, cells: { ...page.sheet.cells, InhibitSnap: { value: 1 } } };
  expect(rulersOf({ ...start, pages: [{ ...page, sheet }] }, 0)).toMatchObject({ snapGuides: false, glueGuides: true });
});
