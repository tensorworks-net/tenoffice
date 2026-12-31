import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { readKept } from '../../core/package/kept.ts';
import { elements } from '../../core/package/xml.ts';
import { fits } from '../edit/fits.ts';
import { addPage, deletePages, duplicatePage, editDrawing, setCell } from '../edit/index.ts';
import { read, write } from '../files.ts';
import type { Sheet, VisioDocument } from '../model.ts';
import { drawingOf, shapeOf } from '../testing.ts';

const saved = async (drawing: VisioDocument) => read(await write(drawing));
const triggers = (sheet?: Sheet) => (readKept(sheet?.extra ?? '') ?? []).filter(({ name }) => name === 'vis:Trigger')
  .map((one) => [one.attributes['N'], ...elements(one, 'vis:RefBy').map((ref) => ref.attributes['ID'])]);

test('saved Cell.RefBy markup is inert and survives editing, sharing and rewriting (POI 60973)', async () => {
  const page = drawingOf([]).pages[0]!, path = ['pages', 0, 'shapes', 0] as const;
  const raw = { value: 7, refBy: ['0', '4', '99'] };
  const shape = shapeOf('2', {}, { cells: { Width: raw }, sections: { User: { rows: { Cost: { cells: { Value: raw } } } } } });
  const source = await saved(drawingOf([], { pages: [{ ...page, id: '0', shapes: [shape] }, { ...page, id: '4', name: 'Other' }] }));
  const expected = { value: 7, refBy: ['0', '4'] };
  expect(source.pages[0]!.shapes[0]!.sections['User']!.rows['Cost']!.cells['Value']).toEqual(expected);
  expect(fits(['pages', '*', 'shapes', '*', 'cells', 'Width'], expected)).toBe(true);
  expect(fits(['pages', '*', 'shapes', '*', 'cells', 'Width'], { value: 0, refBy: [false] })).toBe(false);
  const left = editDrawing(source, { client: 1 }), right = editDrawing(source, { client: 2 });
  left.apply(setCell(source, undefined, path, 'Width', 8).ops);
  expect(right.merge(left.changes())).toEqual([]);
  const updated = await saved(right.document);
  expect(updated.pages[0]!.shapes[0]!.cells['Width']).toEqual({ ...expected, value: 8 });
  const removed = applyAll(updated, deletePages(updated, undefined, [1]).ops);
  expect((await saved(removed)).pages[0]!.shapes[0]!.cells['Width']).toEqual({ value: 8, refBy: ['0'] });
});

test('Visio gets the right update triggers after a legacy import, including formula calls inside fields', async () => {
  const shape = shapeOf('1', {}, { sections: { Field: { rows: {
    0: { cells: { Value: { value: 'saved', formula: 'IF(1,TITLE(),DESCRIPTION())' } } },
    1: { cells: { Value: { value: 7, formula: 'YEAR(DOCLASTEDIT())' } } },
    2: { cells: { Value: { value: 12, formula: 'HOUR(NOW())' } } },
    3: { cells: { Value: { value: 'path', formula: 'DIRECTORY()' } } },
    4: { cells: { Value: { value: 'DOCLASTSAVE()', formula: '"DOCLASTSAVE()"' } } },
  } } } });
  const source = drawingOf([shape]), legacy = await read(await write(source, 'vdx'));
  const back = await saved(legacy), id = back.pages[0]!.id;
  for (const copy of [back, await saved(back)]) {
    expect(triggers(copy.sheet)).toEqual([['RecalcSummary', id], ['RecalcEditDT', id], ['RecalcPath', id]]);
    expect(triggers(copy.pages[0]!.sheet)).toEqual([['RecalcNowAndRand', id]]);
    expect(copy.pages[0]!.shapes[0]!.sections['Field']!.rows['2']!.cells['Value']!.value).toBe(12);
  }
});

test('a page only requests updates for master formulas it still uses', async () => {
  const master = { id: '3', name: 'Title block', sheet: { cells: {}, sections: {} }, shapes: [shapeOf('5', { Width: [1, 'DOCLASTSAVE()'] })] };
  const page = drawingOf([]).pages[0]!;
  const back = await saved(drawingOf([], { masters: [master], pages: [
    { ...page, id: '0', shapes: [shapeOf('1', {}, { master: '3' })] },
    { ...page, id: '2', name: 'Fixed', shapes: [shapeOf('1', { Width: 3 }, { master: '3' })] },
  ] }));
  expect(triggers(back.sheet)).toEqual([['RecalcSaveDT', '0']]);
});

test('implicit group children request updates unless the page deleted that child', async () => {
  const label = shapeOf('3', { Width: [2, 'YEAR(DOCLASTEDIT())'] });
  const group = shapeOf('2', {}, { type: 'group', shapes: [label] });
  const master = { id: '1', name: 'Revision', sheet: { cells: {}, sections: {} }, shapes: [group] };
  const page = drawingOf([]).pages[0]!, instance = shapeOf('5', {}, { type: 'group', master: '1' });
  const back = await saved(drawingOf([], { masters: [master], pages: [
    { ...page, id: '0', shapes: [instance] },
    { ...page, id: '3', name: 'Removed', shapes: [{ ...instance, shapes: [shapeOf('6', {}, { masterShape: '3', deleted: true })] }] },
  ] }));
  expect(triggers(back.sheet)).toEqual([['RecalcEditDT', '0']]);
});

test('deleted rows and sections do not register update triggers', async () => {
  const cells = { Value: { value: 1, formula: 'YEAR(DOCLASTSAVE())' } };
  const shape = shapeOf('4', {}, { sections: {
    User: { rows: { Stamp: { deleted: true, cells } } }, Field: { deleted: true, rows: { 0: { cells } } },
  } });
  expect(triggers((await saved(drawingOf([shape]))).sheet)).toEqual([]);
});

test('page copies remap their own triggers, deletion prunes references and new pages start clean', async () => {
  const one = await saved(drawingOf([shapeOf('1', { Label: ['name', 'CREATOR()'], Stamp: [7, 'NOW()'] })]));
  const original = one.pages[0]!.id;
  const two = applyAll(one, duplicatePage(one, undefined, 0).ops), next = two.pages[1]!.id;
  for (const copy of [two, await saved(two)]) {
    expect(triggers(copy.sheet)).toEqual([['RecalcSummary', original, next]]);
    expect(triggers(copy.pages[1]!.sheet)).toEqual([['RecalcNowAndRand', next]]);
  }
  const third = applyAll(two, addPage(two, undefined).ops);
  expect(triggers(third.pages[2]!.sheet)).toEqual([]);
  const cut = applyAll(third, deletePages(third, undefined, [0]).ops);
  expect(triggers(cut.sheet)).toEqual([['RecalcSummary', next]]);
  expect(triggers((await saved(cut)).sheet)).toEqual([['RecalcSummary', next]]);
});
